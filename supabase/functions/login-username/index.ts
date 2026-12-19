import { createClient } from "npm:@supabase/supabase-js@2";
import { createPetugasToken, verifyPetugasToken } from "../_shared/petugas-token.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

async function loginBucketKey(username: string, ip: string): Promise<string> {
  const bytes = new TextEncoder().encode("pilkades-login-v1|" + username + "|" + ip);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((value) => value.toString(16).padStart(2, "0")).join("");
}

function reply(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return reply({ error: "Metode tidak diizinkan." }, 405);

  try {
    const url = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !serviceKey) return reply({ error: "Konfigurasi server belum lengkap." }, 500);

    const db = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const body = await req.json();
    const action = String(body?.action || "");

    if (action === "login") {
      const username = String(body?.username || "").trim().toLowerCase();
      const password = typeof body?.password === "string" ? body.password : "";
      if (!username || !password) return reply({ error: "Username dan password wajib diisi." }, 400);
      const ip = (req.headers.get("cf-connecting-ip") || (req.headers.get("x-forwarded-for") || "").split(",")[0] || "unknown").trim();
      const bucketKey = await loginBucketKey(username, ip);
      const { data: retryAfter, error: rateLimitError } = await db.rpc("pilkades_login_attempt_status", { p_bucket_key: bucketKey });
      if (rateLimitError) {
        console.error("Login rate-limit check:", rateLimitError.message);
        return reply({ error: "Pemeriksaan keamanan login gagal. Coba kembali." }, 500);
      }
      if (Number(retryAfter || 0) > 0) {
        return reply({ error: "Terlalu banyak percobaan login. Coba kembali setelah beberapa menit.", retry_after_seconds: Number(retryAfter) }, 429);
      }

      const { data: petugas, error } = await db.from("petugas")
        .select("id, nama, username, peran, mode, wilayah, kontak, status")
        .ilike("username", username).maybeSingle();
      if (error) {
        console.error("Lookup petugas:", error.message);
        return reply({ error: "Gagal membaca akun petugas." }, 500);
      }
      if (!petugas) { await db.rpc("pilkades_login_attempt_fail", { p_bucket_key: bucketKey }); return reply({ error: "Username atau password tidak sesuai." }, 401); }
      if (String(petugas.status || "").toLowerCase() !== "aktif") {
        await db.rpc("pilkades_login_attempt_fail", { p_bucket_key: bucketKey });
        return reply({ error: "Akun ini nonaktif. Hubungi Admin Panitia." }, 403);
      }

      const loginRole = String(petugas.peran || "").trim().toLowerCase().replace(/\s+/g, " ");
      if (loginRole === "tim pemenangan" && ["team01", "team02"].includes(username)) {
        return reply({ error: "Akun Team legacy hanya untuk arsip Admin Panitia. Gunakan akun Team baru yang memiliki penugasan calon dan TPS." }, 403);
      }

      const { data: cocok, error: verifyError } = await db.rpc("verifikasi_password_petugas", {
        p_petugas_id: petugas.id, p_password: password,
      });
      if (verifyError) {
        console.error("Verifikasi password:", verifyError.message);
        return reply({ error: "Verifikasi password di server gagal." }, 500);
      }
      if (cocok !== true) {
        await db.rpc("pilkades_login_attempt_fail", { p_bucket_key: bucketKey });
        return reply({ error: "Username atau password tidak sesuai." }, 401);
      }
      await db.rpc("pilkades_login_attempt_clear", { p_bucket_key: bucketKey });

      // Reject a second device while this account already has an active session.
      // A primary-key insert makes the check atomic under concurrent login attempts.
      const sessionId = crypto.randomUUID();
      const { error: sessionError } = await db.from("pilkades_petugas_sessions").insert({
        petugas_id: petugas.id,
        session_id: sessionId,
        updated_at: new Date().toISOString(),
      });
      if (sessionError) {
        if (sessionError.code === "23505") {
          return reply({ error: "Akun ini sedang aktif di perangkat lain. Keluar dari perangkat tersebut terlebih dahulu sebelum login di perangkat baru." }, 409);
        }
        console.error("Create single-device session:", sessionError.message);
        return reply({ error: "Sesi perangkat gagal dibuat. Coba login kembali." }, 500);
      }
      const token = await createPetugasToken(petugas.id, serviceKey, sessionId);
      return reply({ token, petugas });
    }

    const bearer = req.headers.get("Authorization") || "";
    const token = bearer.replace(/^Bearer\s+/i, "").trim();
    const identity = await verifyPetugasToken(token, serviceKey);
    if (!identity) return reply({ error: "Token login tidak valid atau telah kedaluwarsa. Silakan login kembali." }, 401);

    if (!identity.sid) return reply({ error: "Sesi perangkat sudah digantikan oleh login lain. Silakan login kembali." }, 401);
    const { data: activeSession, error: sessionCheckError } = await db.from("pilkades_petugas_sessions")
      .select("session_id").eq("petugas_id", identity.sub).maybeSingle();
    if (sessionCheckError || !activeSession || activeSession.session_id !== identity.sid) {
      return reply({ error: "Akun ini telah login di perangkat lain. Sesi pada perangkat ini sudah berakhir." }, 401);
    }
    const { data: caller, error: callerError } = await db.from("petugas")
      .select("id, nama, username, peran, mode, wilayah, kontak, status")
      .eq("id", identity.sub).maybeSingle();
    if (callerError || !caller || String(caller.status || "").toLowerCase() !== "aktif") {
      return reply({ error: "Sesi tidak valid atau akun tidak aktif." }, 401);
    }
    if (action === "logout") {
      await db.from("pilkades_petugas_sessions").delete().eq("petugas_id", identity.sub).eq("session_id", identity.sid);
      return reply({ success: true });
    }
    if (action === "me") {
      const { data: assignment } = await db.from("pilkades_petugas_penugasan_calon")
        .select("calon_id,tps_id,jenis_penugasan,status")
        .eq("petugas_id", caller.id).eq("status", "Aktif").maybeSingle();
      return reply({ petugas: { ...caller, calon_id: assignment?.calon_id || null, tps_id: assignment?.tps_id || null } });
    }

    // Backward-compatible alias: the Admin UI currently sends "reveal_password".
    // Keep both names mapped to the same privileged password-review handler.
    if (action === "review_password" || action === "reveal_password") {
      const callerRole = String(caller.peran || "").trim().toLowerCase().replace(/\s+/g, " ");
      if (!["admin pusat", "admin", "administrator panitia", "admin panitia"].includes(callerRole)) {
        return reply({ error: "Hanya Admin Pusat atau Administrator Panitia yang dapat meninjau password akun." }, 403);
      }
      const targetId = String(body?.id || "").trim();
      if (!targetId) return reply({ error: "ID akun wajib diisi." }, 400);
      const { data: target, error: targetError } = await db.from("petugas").select("id").eq("id", targetId).maybeSingle();
      if (targetError || !target) return reply({ error: "Akun petugas tidak ditemukan." }, 404);
      const { data: password, error: passwordError } = await db.rpc("ambil_password_petugas_terenkripsi", { p_petugas_id: targetId });
      if (passwordError) {
        console.error("Review password:", passwordError.message);
        return reply({ error: "Password akun belum dapat ditinjau. Perbarui password akun ini terlebih dahulu." }, 409);
      }
      if (typeof password !== "string" || !password) {
        return reply({ error: "Password akun ini belum tersimpan dalam bentuk yang dapat ditinjau. Perbarui password akun ini satu kali." }, 409);
      }
      return reply({ password });
    }

    const role = String(caller.peran || "").trim().toLowerCase().replace(/\s+/g, " ");
    const canManageOperationalAccounts = role === "admin pusat" || role === "administrator panitia" || role === "admin panitia";
    if (!canManageOperationalAccounts) return reply({ error: "Hanya Administrator Panitia atau Admin Pusat yang boleh mengelola akun petugas." }, 403);

    if (action === "team_options") {
      const { data: calonRows, error: calonError } = await db.from("pilkades_operational_data")
        .select("record_key,data").eq("dataset_key", "data_calon").eq("is_deleted", false);
      const { data: tpsRows, error: tpsError } = await db.from("pilkades_operational_data")
        .select("record_key,data").eq("dataset_key", "daftar_tps").eq("is_deleted", false);
      if (calonError || tpsError) return reply({ error: "Gagal memuat pilihan calon dan TPS." }, 500);
      const orderedCalonRows = [...(calonRows || [])].sort((a: any, b: any) => {
        const orderA = Number(a.data?.nomorUrut ?? a.data?.nomor_urut ?? a.data?.urutan ?? a.data?.noUrut);
        const orderB = Number(b.data?.nomorUrut ?? b.data?.nomor_urut ?? b.data?.urutan ?? b.data?.noUrut);
        const hasA = Number.isFinite(orderA) && orderA > 0;
        const hasB = Number.isFinite(orderB) && orderB > 0;
        if (hasA && hasB && orderA !== orderB) return orderA - orderB;
        if (hasA !== hasB) return hasA ? -1 : 1;
        const createdA = Number(a.data?.createdAt || 0);
        const createdB = Number(b.data?.createdAt || 0);
        if (createdA !== createdB) return createdA - createdB;
        return String(a.record_key).localeCompare(String(b.record_key));
      });
      const calon = orderedCalonRows.map((row: any, index: number) => ({
        id: row.record_key, kode: String(index + 1).padStart(2, "0"),
        nama: String(row.data?.nama || "")
      })).filter((row: any) => row.id && row.nama);
      const tps = (tpsRows || []).map((row: any) => ({
        id: row.record_key,
        label: String(row.data?.nomor || row.data?.label || row.data?.nama || "")
      })).filter((row: any) => row.id && /^TPS\s*0*\d+$/i.test(row.label))
        .sort((a: any,b: any) => Number(a.label.replace(/\\D/g,""))-Number(b.label.replace(/\\D/g,"")));
      return reply({ calon, tps });
    }

    if (action === "list") {
      const { data, error } = await db.from("petugas")
        .select("id, nama, username, peran, mode, wilayah, kontak, status")
        .order("dibuat_pada", { ascending: true });
      if (error) return reply({ error: "Gagal membaca akun petugas." }, 500);
      const ids = (data || []).map((row: any) => row.id);
      const assignmentsById: Record<string, any> = {};
      if (ids.length) {
        const { data: assignments, error: assignmentError } = await db.from("pilkades_petugas_penugasan_calon")
          .select("petugas_id,calon_id,tps_id,jenis_penugasan,status")
          .in("petugas_id", ids).order("dibuat_pada", { ascending: false }).order("id", { ascending: false });
        if (assignmentError) return reply({ error: "Gagal membaca penugasan akun." }, 500);
        (assignments || []).forEach((row: any) => { if (!assignmentsById[row.petugas_id]) assignmentsById[row.petugas_id] = row; });
      }
      return reply({ petugas: (data || []).map((row: any) => ({
        ...row, calon_id: assignmentsById[row.id]?.calon_id || null,
        tps_id: assignmentsById[row.id]?.tps_id || null,
        jenis_penugasan: assignmentsById[row.id]?.jenis_penugasan || null
      })) });
    }

    if (action === "save") {
      const a = body?.petugas || {};
      const id = String(a.id || "").trim();
      const nama = String(a.nama || "").trim();
      const requestedUsername = String(a.username || "").trim().toLowerCase();
      const password = typeof a.password === "string" ? a.password : "";
      const peran = String(a.peran || "").trim();
      const normalizedRole = peran.toLowerCase().replace(/\s+/g, " ");
      const allowedRoles = new Set(["admin pusat", "admin", "administrator panitia", "admin panitia", "petugas kpps", "saksi", "calon kepala desa", "pemantau", "pemantau calon", "tim pemenangan", "koordinator team pemenangan"]);
      if (!allowedRoles.has(normalizedRole)) return reply({ error: "Peran akun tidak termasuk pilihan yang diizinkan." }, 400);
      const isTeam = normalizedRole === "tim pemenangan";
      const mode = String(a.mode || (/koordinator team pemenangan/i.test(peran) ? "pemantau-pemenangan" : (/petugas kpps/i.test(peran) ? "kpps" : (isTeam ? "team-pemenangan" : (/calon|pemantau/i.test(peran) ? "calon" : "office")))));
      const wilayah = String(a.wilayah || "").trim();
      const kontak = String(a.kontak || "").trim();
      const status = a.status === "Nonaktif" ? "Nonaktif" : "Aktif";
      if (!nama || !peran) return reply({ error: "Nama dan peran wajib diisi." }, 400);
      const isGeneratedScopedRole = ["saksi", "pemantau calon", "koordinator team pemenangan"].includes(normalizedRole);
      if (!isTeam && !isGeneratedScopedRole && (!requestedUsername || !/^[a-z0-9._-]{3,40}$/.test(requestedUsername))) {
        return reply({ error: "Username harus 3-40 karakter." }, 400);
      }

      if (isTeam) {
        if (!id) {
          const calonId = String(a.calon_id || "").trim();
          const tpsId = String(a.tps_id || "").trim();
          if (!calonId || !tpsId || !password) return reply({ error: "Calon, TPS, dan password wajib dipilih untuk akun Team Pemenangan baru." }, 400);
          if (password.length < 8) return reply({ error: "Password minimal 6 karakter." }, 400);
          const { data: saved, error: createError } = await db.rpc("pilkades_admin_create_team_account", {
            p_actor_id: caller.id, p_nama: nama, p_calon_id: calonId, p_tps_id: tpsId,
            p_kontak: kontak, p_password: password, p_status: status
          });
          if (createError || !saved) {
            console.error("Create Team account:", createError?.message || "empty result");
            return reply({ error: "Akun Team Pemenangan gagal dibuat: " + (createError?.message || "kesalahan database") }, 500);
          }
          return reply({ petugas: saved });
        }
        const { data: existing, error: existingError } = await db.from("petugas")
          .select("id,username,peran,mode").eq("id", id).maybeSingle();
        if (existingError || !existing) return reply({ error: "Akun Team Pemenangan tidak ditemukan." }, 404);
        const { data: activeAssignment, error: activeAssignmentError } = await db.from("pilkades_petugas_penugasan_calon")
          .select("id,calon_id,tps_id,status").eq("petugas_id", id).eq("jenis_penugasan", "team_pemenangan")
          .order("dibuat_pada", { ascending: false }).limit(1).maybeSingle();
        if (activeAssignmentError) return reply({ error: "Gagal membaca penugasan akun." }, 500);
        if (!activeAssignment) {
          if (["team01","team02"].includes(String(existing.username).toLowerCase())) {
            const legacyRecord = { nama, username: existing.username, peran: "Tim Pemenangan", mode: "team-pemenangan", wilayah, kontak, status, diperbarui_pada: new Date().toISOString() };
            const { data: saved, error } = await db.from("petugas").update(legacyRecord).eq("id", id)
              .select("id,nama,username,peran,mode,wilayah,kontak,status").maybeSingle();
            if (error || !saved) return reply({ error: "Gagal memperbarui akun legacy." }, 500);
            if (password) {
              const { data: ok, error: passError } = await db.rpc("atur_password_petugas", { p_petugas_id: id, p_password: password });
              if (passError || ok !== true) return reply({ error: "Profil tersimpan, tetapi password gagal diperbarui." }, 500);
            }
            return reply({ petugas: { ...saved, calon_id: null, tps_id: null, legacy: true } });
          }
          return reply({ error: "Akun Team ini belum memiliki penugasan calon. Buat akun baru agar penomoran dan penugasannya benar." }, 409);
        }
        const calonId = String(a.calon_id || "").trim();
        const tpsId = String(a.tps_id || "").trim();
        if (!calonId || !tpsId) return reply({ error: "Calon dan TPS wajib dipilih." }, 400);
        if (password && password.length < 8) return reply({ error: "Password minimal 6 karakter." }, 400);
        const { data: saved, error: updateAssignmentError } = await db.rpc("pilkades_admin_update_team_assignment", {
          p_actor_id: caller.id, p_petugas_id: id, p_nama: nama, p_calon_id: calonId,
          p_tps_id: tpsId, p_kontak: kontak, p_password: password || null, p_status: status
        });
        if (updateAssignmentError || !saved) {
          console.error("Update Team assignment:", updateAssignmentError?.message || "empty result");
          return reply({ error: "Penugasan akun Team Pemenangan gagal diperbarui: " + (updateAssignmentError?.message || "kesalahan database") }, 500);
        }
        return reply({ petugas: saved });

      }

      if (id && normalizedRole === "koordinator team pemenangan") {
        const { data: previousAccount, error: previousAccountError } = await db.from("petugas")
          .select("peran").eq("id", id).maybeSingle();
        if (previousAccountError) return reply({ error: "Gagal memeriksa jenis akun sebelumnya." }, 500);
        const previousRole = String(previousAccount?.peran || "").trim().toLowerCase().replace(/\\s+/g, " ");
        if (previousRole === "tim pemenangan") {
          return reply({ error: "Akun Team Pemenangan tidak dapat diubah menjadi Koordinator. Buat akun Koordinator baru agar username menggunakan pola koord." }, 409);
        }
      }

      const scopedRoleKey = normalizedRole === "saksi" ? "saksi" :
        normalizedRole === "pemantau calon" ? "pemantau_calon" :
        normalizedRole === "koordinator team pemenangan" ? "koordinator_team_pemenangan" : "";
      if (scopedRoleKey) {
        const calonId = String(a.calon_id || "").trim();
        const tpsId = scopedRoleKey === "saksi" ? String(a.tps_id || "").trim() : "";
        if (!calonId || (scopedRoleKey === "saksi" && !tpsId)) {
          return reply({ error: scopedRoleKey === "saksi" ? "Calon dan TPS wajib dipilih untuk akun Saksi." : "Calon wajib dipilih untuk akun pemantau." }, 400);
        }
        if (!id && (!password || password.length < 8)) return reply({ error: "Password minimal 6 karakter wajib diisi untuk akun baru." }, 400);
        if (password && password.length < 8) return reply({ error: "Password minimal 6 karakter." }, 400);
        const { data: saved, error: saveError } = await db.rpc("pilkades_admin_save_scoped_account", {
          p_actor_id: caller.id, p_petugas_id: id || null, p_nama: nama, p_role_key: scopedRoleKey,
          p_calon_id: calonId, p_tps_id: tpsId || null, p_kontak: kontak,
          p_password: password || null, p_status: status
        });
        if (saveError || !saved) {
          console.error("Save scoped account:", saveError?.message || "empty result");
          return reply({ error: "Akun " + peran + " gagal disimpan: " + (saveError?.message || "kesalahan database") }, 500);
        }
        return reply({ petugas: saved });
      }

      const username = requestedUsername;
      if (!username || !/^[a-z0-9._-]{3,40}$/.test(username)) return reply({ error: "Username harus 3-40 karakter." }, 400);
      if (id) {
        const { data: currentAccount, error: currentAccountError } = await db.from("petugas")
          .select("id,username,peran").eq("id", id).maybeSingle();
        if (currentAccountError) return reply({ error: "Gagal memeriksa peran akun lama." }, 500);
        const currentRole = String(currentAccount?.peran || "").trim().toLowerCase().replace(/\s+/g, " ");
        if (currentAccount && ["saksi", "pemantau calon", "koordinator team pemenangan"].includes(currentRole) && normalizedRole !== currentRole) {
          return reply({ error: "Akun Saksi/Pemantau/Koordinator tidak dapat diubah menjadi jenis akun lain. Buat akun baru sesuai perannya." }, 409);
        }
        if (currentAccount && (
          currentRole === "tim pemenangan" ||
          ["team01","team02"].includes(String(currentAccount.username || "").toLowerCase())
        )) {
          return reply({ error: "Akun Team Pemenangan/legacy tidak dapat diubah menjadi peran lain. Buat akun baru sesuai penugasannya." }, 409);
        }
      }
      // Username disimpan dalam huruf kecil. Gunakan exact equality, bukan ILIKE:
      // ILIKE memperlakukan "_" dan "%" sebagai wildcard sehingga bisa menolak
      // username berbeda yang kebetulan cocok dengan pola.
      let duplicateQuery = db.from("petugas")
        .select("id,nama,username")
        .eq("username", username);
      if (id) duplicateQuery = duplicateQuery.neq("id", id);
      const { data: duplicate, error: duplicateError } = await duplicateQuery.limit(1).maybeSingle();
      if (duplicateError) {
        console.error("Username duplicate check:", duplicateError.message);
        return reply({ error: "Gagal memeriksa username." }, 500);
      }
      if (duplicate) return reply({
        error: "Username sudah digunakan oleh akun " + String(duplicate.nama || duplicate.username || "lain") + ". Gunakan username berbeda.",
        duplicate_id: duplicate.id
      }, 409);
      const record = { nama, username, peran, mode, wilayah, kontak, status, diperbarui_pada: new Date().toISOString() };
      let saved;
      if (id) {
        const { data, error } = await db.from("petugas").update(record).eq("id", id)
          .select("id,nama,username,peran,mode,wilayah,kontak,status").maybeSingle();
        if (error || !data) return reply({ error: "Gagal memperbarui profil petugas." }, 500);
        saved = data;
      } else {
        if (!password) return reply({ error: "Password wajib diisi untuk akun baru." }, 400);
        const newId = "PTG-" + crypto.randomUUID().slice(0, 8).toUpperCase();
        const { data, error } = await db.from("petugas").insert({ id: newId, ...record })
          .select("id,nama,username,peran,mode,wilayah,kontak,status").single();
        if (error) return reply({ error: "Gagal membuat profil petugas: " + error.message }, 500);
        saved = data;
      }
      if (password) {
        const { data: passwordSet, error: passwordError } = await db.rpc("atur_password_petugas", {
          p_petugas_id: saved.id, p_password: password,
        });
        if (passwordError || passwordSet !== true) return reply({ error: "Profil tersimpan, tetapi password gagal disimpan." }, 500);
      }
      return reply({ petugas: saved });
    }

    if (action === "status" || action === "delete") {
      const id = String(body?.id || "").trim();
      if (!id) return reply({ error: "ID akun wajib diisi." }, 400);
      if (id === caller.id) return reply({ error: "Akun Admin Pusat yang sedang digunakan tidak boleh dihapus atau dinonaktifkan." }, 400);
      if (action === "status") {
        const status = body.status === "Aktif" ? "Aktif" : "Nonaktif";
        const { data, error } = await db.from("petugas").update({
          status, diperbarui_pada: new Date().toISOString(),
        }).eq("id", id).select("id, nama, username, peran, mode, wilayah, kontak, status").single();
        if (error) return reply({ error: "Gagal mengubah status akun." }, 500);
        const { data: assignment } = await db.from("pilkades_petugas_penugasan_calon")
          .select("id").eq("petugas_id", id).eq("status", status === "Aktif" ? "Nonaktif" : "Aktif")
          .order("dibuat_pada", { ascending: false }).limit(1).maybeSingle();
        if (assignment) {
          await db.from("pilkades_petugas_penugasan_calon").update({
            status, berakhir_pada: status === "Nonaktif" ? new Date().toISOString() : null
          }).eq("id", assignment.id);
        }
        return reply({ petugas: data });
      }
      const { data: target, error: targetError } = await db.from("petugas")
        .select("id,username,peran").eq("id", id).maybeSingle();
      if (targetError || !target) return reply({ error: "Akun petugas tidak ditemukan." }, 404);
      await db.from("pilkades_petugas_penugasan_calon").update({
        status: "Nonaktif", berakhir_pada: new Date().toISOString()
      }).eq("petugas_id", id).eq("status", "Aktif");
      await db.from("petugas_kredensial").delete().eq("petugas_id", id);
      const { error } = await db.from("petugas").delete().eq("id", id);
      if (error) return reply({ error: "Gagal menghapus akun petugas: " + error.message }, 500);
      return reply({ success: true });
    }

    return reply({ error: "Aksi tidak dikenal." }, 400);
  } catch (error) {
    console.error("login-username:", error);
    return reply({ error: "Terjadi kesalahan pada server." }, 500);
  }
});
