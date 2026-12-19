import { createClient } from "npm:@supabase/supabase-js@2";
import { verifyPetugasToken } from "../_shared/petugas-token.ts";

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
function isObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return reply({ error: "Metode tidak diizinkan." }, 405);
  try {
    const body = await req.json();
    if (!isObject(body)) return reply({ error: "Format permintaan tidak valid." }, 400);
    const url = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !serviceKey) return reply({ error: "Konfigurasi server belum lengkap." }, 500);

    const bearer = req.headers.get("Authorization") || "";
    const token = bearer.replace(/^Bearer\s+/i, "").trim();
    const identity = await verifyPetugasToken(token, serviceKey);
    if (!identity) return reply({ error: "Token login tidak valid atau telah kedaluwarsa. Silakan login kembali." }, 401);

    const db = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: caller, error: callerError } = await db.from("petugas")
      .select("id,nama,peran,mode,wilayah,status").eq("id", identity.sub).maybeSingle();
    if (callerError || !caller || String(caller.status || "").toLowerCase() !== "aktif") {
      return reply({ error: "Akun petugas tidak aktif." }, 401);
    }

    const role = String(caller.peran || "").trim().toLowerCase().replace(/\s+/g, " ");
    const adminRoles = new Set(["admin pusat", "admin"]);
    const kppsRoles = new Set(["kpps", "ketua kpps", "petugas rekap / quick count"]);
    const isAdmin = adminRoles.has(role);
    const isCalonPemantau = new Set(["calon kepala desa", "pemantau"]).has(role) ||
      String(caller.mode || "").trim().toLowerCase() === "calon";
    const isKpps = kppsRoles.has(role) || String(caller.mode || "").toLowerCase() === "kpps";
    if (!isAdmin && !isKpps && !isCalonPemantau) return reply({ error: "Akses tidak diizinkan untuk peran akun ini." }, 403);

    let assignedTpsId = "";
    if (isKpps) {
      const m = String(caller.wilayah || "").trim().match(/^TPS\s*0*(\d+)$/i);
      if (!m) return reply({ error: "TPS penugasan pada akun KPPS belum valid." }, 403);
      const number = Number(m[1]);
      const { data: tpsRows, error: tpsError } = await db.from("pilkades_operational_data")
        .select("record_key,data").eq("dataset_key", "daftar_tps").eq("is_deleted", false);
      if (tpsError) return reply({ error: "Gagal memverifikasi TPS." }, 500);
      const tps = (tpsRows || []).find((r: any) => {
        const d = isObject(r.data) ? r.data : {};
        const raw = String(d.nomor ?? d.noTps ?? d.kode ?? "").replace(/^TPS\s*/i, "").trim();
        return /^\d+$/.test(raw) && Number(raw) === number;
      });
      if (!tps) return reply({ error: "TPS penugasan tidak ditemukan." }, 403);
      assignedTpsId = String(tps.data.id || tps.record_key);
    }

    const action = String(body.action || "");
    if (action === "logout") {
      // Revoke the single-device session in the same store used by login-username.
      // Match both petugas_id and token session id so an old token cannot revoke a newer login.
      if (!identity.sid) return reply({ error: "Sesi perangkat tidak valid." }, 401);
      const { error: revokeError } = await db.from("pilkades_petugas_sessions")
        .delete().eq("petugas_id", identity.sub).eq("session_id", identity.sid);
      if (revokeError) {
        console.error("Logout session revoke:", revokeError.message);
        return reply({ error: "Sesi petugas gagal diakhiri di server." }, 500);
      }
      return reply({ logged_out: true });
    }

    if (action === "dpt_list") {
      const limit = Math.min(500, Math.max(1, Number(body.limit || 500)));
      const offset = Math.max(0, Number(body.offset || 0));
      let q = db.from("pilkades_operational_data")
        .select("record_key,data", { count: "exact" })
        .eq("dataset_key", "dpt_aktif").eq("is_deleted", false);
      if (isKpps) q = q.contains("data", { tpsId: assignedTpsId });
      const { data, error, count } = await q.order("record_key", { ascending: true })
        .range(offset, offset + limit - 1);
      if (error) return reply({ error: "Gagal membaca DPT pusat." }, 500);
      const records = (data || []).map((r: any) => {
        const d = isObject(r.data) ? r.data : {};
        return {
          record_key: r.record_key,
          nama: String(d.nama || ""), jk: String(d.jenisKelamin || ""),
          dusun: String(d.dusun || ""), rt: String(d.rt || ""),
          rw: String(d.rw || ""), tpsId: String(d.tpsId || ""),
          status: String(d.status || ""), urutanDpt: d.urutanDpt ?? null,
        };
      });
      return reply({ records, total: count || 0, limit, offset });
    }

    if (action === "attendance_list") {
      let q = db.from("pilkades_kehadiran_pemilih")
        .select("dpt_record_key,tps_id,hadir,updated_by,updated_at");
      if (isKpps) q = q.eq("tps_id", assignedTpsId);
      const { data, error } = await q.order("updated_at", { ascending: false }).limit(20000);
      if (error) return reply({ error: "Gagal membaca kehadiran pusat." }, 500);
      return reply({ records: data || [] });
    }

    if (action === "attendance_set") {
      const key = String(body.dpt_record_key || "").trim();
      const hadir = body.hadir === true;
      if (!key || key.length > 300) return reply({ error: "ID pemilih tidak valid." }, 400);
      const { data: dpt, error: dptError } = await db.from("pilkades_operational_data")
        .select("record_key,data,is_deleted").eq("dataset_key", "dpt_aktif")
        .eq("record_key", key).maybeSingle();
      if (dptError || !dpt || dpt.is_deleted || !isObject(dpt.data)) return reply({ error: "Data pemilih tidak ditemukan pada DPT aktif." }, 404);
      const tpsId = String(dpt.data.tpsId || "");
      if (!tpsId) return reply({ error: "Pemilih belum memiliki penugasan TPS." }, 400);
      if (isKpps && tpsId !== assignedTpsId) return reply({ error: "KPPS hanya dapat mencatat kehadiran pada TPS penugasannya." }, 403);
      if (!hadir) {
        const { error } = await db.from("pilkades_kehadiran_pemilih").delete().eq("dpt_record_key", key);
        if (error) return reply({ error: "Gagal membatalkan kehadiran." }, 500);
        return reply({ saved: true, hadir: false });
      }
      const { error } = await db.from("pilkades_kehadiran_pemilih").upsert({
        dpt_record_key: key, tps_id: tpsId, hadir: true, updated_by: caller.id, updated_at: new Date().toISOString(),
      }, { onConflict: "dpt_record_key" });
      if (error) return reply({ error: "Gagal menyimpan kehadiran pusat." }, 500);
      return reply({ saved: true, hadir: true });
    }

    if (action === "note_get") {
      const key = String(body.dpt_record_key || "").trim();
      if (!key || key.length > 300) return reply({ error: "ID pemilih tidak valid." }, 400);
      const { data: dpt, error: dptError } = await db.from("pilkades_operational_data")
        .select("data,is_deleted").eq("dataset_key", "dpt_aktif").eq("record_key", key).maybeSingle();
      if (dptError || !dpt || dpt.is_deleted || !isObject(dpt.data)) return reply({ error: "Data pemilih tidak ditemukan." }, 404);
      if (isKpps && String(dpt.data.tpsId || "") !== assignedTpsId) return reply({ error: "Akses catatan di luar TPS penugasan ditolak." }, 403);
      const { data, error } = await db.from("pilkades_catatan_pemilih")
        .select("id,dpt_record_key,catatan,status,dibuat_pada,diperbarui_pada")
        .eq("dpt_record_key", key).order("dibuat_pada", { ascending: false }).limit(20);
      if (error) return reply({ error: "Gagal membaca catatan pemilih." }, 500);
      return reply({ records: data || [] });
    }

    if (action === "note_save") {
      const key = String(body.dpt_record_key || "").trim();
      const note = String(body.catatan || "").trim();
      if (!key || key.length > 300 || note.length < 3 || note.length > 1000) {
        return reply({ error: "Catatan wajib berisi 3–1000 karakter." }, 400);
      }
      const { data: dpt, error: dptError } = await db.from("pilkades_operational_data")
        .select("data,is_deleted").eq("dataset_key", "dpt_aktif").eq("record_key", key).maybeSingle();
      if (dptError || !dpt || dpt.is_deleted || !isObject(dpt.data)) return reply({ error: "Data pemilih tidak ditemukan." }, 404);
      if (isKpps && String(dpt.data.tpsId || "") !== assignedTpsId) return reply({ error: "Akses catatan di luar TPS penugasan ditolak." }, 403);
      const { data, error } = await db.from("pilkades_catatan_pemilih").insert({
        dpt_record_key: key, catatan: note, status: "Menunggu Tinjauan",
      }).select("id,dpt_record_key,catatan,status,dibuat_pada").single();
      if (error) return reply({ error: "Gagal menyimpan catatan ke pusat." }, 500);
      return reply({ saved: true, record: data });
    }

    return reply({ error: "Aksi tidak dikenal." }, 400);
  } catch (error) {
    console.error("pilkades-public-operations:", error);
    return reply({ error: "Terjadi kesalahan layanan operasional." }, 500);
  }
});