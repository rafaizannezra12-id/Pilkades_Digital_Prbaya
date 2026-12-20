import { normalize, appForRole, mapIdentityEvent, verifyEventSignature } from "./contract.ts";
interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  run(): Promise<unknown>;
}
interface D1Database {
  prepare(query: string): D1PreparedStatement;
}

export interface Env {
  DB: D1Database;
  SUPABASE_URL: string;
  SUPABASE_SERVICE_ROLE_KEY: string;
  IDENTITY_EVENT_SECRET: string;
  MONITOR_EVENT_SECRET: string;
  ALLOWED_ORIGINS?: string;
  IDENTITY_DISPATCH_ENABLED?: string;
}

type Account = {
  id: string; nama: string; username: string; peran: string;
  mode: string | null; wilayah: string | null; status: string;
};

// Accept the dedicated Koordinator Team Pemantau role while retaining legacy assignments.
const encoder = new TextEncoder();
const hex = (bytes: ArrayBuffer) => [...new Uint8Array(bytes)].map(b => b.toString(16).padStart(2, "0")).join("");
async function sha256(value: string) { return hex(await crypto.subtle.digest("SHA-256", encoder.encode(value))); }

// Rate-limit failed password attempts by normalized username and Cloudflare client IP.
// The D1 table is created by migration 0002_login_rate_limit.sql.
async function loginBucket(req: Request, username: string) {
  const ip = req.headers.get("cf-connecting-ip") || "unknown";
  return await sha256(username.toLowerCase() + "\\n" + ip);
}
async function loginBlocked(env: Env, bucket: string) {
  const row = await env.DB.prepare("SELECT blocked_until FROM identity_login_attempts WHERE bucket_key=?")
    .bind(bucket).first<{ blocked_until: number }>();
  const remaining = Number(row?.blocked_until || 0) - Math.floor(Date.now() / 1000);
  return Math.max(0, remaining);
}
async function recordLoginFailure(env: Env, bucket: string) {
  await env.DB.prepare(`INSERT INTO identity_login_attempts(bucket_key,window_started_at,failures,blocked_until)
    VALUES(?,unixepoch(),1,0)
    ON CONFLICT(bucket_key) DO UPDATE SET
      failures=CASE WHEN identity_login_attempts.window_started_at<=unixepoch()-900 THEN 1 ELSE identity_login_attempts.failures+1 END,
      window_started_at=CASE WHEN identity_login_attempts.window_started_at<=unixepoch()-900 THEN unixepoch() ELSE identity_login_attempts.window_started_at END,
      blocked_until=CASE WHEN identity_login_attempts.window_started_at<=unixepoch()-900 THEN 0
        WHEN identity_login_attempts.failures+1>=8 THEN unixepoch()+900 ELSE identity_login_attempts.blocked_until END`)
    .bind(bucket).run();
}
async function clearLoginFailures(env: Env, bucket: string) {
  await env.DB.prepare("DELETE FROM identity_login_attempts WHERE bucket_key=?").bind(bucket).run();
}
function cors(req: Request, env: Env) {
  const origin = req.headers.get("Origin") || "";
  const allowed = (env.ALLOWED_ORIGINS || "").split(",").map(x => x.trim()).filter(Boolean);
  const headers = new Headers({ "Vary": "Origin", "Access-Control-Allow-Headers": "authorization, content-type, x-identity-signature", "Access-Control-Allow-Methods": "POST, OPTIONS" });
  if (allowed.includes(origin)) headers.set("Access-Control-Allow-Origin", origin);
  return headers;
}
function response(req: Request, env: Env, data: unknown, status = 200) {
  const path = new URL(req.url).pathname;
  console.info("identity-http-response", { method: req.method, path, status });
  const headers = cors(req, env); headers.set("content-type", "application/json; charset=utf-8"); headers.set("cache-control", "no-store");
  return new Response(JSON.stringify(data), { status, headers });
}
async function supabaseAccount(env: Env, username: string): Promise<Account | null> {
  const base = env.SUPABASE_URL.replace(/\/$/, "");
  const query = new URLSearchParams({ select: "id,nama,username,peran,mode,wilayah,status", username: "eq." + username, limit: "2" });
  const r = await fetch(base + "/rest/v1/petugas?" + query, { headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY } });
  if (!r.ok) throw new Error("identity_source_lookup_failed");
  const rows = await r.json() as Account[];
  if (!Array.isArray(rows) || rows.length !== 1) return null;
  return rows[0];
}
const candidateCodes: Record<string,string> = {
  "53c65692-4b7c-41f0-b1c9-9610110adf73": "01",
  "665ba219-39ae-4f97-b5b7-88f0ca2aa2d4": "02",
  "5be541cf-d088-4253-b624-ab47c5be017b": "03",
  "ce94311f-fccd-4aef-867b-a4aebc592ea5": "04",
  "6322e8c2-929e-4ffc-977d-2424825ef6ff": "05",
};
async function candidateCodeForAccount(env: Env, account: Account): Promise<string | null> {
  const role = normalize(account.peran);
  if (role === "admin pusat" || role === "pemantau" || role === "pemantau pemenangan") return "semua";
  const expectedAssignment = role === "tim pemenangan" ? "team_pemenangan" : role === "calon kepala desa" || role === "pemantau calon" ? "pemantau_calon" : (role === "koordinator team pemenangan" || role === "koordinator team pemantau") ? "koordinator_team_pemenangan" : null;
  if (!expectedAssignment) return null;
  const base = env.SUPABASE_URL.replace(/\/$/, "");
  const query = new URLSearchParams({ select: "calon_id,jenis_penugasan,tps_id", petugas_id: "eq." + account.id, status: "eq.Aktif", limit: "10" });
  const r = await fetch(base + "/rest/v1/pilkades_petugas_penugasan_calon?" + query, { headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY } });
  if (!r.ok) throw new Error("identity_assignment_lookup_failed");
  const assignments = await r.json() as Array<{calon_id:string;jenis_penugasan:string;tps_id:string|null}>;
  const scoped = assignments.filter(x => x.jenis_penugasan === expectedAssignment && (role === "tim pemenangan" ? x.tps_id !== null : x.tps_id === null));
  const codes = [...new Set(scoped.map(x => candidateCodes[x.calon_id]).filter(Boolean))];
  return codes.length === 1 && scoped.length === 1 ? codes[0] : null;
}
async function verifyPassword(env: Env, id: string, password: string) {
  const r = await fetch(env.SUPABASE_URL.replace(/\/$/, "") + "/rest/v1/rpc/verifikasi_password_petugas", {
    method: "POST", headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY, "content-type": "application/json" },
    body: JSON.stringify({ p_petugas_id: id, p_password: password }),
  });
  if (!r.ok) throw new Error("identity_source_verification_failed");
  return (await r.json()) === true;
}
async function syncAccount(env: Env, account: Account, candidateCode?: string | null) {
  const previous = await env.DB.prepare("SELECT nama,username,peran,mode,wilayah,status,candidate_code FROM identity_accounts WHERE petugas_id=?")
    .bind(account.id).first<Record<string, unknown>>();
  const changed = (!!previous && ["nama","username","peran","mode","wilayah","status"].some(key => String(previous[key] ?? "") !== String((account as unknown as Record<string, unknown>)[key] ?? ""))) || (!!previous && candidateCode !== undefined && previous.candidate_code != null && String(previous.candidate_code) !== String(candidateCode ?? ""));
  await env.DB.prepare(`INSERT INTO identity_accounts (petugas_id,nama,username,peran,mode,wilayah,status,candidate_code,updated_at)
    VALUES (?,?,?,?,?,?,?,?,unixepoch())
    ON CONFLICT(petugas_id) DO UPDATE SET nama=excluded.nama,username=excluded.username,peran=excluded.peran,
    mode=excluded.mode,wilayah=excluded.wilayah,status=excluded.status,
    candidate_code=CASE WHEN ? THEN excluded.candidate_code ELSE identity_accounts.candidate_code END,updated_at=unixepoch()`)
    .bind(account.id, account.nama, account.username, account.peran, account.mode, account.wilayah, account.status, candidateCode ?? null, candidateCode !== undefined ? 1 : 0).run();
  if (changed || normalize(account.status) !== "aktif" || !appForRole(normalize(account.peran))) {
    await env.DB.prepare("UPDATE identity_sessions SET revoked_at=unixepoch() WHERE petugas_id=? AND revoked_at IS NULL").bind(account.id).run();
  }
}
async function currentSession(req: Request, env: Env) {
  const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!token || token.length < 32 || token.length > 256) return null;
  const hash = await sha256(token);
  const session = await env.DB.prepare(`SELECT s.petugas_id,s.app,s.expires_at,a.nama,a.username,a.peran,a.mode,a.wilayah,a.status,a.candidate_code
    FROM identity_sessions s JOIN identity_accounts a ON a.petugas_id=s.petugas_id
    WHERE s.token_hash=? AND s.revoked_at IS NULL AND s.expires_at>unixepoch() AND lower(a.status)='aktif'`)
    .bind(hash).first<Record<string, unknown>>();
  if (session) await env.DB.prepare("UPDATE identity_sessions SET expires_at=unixepoch()+? WHERE token_hash=? AND revoked_at IS NULL").bind(12 * 60 * 60, hash).run();
  return session;
}


