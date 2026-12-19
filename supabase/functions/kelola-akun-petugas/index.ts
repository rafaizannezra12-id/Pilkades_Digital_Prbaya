import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function response(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

function syntheticEmail(username: string) {
  const normalized = username.trim().toLowerCase();
  const safe = normalized.replace(/[^a-z0-9._-]/g, "");
  return `${safe}@akun.pilkades.invalid`;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return response({ error: "Metode tidak diizinkan." }, 405);

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    if (!supabaseUrl || !serviceKey || !anonKey) return response({ error: "Konfigurasi server belum lengkap." }, 500);

    const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const body = await req.json();
    const action = String(body?.action || "");

    // Login menerima username dari form, lalu mencari kredensial Auth melalui auth_user_id.
    // Email Auth tetap internal dan boleh berbeda; tidak ada email yang diminta dari petugas.
    if (action === "login") {
      const username = String(body?.username || "").trim();
      const password = typeof body?.password === "string" ? body.password : "";
      if (!username || !password) return response({ error: "Username dan password wajib diisi." }, 400);

      const { data: profile, error: lookupError } = await admin.from("petugas")
        .select("id, auth_user_id, nama, username, peran, mode, wilayah, kontak, status")
        .ilike("username", username).maybeSingle();
      if (lookupError || !profile || !profile.auth_user_id) {
        return response({ error: "Username atau password tidak sesuai." }, 401);
      }
      if (String(profile.status || "").toLowerCase() !== "aktif") {
        return response({ error: "Akun ini nonaktif. Hubungi Admin Panitia." }, 403);
      }

      const { data: authRecord, error: authRecordError } = await admin.auth.admin.getUserById(profile.auth_user_id);
      const authEmail = authRecord?.user?.email;
      if (authRecordError || !authEmail) return response({ error: "Autentikasi akun belum terhubung dengan benar. Hubungi Admin Panitia." }, 403);

      const loginClient = createClient(supabaseUrl, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
      const { data: loginData, error: loginError } = await loginClient.auth.signInWithPassword({ email: authEmail, password });
      if (loginError || !loginData.session) return response({ error: "Username atau password tidak sesuai." }, 401);

      return response({ session: loginData.session, petugas: profile });
    }

    const authHeader = req.headers.get("Authorization") || "";
    const token = authHeader.replace(/^Bearer\\s+/i, "");
    if (!token) return response({ error: "Sesi Panitia diperlukan." }, 401);

    const authClient = createClient(supabaseUrl, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: callerData, error: callerError } = await authClient.auth.getUser(token);
    if (callerError || !callerData.user) return response({ error: "Sesi tidak valid." }, 401);

    const { data: callerProfile, error: profileError } = await admin
      .from("petugas")
      .select("id, peran, mode, status")
      .eq("auth_user_id", callerData.user.id)
      .maybeSingle();

    const role = String(callerProfile?.peran || "").toLowerCase();
    if (profileError || !callerProfile || callerProfile.status !== "Aktif" ||
        !(role.includes("admin") || role.includes("panitia"))) {
      return response({ error: "Hanya akun Panitia aktif yang boleh mengelola akun petugas." }, 403);
    }

    if (action === "list") {
      const { data, error } = await admin.from("petugas")
        .select("id, nama, username, peran, mode, wilayah, kontak, status, auth_user_id")
        .order("dibuat_pada", { ascending: true });
      if (error) return response({ error: "Gagal membaca akun petugas." }, 500);
      return response({ petugas: data || [] });
    }

    if (action === "save") {
      const a = body?.petugas || {};
      const id = String(a.id || "").trim();
      const nama = String(a.nama || "").trim();
      const username = String(a.username || "").trim();
      const password = typeof a.password === "string" ? a.password : "";
      const peran = String(a.peran || "").trim();
      const mode = String(a.mode || (/kpps|tps|quick count/i.test(peran) ? "kpps" : "office"));
      const wilayah = String(a.wilayah || "").trim();
      const kontak = String(a.kontak || "").trim();
      const status = a.status === "Nonaktif" ? "Nonaktif" : "Aktif";
      if (!nama || !username || !peran) return response({ error: "Nama, username, dan peran wajib diisi." }, 400);
      if (!/^[a-zA-Z0-9._-]{3,40}$/.test(username)) return response({ error: "Username harus 3-40 karakter: huruf, angka, titik, garis bawah, atau tanda hubung." }, 400);

      let existing: { id: string; auth_user_id: string | null; username: string } | null = null;
      if (id) {
        const { data, error } = await admin.from("petugas")
          .select("id, auth_user_id, username").eq("id", id).maybeSingle();
        if (error) return response({ error: "Gagal membaca akun yang diedit." }, 500);
        existing = data;
        if (!existing) return response({ error: "Akun yang akan diedit tidak ditemukan di database." }, 404);
      }
      const { data: duplicate, error: duplicateError } = await admin.from("petugas")
        .select("id").ilike("username", username).maybeSingle();
      if (duplicateError) return response({ error: "Gagal memeriksa username." }, 500);
      if (duplicate && duplicate.id !== id) return response({ error: "Username sudah digunakan." }, 409);

      let authUserId = existing?.auth_user_id || null;

      if (!authUserId) {
        if (!password) return response({ error: "Password wajib diisi untuk akun baru." }, 400);
        const email = syntheticEmail(username);
        const { data: created, error: createError } = await admin.auth.admin.createUser({
          email, password, email_confirm: true,
          user_metadata: { username, nama, peran, mode },
        });
        if (createError || !created.user) return response({ error: createError?.message || "Gagal membuat autentikasi akun." }, 400);
        authUserId = created.user.id;
      } else {
        const update: Record<string, unknown> = { user_metadata: { username, nama, peran, mode } };
        if (password) update.password = password;
        const { error: updateAuthError } = await admin.auth.admin.updateUserById(authUserId, update);
        if (updateAuthError) return response({ error: "Gagal memperbarui kredensial akun." }, 400);
      }

      const record = { id: id || ("PTG-" + crypto.randomUUID().slice(0, 8).toUpperCase()), auth_user_id: authUserId,
        nama, username, peran, mode, wilayah, kontak, status, diperbarui_pada: new Date().toISOString() };
      const { data: saved, error: saveError } = await admin.from("petugas")
        .upsert(record, { onConflict: "id" })
        .select("id, nama, username, peran, mode, wilayah, kontak, status, auth_user_id")
        .single();
      if (saveError) return response({ error: "Gagal menyimpan profil petugas: " + saveError.message }, 500);

      // Pemenangan Identity Worker verifies petugas_kredensial, while this
      // function also manages Supabase Auth. Keep both password stores in sync
      // whenever a Pemenangan account password is created or explicitly changed.
      const isPemenanganAccount =
        mode === "pemantau-pemenangan" ||
        mode === "team-pemenangan" ||
        /saksi|pemantau|team pemenangan/i.test(peran);
      if (password && isPemenanganAccount) {
        const { data: credentialUpdated, error: credentialError } = await admin.rpc(
          "atur_password_petugas",
          { p_petugas_id: saved.id, p_password: password },
        );
        if (credentialError || credentialUpdated !== true) {
          console.error("kelola-akun-petugas: password identity sync failed", saved.id, credentialError);
          return response({
            error: "Profil akun tersimpan, tetapi password login aplikasi Pemenangan gagal disinkronkan. Jangan hapus akun; ulangi penyimpanan password setelah perbaikan server.",
          }, 500);
        }
      }
      return response({ petugas: saved });
    }

    if (action === "status" || action === "delete") {
      const id = String(body?.id || "").trim();
      if (!id) return response({ error: "ID akun wajib diisi." }, 400);
      const { data: target, error: targetError } = await admin.from("petugas")
        .select("id, auth_user_id").eq("id", id).maybeSingle();
      if (targetError || !target) return response({ error: "Akun tidak ditemukan." }, 404);
      if (target.auth_user_id === callerData.user.id) return response({ error: "Akun Panitia yang sedang digunakan tidak boleh dihapus atau dinonaktifkan." }, 400);

      if (action === "status") {
        const status = body.status === "Aktif" ? "Aktif" : "Nonaktif";
        const { data, error } = await admin.from("petugas").update({ status, diperbarui_pada: new Date().toISOString() })
          .eq("id", id).select("id, nama, username, peran, mode, wilayah, kontak, status, auth_user_id").single();
        if (error) return response({ error: "Gagal mengubah status akun." }, 500);
        if (target.auth_user_id) await admin.auth.admin.updateUserById(target.auth_user_id, { ban_duration: status === "Aktif" ? "none" : "876000h" });
        return response({ petugas: data });
      }

      // Lepaskan FK auth_user_id terlebih dahulu karena skema petugas memakai ON DELETE RESTRICT.
      if (target.auth_user_id) {
        const { error: unlinkError } = await admin.from("petugas")
          .update({ auth_user_id: null, diperbarui_pada: new Date().toISOString() })
          .eq("id", id);
        if (unlinkError) return response({ error: "Gagal melepas tautan autentikasi akun: " + unlinkError.message }, 500);

        const { error: deleteAuthError } = await admin.auth.admin.deleteUser(target.auth_user_id);
        if (deleteAuthError) {
          // Pulihkan tautan jika penghapusan Auth gagal agar profil tidak kehilangan aksesnya.
          await admin.from("petugas").update({ auth_user_id: target.auth_user_id }).eq("id", id);
          return response({ error: "Gagal menghapus autentikasi akun: " + deleteAuthError.message }, 500);
        }
      }

      const { error: deleteProfileError } = await admin.from("petugas").delete().eq("id", id);
      if (deleteProfileError) {
        return response({ error: "Akun autentikasi telah dihapus, tetapi profil gagal dihapus: " + deleteProfileError.message }, 500);
      }
      return response({ success: true });
    }

    return response({ error: "Aksi tidak dikenal." }, 400);
  } catch (error) {
    console.error("kelola-akun-petugas:", error);
    return response({ error: "Terjadi kesalahan pada server." }, 500);
  }
});
