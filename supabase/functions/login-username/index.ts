import { createClient } from "npm:@supabase/supabase-js@2";
import { createPetugasToken, verifyPetugasToken } from "../_shared/petugas-token.ts";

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

      // Temporary, non-secret boundary diagnostic for the affected account only.
      // The decrypted value stays in memory and is never returned or written to logs.
      if (username === "koord01") {
        const { data: storedPassword, error: storedPasswordError } = await db.rpc("ambil_password_petugas_terenkripsi", {
          p_petugas_id: petugas.id,
        });
        console.log("LOGIN_DIAG input_boundary", {
          petugasId: petugas.id,
          inputLength: password.length,
          inputUtf8Bytes: new TextEncoder().encode(password).length,
          storedPasswordAvailable: typeof storedPassword === "string",
          storedPasswordLength: typeof storedPassword === "string" ? storedPassword.length : null,
          exactMatch: typeof storedPassword === "string" ? password === storedPassword : null,
          lookupError: storedPasswordError?.message ?? null,
        });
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

      const token = await createPetugasToken(petugas.id, serviceKey);
      return reply({ token, petugas });
    }

    const bearer = req.headers.get("Authorization") || "";
    const token = bearer.replace(/^Bearer\s+/i, "").trim();
    const identity = await verifyPetugasToken(token, serviceKey);
    if (!identity) return reply({ error: "Token login tidak valid atau telah kedaluwarsa. Silakan login kembali." }, 401);

    const { data: caller, error: callerError } = await db.from("petugas")
      .select("id, nama, username, peran, mode, wilayah, kontak, status")
      .eq("id", identity.sub).maybeSingle();
    if (callerError || !caller || String(caller.status || "").toLowerCase() !== "aktif") {
      return reply({ error: "Sesi tidak valid atau akun tidak aktif." }, 401);
    }
    if (action === "logout") return reply({ success: true });
    if (action === "me") {
      const { data: assignment } = await db.from("pilkades_petugas_penugasan_calon")
        .select("calon_id,tps_id,jenis_penugasan,status")
        .eq("petugas_id", caller.id).eq("status", "Aktif").maybeSingle();
      return reply({ petugas: { ...caller, calon_id: assignment?.calon_id || null, tps_id: assignment?.tps_id || null } });
    }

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

    if (action === "team_options") {
      const { data: calonRows, error: calonError } = await db.from("pilkades_operational_data")
        .select("record_key,data").eq("dataset_key", "data_calon").eq("is_deleted", false);
      const { data: tpsRows, error: tpsError } = await db.from("pilkades_operational_data")
        .select("record_key,data").eq("dataset_key", "daftar_tps").eq("is_deleted", false);
      if (calonError || tpsError) return reply({ error: "Gagal memuat pilihan calon dan TPS." }, 500);
      const codeById: Record<string,string> = {
        "53c65692-4b7c-41f0-b1c9-9610110adf73":"01",
        "665ba219-39ae-4f97-b5b7-88f0ca2aa2d4":"02",
        "5be541cf-d088-4253-b624-ab47c5be017b":"03",
        "ce94311f-fccd-4aef-867b-a4aebc592ea5":"04",
        "6322e8c2-929e-4ffc-977d-2424825ef6ff":"05"
      };
      const calon = (calonRows || []).map((row: any) => ({
        id: row.record_key, kode: codeById[String(row.record_key)] || "",
        nama: String(row.data?.nama || "")
      })).filter((row: any) => row.kode).sort((a: any,b: any) => a.kode.localeCompare(b.kode));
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
          .in("petugas_id", ids).eq("status", "Aktif");
        if (assignmentError) return reply({ error: "Gagal membaca penugasan akun." }, 500);
        (assignments || []).forEach((row: any) => { assignmentsById[row.petugas_id] = row; });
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
      const allowedRoles = new Set(["admin pusat", "admin", "petugas kpps", "calon kepala desa", "pemantau", "tim pemenangan", "koordinator team pemenangan"]);
      if (!allowedRoles.has(normalizedRole)) return reply({ error: "Peran akun tidak termasuk pilihan yang diizinkan." }, 400);
      const isTeam = normalizedRole === "tim pemenangan";
      const mode = String(a.mode || (/koordinator team pemenangan/i.test(peran) ? "pemantau-pemenangan" : (/petugas kpps/i.test(peran) ? "kpps" : (isTeam ? "team-pemenangan" : (/calon|pemantau/i.test(peran) ? "calon" : "office")))));
      const wilayah = String(a.wilayah || "").trim();
      const kontak = String(a.kontak || "").trim();
      const status = a.status === "Nonaktif" ? "Nonaktif" : "Aktif";
      if (!nama || !peran) return reply({ error: "Nama dan peran wajib diisi." }, 400);
      if (!isTeam && (!requestedUsername || !/^[a-z0-9._-]{3,40}$/.test(requestedUsername))) {
        return reply({ error: "Username harus 3-40 karakter." }, 400);
      }

      if (isTeam) {
        if (!id) {
          const calonId = String(a.calon_id || "").trim();
          const tpsId = String(a.tps_id || "").trim();
          if (!calonId || !tpsId || !password) return reply({ error: "Calon, TPS, dan password wajib dipilih untuk akun Team Pemenangan baru." }, 400);
          if (password.length < 6) return reply({ error: "Password minimal 6 karakter." }, 400);
          const { data: calonRow, error: calonError } = await db.from("pilkades_operational_data")
            .select("record_key").eq("dataset_key", "data_calon").eq("record_key", calonId).eq("is_deleted", false).maybeSingle();
          const { data: tpsRow, error: tpsError } = await db.from("pilkades_operational_data")
            .select("record_key,data").eq("dataset_key", "daftar_tps").eq("record_key", tpsId).eq("is_deleted", false).maybeSingle();
          if (calonError || tpsError || !calonRow || !tpsRow) return reply({ error: "Calon atau TPS yang dipilih tidak ditemukan pada data pusat." }, 400);
          const tpsLabel = String(tpsRow.data?.nomor || tpsRow.data?.label || "");
          if (!/^TPS\s*0*\d+$/i.test(tpsLabel)) return reply({ error: "Nomor TPS pada master tidak valid." }, 400);
          const { data: allocated, error: allocateError } = await db.rpc("pilkades_allocate_team_username", { p_calon_id: calonId });
          if (allocateError || typeof allocated !== "string" || !/^team0[1-5]-[1-9][0-9]*$/.test(allocated)) {
            console.error("Allocate Team username:", allocateError?.message || "invalid result");
            return reply({ error: "Username Team Pemenangan gagal dibuat otomatis." }, 500);
          }
          const newId = "PTG-" + crypto.randomUUID().slice(0, 8).toUpperCase();
          const record = { id: newId, nama, username: allocated, peran: "Tim Pemenangan", mode: "team-pemenangan", wilayah: tpsLabel, kontak, status, diperbarui_pada: new Date().toISOString() };
          const { data: saved, error: insertError } = await db.from("petugas").insert(record)
            .select("id,nama,username,peran,mode,wilayah,kontak,status").single();
          if (insertError || !saved) return reply({ error: "Gagal membuat akun Team Pemenangan." }, 500);
          const { data: passwordSet, error: passwordError } = await db.rpc("atur_password_petugas", { p_petugas_id: saved.id, p_password: password });
          if (passwordError || passwordSet !== true) {
            await db.from("petugas").delete().eq("id", saved.id);
            return reply({ error: "Password akun gagal disimpan; akun dibatalkan." }, 500);
          }
          const { error: assignmentInsertError } = await db.from("pilkades_petugas_penugasan_calon").insert({
            petugas_id: saved.id, calon_id: calonId, tps_id: tpsId,
            jenis_penugasan: "team_pemenangan", status,
            dibuat_oleh: caller.id
          });
          if (assignmentInsertError) {
            await db.from("petugas_kredensial").delete().eq("petugas_id", saved.id);
            await db.from("petugas").delete().eq("id", saved.id);
            console.error("Create Team assignment:", assignmentInsertError.message);
            return reply({ error: "Akun dibuat tetapi penugasan gagal; akun dibatalkan. Nomor username tetap tidak digunakan ulang." }, 500);
          }
          return reply({ petugas: { ...saved, calon_id: calonId, tps_id: tpsId, jenis_penugasan: "team_pemenangan" } });
        }

        const { data: existing, error: existingError } = await db.from("petugas")
          .select("id,username,peran,mode").eq("id", id).maybeSingle();
        if (existingError || !existing) return reply({ error: "Akun Team Pemenangan tidak ditemukan." }, 404);
        const { data: activeAssignment, error: activeAssignmentError } = await db.from("pilkades_petugas_penugasan_calon")
          .select("id,calon_id,tps_id").eq("petugas_id", id).eq("status", "Aktif").maybeSingle();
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
        const { data: calonRow } = await db.from("pilkades_operational_data")
          .select("record_key").eq("dataset_key", "data_calon").eq("record_key", calonId).eq("is_deleted", false).maybeSingle();
        const { data: tpsRow } = await db.from("pilkades_operational_data")
          .select("record_key,data").eq("dataset_key", "daftar_tps").eq("record_key", tpsId).eq("is_deleted", false).maybeSingle();
        if (!calonRow || !tpsRow) return reply({ error: "Calon atau TPS yang dipilih tidak ditemukan." }, 400);
        const tpsLabel = String(tpsRow.data?.nomor || tpsRow.data?.label || "");
        if (!/^TPS\s*0*\d+$/i.test(tpsLabel)) return reply({ error: "Nomor TPS pada master tidak valid." }, 400);
        const { data: saved, error: updateError } = await db.from("petugas").update({
          nama, peran: "Tim Pemenangan", mode: "team-pemenangan", wilayah: tpsLabel, kontak, status,
          diperbarui_pada: new Date().toISOString()
        }).eq("id", id).select("id,nama,username,peran,mode,wilayah,kontak,status").maybeSingle();
        if (updateError || !saved) return reply({ error: "Gagal memperbarui akun Team Pemenangan." }, 500);
        if (activeAssignment.calon_id !== calonId || activeAssignment.tps_id !== tpsId) {
          await db.from("pilkades_petugas_penugasan_calon").update({ status: "Nonaktif", berakhir_pada: new Date().toISOString() }).eq("id", activeAssignment.id);
          const { error: newAssignmentError } = await db.from("pilkades_petugas_penugasan_calon").insert({
            petugas_id: id, calon_id: calonId, tps_id: tpsId,
            jenis_penugasan: "team_pemenangan", status,
            dibuat_oleh: caller.id
          });
          if (newAssignmentError) return reply({ error: "Profil diperbarui tetapi penugasan baru gagal disimpan." }, 500);
        }
        if (password) {
          const { data: ok, error: passError } = await db.rpc("atur_password_petugas", { p_petugas_id: id, p_password: password });
          if (passError || ok !== true) return reply({ error: "Profil tersimpan, tetapi password gagal diperbarui." }, 500);
        }
        return reply({ petugas: { ...saved, calon_id: calonId, tps_id: tpsId, jenis_penugasan: "team_pemenangan" } });
      }

      const username = requestedUsername;
      if (!username || !/^[a-z0-9._-]{3,40}$/.test(username)) return reply({ error: "Username harus 3-40 karakter." }, 400);
      const { data: duplicate, error: duplicateError } = await db.from("petugas")
        .select("id").ilike("username", username).maybeSingle();
      if (duplicateError) return reply({ error: "Gagal memeriksa username." }, 500);
      if (duplicate && duplicate.id !== id) return reply({ error: "Username sudah digunakan." }, 409);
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