async function monitorTeamAccounts(env: Env, candidate: string) {
  const base = env.SUPABASE_URL.replace(/\/$/, "");
  const headers = { apikey: env.SUPABASE_SERVICE_ROLE_KEY, "Range-Unit": "items" };
  // PostgREST can cap responses at its configured max_rows even when a larger
  // limit is requested. Page the account directory so later team05 accounts
  // cannot silently disappear from the monitor list.
  const accounts: Account[] = [];
  for (let offset = 0; ; offset += 500) {
    const query = new URLSearchParams({
      select: "id,nama,username,peran,mode,wilayah,status",
      order: "username.asc",
      limit: "500",
      offset: String(offset),
    });
    const r = await fetch(base + "/rest/v1/petugas?" + query, { headers });
    if (!r.ok) throw new Error("team_account_directory_lookup_failed");
    const page = await r.json() as Account[];
    if (!Array.isArray(page)) throw new Error("team_account_directory_invalid_response");
    accounts.push(...page);
    if (page.length < 500) break;
  }

  const eligible = accounts.filter(account =>
    normalize(account.status) === "aktif" &&
    normalize(account.peran) === "tim pemenangan" &&
    /^team0[1-5]-\d+$/i.test(String(account.username || ""))
  );
  const assignments: Array<{ petugas_id: string; calon_id: string; jenis_penugasan: string; tps_id: string | null; status: string }> = [];
  // Fetch assignments only for eligible team accounts. This avoids truncation
  // of the entire assignment table (the previous unscoped limit was 3000).
  for (let offset = 0; offset < eligible.length; offset += 100) {
    const ids = eligible.slice(offset, offset + 100).map(account => String(account.id).trim()).filter(Boolean);
    if (!ids.length) continue;
    const query = new URLSearchParams({
      select: "petugas_id,calon_id,jenis_penugasan,tps_id,status",
      petugas_id: "in.(" + ids.join(",") + ")",
      limit: "1000",
    });
    const r = await fetch(base + "/rest/v1/pilkades_petugas_penugasan_calon?" + query, { headers });
    if (!r.ok) throw new Error("team_account_directory_lookup_failed");
    const rows = await r.json() as Array<{ petugas_id: string; calon_id: string; jenis_penugasan: string; tps_id: string | null; status: string }>;
    if (!Array.isArray(rows)) throw new Error("team_account_directory_invalid_response");
    assignments.push(...rows);
  }

  const result = eligible.flatMap(account => {
    const assigned = assignments.filter(item =>
      String(item.petugas_id || "").trim() === String(account.id || "").trim() &&
      normalize(item.jenis_penugasan).replace(/[\s-]+/g, "_") === "team_pemenangan" &&
      normalize(item.status) === "aktif" &&
      !!String(item.tps_id || "").trim()
    );
    if (assigned.length === 0) return [];
    const assignment = assigned.find(item => {
      const assignedCode = candidateCodes[item.calon_id];
      return !!assignedCode && (candidate === "semua" || candidate === assignedCode);
    });
    if (!assignment) return [];
    const code = candidateCodes[assignment.calon_id];
    const assignedTpsNumber = String(assignment.tps_id || "").match(/^TPS-0*(\d+)$/i);
    const assignedWilayah = account.wilayah || (assignedTpsNumber
      ? "TPS " + String(Number(assignedTpsNumber[1])).padStart(3, "0")
      : "TPS belum tercantum");
    return [{
      id: account.id,
      nama: account.nama,
      username: account.username,
      peran: account.peran,
      wilayah: assignedWilayah,
      candidate: code,
      tps_id: assignment.tps_id,
      sudah_didata: 0,
      jumlah_perubahan: 0,
      terakhir_aktivitas: null,
    }];
  });
  return result.sort((a, b) => a.username.localeCompare(b.username, "en", { numeric: true }));
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const requestPath = new URL(req.url).pathname;
    console.info("identity-http-request", { method: req.method, path: requestPath });
    if (req.method === "OPTIONS") {
      console.info("identity-http-response", { method: req.method, path: requestPath, status: 204 });
      return new Response(null, { status: 204, headers: cors(req, env) });
    }
    if (req.method !== "POST") return response(req, env, { error: "method_not_allowed" }, 405);
    const url = new URL(req.url);
    try {

      if (url.pathname === "/internal/monitor/team-accounts") {
        const raw = await req.text();
        if (!(await verifyEventSignature(raw, req.headers.get("x-monitor-signature") || "", env.MONITOR_EVENT_SECRET))) {
          return response(req, env, { error: "unauthorized" }, 401);
        }
        const body = JSON.parse(raw) as { candidate?: string };
        const candidate = String(body.candidate || "semua");
        if (!["semua", "01", "02", "03", "04", "05"].includes(candidate)) {
          return response(req, env, { error: "invalid_candidate_filter" }, 400);
        }
        const petugas = await monitorTeamAccounts(env, candidate);
        return response(req, env, { candidate, petugas });
      }
      if (url.pathname === "/v1/login") {
        const body = await req.json() as { username?: string; password?: string; app?: string; takeover?: boolean };
        const username = String(body.username || "").trim().toLowerCase();
        // Passwords are opaque credentials: preserve every character exactly as entered.
        const password = typeof body.password === "string" ? body.password : "";
        const app = body.app === "team" || body.app === "monitor" ? body.app : "";
        if (!/^[a-z0-9._-]{3,40}$/.test(username) || !password || !app) return response(req, env, { error: "credentials_and_app_required" }, 400);
        const bucket = await loginBucket(req, username);
        const retryAfter = await loginBlocked(env, bucket);
        if (retryAfter > 0) {
          const limited = response(req, env, { error: "login_rate_limited", message: "Terlalu banyak percobaan login. Coba lagi beberapa menit." }, 429);
          limited.headers.set("Retry-After", String(retryAfter));
          return limited;
        }
        const account = await supabaseAccount(env, username);
        console.info("identity-login-account-lookup", { found: !!account, active: !!account && normalize(account.status) === "aktif" });
        if (!account || normalize(account.status) !== "aktif") {
          await recordLoginFailure(env, bucket);
          return response(req, env, { error: "invalid_credentials_or_inactive_account" }, 401);
        }
        const passwordValid = await verifyPassword(env, account.id, password);
        console.info("identity-login-password-check", { valid: passwordValid });
        if (!passwordValid) {
          await recordLoginFailure(env, bucket);
          return response(req, env, { error: "invalid_credentials_or_inactive_account" }, 401);
        }
        const role = normalize(account.peran);
        if (appForRole(role) !== app) return response(req, env, { error: "role_not_allowed_for_app" }, 403);
        await clearLoginFailures(env, bucket);
        const candidateCode = await candidateCodeForAccount(env, account);
        if (candidateCode === null) return response(req, env, { error: "candidate_assignment_required", message: "Akun belum memiliki penugasan calon/TPS yang aktif dan valid. Hubungi Admin Pusat." }, 403);
        await syncAccount(env, account, candidateCode);
        // Expired sessions do not occupy the account's single active-device slot.
        await env.DB.prepare("UPDATE identity_sessions SET revoked_at=unixepoch() WHERE petugas_id=? AND revoked_at IS NULL AND expires_at<=unixepoch()").bind(account.id).run();
        const active = await env.DB.prepare("SELECT app,expires_at FROM identity_sessions WHERE petugas_id=? AND revoked_at IS NULL AND expires_at>unixepoch() LIMIT 1").bind(account.id).first<{app:string;expires_at:number}>();
        const takeover = body.takeover === true;
        if (active && !takeover) {
          return response(req, env, { error: "account_active_on_another_device", message: "Akun sedang aktif di perangkat lain. Konfirmasi pengambilalihan sesi diperlukan jika perangkat lama sudah tidak digunakan.", active_app: active.app, takeover_available: true }, 409);
        }
        // Session takeover is permitted only after the same username/password verification above.
        // Revoke every previous device session before creating the new single active session.
        if (active && takeover) {
          await env.DB.prepare("UPDATE identity_sessions SET revoked_at=unixepoch() WHERE petugas_id=? AND revoked_at IS NULL").bind(account.id).run();
        }
        const token = Array.from(crypto.getRandomValues(new Uint8Array(32))).map(b => b.toString(16).padStart(2, "0")).join("");
        const ttl = 12 * 60 * 60;
        try {
          await env.DB.prepare("INSERT INTO identity_sessions (token_hash,petugas_id,app,expires_at) VALUES (?,?,?,unixepoch()+?)")
            .bind(await sha256(token), account.id, app, ttl).run();
        } catch (error) {
          // A unique active-session index closes the race between simultaneous device logins.
          console.warn("identity-single-device-session-conflict", account.id, error);
          return response(req, env, { error: "account_active_on_another_device", message: "Akun sedang aktif di perangkat lain. Percobaan login ini tidak membatalkan sesi perangkat aktif." }, 409);
        }
        return response(req, env, { token, expires_in: ttl, account: { id: account.id, nama: account.nama, username: account.username, peran: account.peran, mode: account.mode, wilayah: account.wilayah, candidate_code: candidateCode, app } });
      }
      if (url.pathname === "/v1/session/check") {
        const body = await req.json() as { app?: string };
        const session = await currentSession(req, env);
        if (!session || (body.app !== "team" && body.app !== "monitor") || session.app !== body.app || appForRole(normalize(session.peran)) !== session.app) return response(req, env, { valid: false }, 401);
        // Backfill candidate scope for sessions created before this migration without forcing users to reinstall or log in again.
        if (session.candidate_code == null) {
          const account: Account = { id: String(session.petugas_id), nama: String(session.nama), username: String(session.username), peran: String(session.peran), mode: session.mode == null ? null : String(session.mode), wilayah: session.wilayah == null ? null : String(session.wilayah), status: String(session.status) };
          const candidateCode = await candidateCodeForAccount(env, account);
          if (candidateCode === null) return response(req, env, { valid: false, error: "candidate_assignment_required" }, 403);
          await syncAccount(env, account, candidateCode);
          session.candidate_code = candidateCode;
        }
        return response(req, env, { valid: true, app: session.app, account: { id: session.petugas_id, nama: session.nama, username: session.username, peran: session.peran, mode: session.mode, wilayah: session.wilayah, candidate_code: session.candidate_code || null } });
      }
      if (url.pathname === "/v1/logout") {
        const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
        if (token) await env.DB.prepare("UPDATE identity_sessions SET revoked_at=unixepoch() WHERE token_hash=? AND revoked_at IS NULL").bind(await sha256(token)).run();
        return response(req, env, { success: true });
      }
      if (url.pathname === "/internal/account-sync") {
        const raw = await req.text();
        const supplied = req.headers.get("x-identity-signature") || "";
        if (!(await verifyEventSignature(raw, supplied, env.IDENTITY_EVENT_SECRET))) return response(req, env, { error: "unauthorized" }, 401);
        let parsed: unknown;
        try {
          parsed = JSON.parse(raw);
        } catch {
          return response(req, env, { error: "invalid_json" }, 400);
        }
        let event;
        try {
          event = mapIdentityEvent(parsed);
        } catch {
          return response(req, env, { error: "invalid_event" }, 400);
        }
        const seen = await env.DB.prepare("SELECT event_id FROM identity_events WHERE event_id=?").bind(event.event_id).first();
        if (seen) return response(req, env, { success: true, duplicate: true });
        if (event.type === "account.upsert" && event.account?.id) await syncAccount(env, event.account);
        else if (event.type === "account.password_changed" && event.petugas_id) {
          await env.DB.prepare("UPDATE identity_sessions SET revoked_at=unixepoch() WHERE petugas_id=? AND revoked_at IS NULL").bind(event.petugas_id).run();
        }
        else if ((event.type === "account.delete" || event.type === "account.revoke") && event.petugas_id) {
          await env.DB.prepare("UPDATE identity_accounts SET status='Nonaktif',updated_at=unixepoch() WHERE petugas_id=?").bind(event.petugas_id).run();
          await env.DB.prepare("UPDATE identity_sessions SET revoked_at=unixepoch() WHERE petugas_id=? AND revoked_at IS NULL").bind(event.petugas_id).run();
        } else return response(req, env, { error: "invalid_event" }, 400);
        await env.DB.prepare("INSERT INTO identity_events (event_id,processed_at) VALUES (?,unixepoch())").bind(event.event_id).run();
        return response(req, env, { success: true });
      }
      return response(req, env, { error: "not_found" }, 404);
    } catch (error) {
      console.error("identity-bridge", error);
      return response(req, env, { error: "internal_error" }, 500);
    }
  },
  scheduled(_controller: { scheduledTime: number; cron: string }, env: Env, ctx: { waitUntil(promise: Promise<unknown>): void }) {
    if (env.IDENTITY_DISPATCH_ENABLED !== "true" || !env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) return;
    const baseUrl = env.SUPABASE_URL.endsWith("/") ? env.SUPABASE_URL.slice(0, -1) : env.SUPABASE_URL;
    const endpoint = baseUrl + "/functions/v1/pemenangan-identity-dispatch";
    ctx.waitUntil(fetch(endpoint, {
      method: "POST",
      headers: {
        apikey: env.SUPABASE_SERVICE_ROLE_KEY,
      },
    }).then(async (r) => {
      if (!r.ok) console.error("identity outbox dispatch returned HTTP", r.status);
    }).catch((error) => console.error("identity outbox dispatch failed", error)));
  },
};
