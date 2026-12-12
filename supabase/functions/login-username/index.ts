import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function reply(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

async function sha256(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

function makeToken() {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)))
    .map((b) => b.toString(16).padStart(2, "0")).join("");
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

      const { data: petugas, error } = await db.from("petugas")
        .select("id, nama, username, peran, mode, wilayah, kontak, status")
        .ilike("username", username).maybeSingle();
      if (error) {
        console.error("Lookup petugas:", error.message);
        return reply({ error: "Gagal membaca akun petugas." }, 500);
      }
      if (!petugas) { console.warn("LOGIN_DIAG account_not_found"); return reply({ error: "Username atau password tidak sesuai." }, 401); }
      console.log("LOGIN_DIAG account_found", { petugasId: petugas.id, status: petugas.status });
      const { data: credential, error: credentialError } = await db.from("petugas_kredensial")
        .select("password_hash").eq("petugas_id", petugas.id).maybeSingle();
      console.log("LOGIN_DIAG credential_row", {
        projectHost: (() => { try { return new URL(url).host; } catch { return "invalid_url"; } })(),
        found: !!credential,
        hashLength: credential?.password_hash ? String(credential.password_hash).length : 0,
        queryError: credentialError?.message ?? null,
      });
      if (String(petugas.status || "").toLowerCase() !== "aktif") {
        return reply({ error: "Akun ini nonaktif. Hubungi Admin Panitia." }, 403);
      }

      const { data: cocok, error: verifyError } = await db.rpc("verifikasi_password_petugas", {
        p_petugas_id: petugas.id, p_password: password,
      });
      if (verifyError) {
        console.error("Verifikasi password:", verifyError.message);
        return reply({ error: "Verifikasi password di server gagal." }, 500);
      }
      console.log("LOGIN_DIAG password_verify", { petugasId: petugas.id, resultType: typeof cocok, result: cocok === true ? "true" : cocok === false ? "false" : String(cocok) });
      if (cocok !== true) return reply({ error: "Username atau password tidak sesuai." }, 401);

      const token = makeToken();
      const { data: sessionCreated, error: saveSessionError } = await db.rpc("buat_sesi_petugas_tunggal", {
        p_petugas_id: petugas.id,
        p_token_hash: await sha256(token),
        p_berlaku_sampai: new Date(Date.now() + 7 * 86400000).toISOString(),
      });
      if (saveSessionError) {
        console.error("Simpan sesi:", saveSessionError.message);
        return reply({ error: "Sesi login gagal dibuat. Silakan coba kembali." }, 500);
      }
      if (sessionCreated !== true) {
        return reply({ error: "Akun ini sedang digunakan pada perangkat lain. Keluar dari perangkat tersebut terlebih dahulu." }, 409);
      }
      return reply({ token, petugas });
    }

    const bearer = req.headers.get("Authorization") || "";
    const token = bearer.replace(/^Bearer\s+/i, "").trim();
    if (!token) return reply({ error: "Sesi petugas diperlukan." }, 401);

    const { data: session, error: sessionError } = await db.from("petugas_sesi")
      .select("petugas_id, berlaku_sampai")
      .eq("token_hash", await sha256(token))
      .gt("berlaku_sampai", new Date().toISOString())
      .maybeSingle();
    if (sessionError || !session) return reply({ error: "Sesi tidak valid atau telah berakhir." }, 401);

    const { data: caller, error: callerError } = await db.from("petugas")
      .select("id, nama, username, peran, mode, wilayah, kontak, status")
      .eq("id", session.petugas_id).maybeSingle();
    if (callerError || !caller || String(caller.status || "").toLowerCase() !== "aktif") {
      return reply({ error: "Sesi tidak valid atau akun tidak aktif." }, 401);
    }
    if (action === "logout") {
      const { error: revokeError } = await db.from("petugas_sesi")
        .delete().eq("token_hash", await sha256(token));
      if (revokeError) {
        console.error("Logout session revoke:", revokeError.message);
        return reply({ error: "Sesi gagal ditutup di server." }, 500);
      }
      return reply({ success: true });
    }
    if (action === "me") return reply({ petugas: caller });

    const role = String(caller.peran || "").trim().toLowerCase().replace(/\s+/g, " ");
    const isAdminPusat = role === "admin pusat";
    if (!isAdminPusat) return reply({ error: "Hanya Admin Pusat yang boleh mengelola akun petugas." }, 403);

    if (action === "reveal_password") {
      const id = String(body?.id || "").trim();
      if (!id) return reply({ error: "ID akun wajib diisi." }, 400);
      const { data: password, error } = await db.rpc("ambil_password_petugas_terenkripsi", {
        p_petugas_id: id,
      });
      if (error) {
        console.error("Ambil password terenkripsi:", error.message);
        return reply({ error: "Password akun gagal dibaca dari penyimpanan terenkripsi." }, 500);
      }
      return reply({ password: typeof password === "string" ? password : null });
    }

    if (action === "list") {
      const { data, error } = await db.from("petugas")
        .select("id, nama, username, peran, mode, wilayah, kontak, status")
        .order("dibuat_pada", { ascending: true });
      if (error) return reply({ error: "Gagal membaca akun petugas." }, 500);
      return reply({ petugas: data || [] });
    }

    if (action === "save") {
      const a = body?.petugas || {};
      const id = String(a.id || "").trim();
      const nama = String(a.nama || "").trim();
      const username = String(a.username || "").trim().toLowerCase();
      const password = typeof a.password === "string" ? a.password : "";
      const peran = String(a.peran || "").trim();
      const allowedRoles = new Set(["admin pusat", "admin", "petugas kpps", "calon kepala desa", "pemantau"]);
      if (!allowedRoles.has(peran.toLowerCase().replace(/\s+/g, " "))) {
        return reply({ error: "Peran akun tidak termasuk pilihan yang diizinkan." }, 400);
      }
      const mode = String(a.mode || (/petugas kpps/i.test(peran) ? "kpps" : (/calon|pemantau/i.test(peran) ? "calon" : "office")));
      const wilayah = String(a.wilayah || "").trim();
      const kontak = String(a.kontak || "").trim();
      const status = a.status === "Nonaktif" ? "Nonaktif" : "Aktif";
      if (!nama || !username || !peran) return reply({ error: "Nama, username, dan peran wajib diisi." }, 400);
      if (!/^[a-z0-9._-]{3,40}$/.test(username)) return reply({ error: "Username harus 3-40 karakter: huruf, angka, titik, garis bawah, atau tanda hubung." }, 400);

      const { data: duplicate, error: duplicateError } = await db.from("petugas")
        .select("id").ilike("username", username).maybeSingle();
      if (duplicateError) return reply({ error: "Gagal memeriksa username." }, 500);
      if (duplicate && duplicate.id !== id) return reply({ error: "Username sudah digunakan." }, 409);

      const record = { nama, username, peran, mode, wilayah, kontak, status, diperbarui_pada: new Date().toISOString() };
      let saved;
      if (id) {
        const { data, error } = await db.from("petugas").update(record).eq("id", id)
          .select("id, nama, username, peran, mode, wilayah, kontak, status").maybeSingle();
        if (error || !data) return reply({ error: "Gagal memperbarui profil petugas." }, 500);
        saved = data;
      } else {
        if (!password) return reply({ error: "Password wajib diisi untuk akun baru." }, 400);
        const newId = "PTG-" + crypto.randomUUID().slice(0, 8).toUpperCase();
        const { data, error } = await db.from("petugas").insert({ id: newId, ...record })
          .select("id, nama, username, peran, mode, wilayah, kontak, status").single();
        if (error) return reply({ error: "Gagal membuat profil petugas: " + error.message }, 500);
        saved = data;
      }

      if (password) {
        const { data: passwordSet, error: passwordError } = await db.rpc("atur_password_petugas", {
          p_petugas_id: saved.id, p_password: password,
        });
        if (passwordError || passwordSet !== true) {
          console.error("Atur password:", passwordError?.message || "RPC returned false");
          return reply({ error: "Profil tersimpan, tetapi password gagal disimpan." }, 500);
        }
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
        if (status === "Nonaktif") await db.from("petugas_sesi").delete().eq("petugas_id", id);
        return reply({ petugas: data });
      }
      await db.from("petugas_sesi").delete().eq("petugas_id", id);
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
