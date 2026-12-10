import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const DATASETS = new Set([
  "dps", "hasil_pendataan", "dpt_aktif", "dpt_arsip", "dpt_riwayat",
  "dpt_jurnal", "daftar_tps", "penugasan_petugas", "data_calon", "quick_count",
]);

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
function isObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return reply({ error: "Metode tidak diizinkan." }, 405);

  try {
    const url = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !serviceKey) return reply({ error: "Konfigurasi server belum lengkap." }, 500);

    const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim();
    if (!token || token.length < 32) return reply({ error: "Sesi petugas diperlukan." }, 401);

    const db = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: session, error: sessionError } = await db.from("petugas_sesi")
      .select("petugas_id")
      .eq("token_hash", await sha256(token))
      .gt("berlaku_sampai", new Date().toISOString())
      .maybeSingle();
    if (sessionError || !session) return reply({ error: "Sesi tidak valid atau telah berakhir." }, 401);

    const { data: caller, error: callerError } = await db.from("petugas")
      .select("id, nama, peran, status")
      .eq("id", session.petugas_id)
      .maybeSingle();
    if (callerError || !caller || String(caller.status || "").toLowerCase() !== "aktif") {
      return reply({ error: "Akun petugas tidak aktif." }, 401);
    }

    // Tahap awal sengaja dibatasi untuk Panitia/Admin. Akses Pantarlih/KPPS
    // baru dibuka setelah pemetaan izin dusun/TPS diterapkan dan diuji.
    const role = String(caller.peran || "").toLowerCase();
    if (!(role.includes("admin") || role.includes("panitia"))) {
      return reply({ error: "Sinkronisasi pusat tahap awal hanya tersedia untuk Panitia/Admin." }, 403);
    }

    const body = await req.json();
    const action = String(body?.action || "");
    const dataset = String(body?.dataset || "");
    if (!DATASETS.has(dataset)) return reply({ error: "Dataset tidak dikenal." }, 400);

    if (action === "list") {
      const limit = Math.min(500, Math.max(1, Number(body?.limit) || 200));
      const offset = Math.max(0, Number(body?.offset) || 0);
      const { data, error, count } = await db.from("pilkades_operational_data")
        .select("record_key, data, updated_by, updated_at", { count: "exact" })
        .eq("dataset_key", dataset)
        .order("record_key", { ascending: true })
        .range(offset, offset + limit - 1);
      if (error) return reply({ error: "Gagal membaca dataset." }, 500);
      return reply({ records: data || [], total: count || 0, limit, offset });
    }

    if (action === "get") {
      const key = String(body?.record_key || "");
      if (!key || key.length > 300) return reply({ error: "record_key tidak valid." }, 400);
      const { data, error } = await db.from("pilkades_operational_data")
        .select("record_key, data, updated_by, updated_at")
        .eq("dataset_key", dataset).eq("record_key", key).maybeSingle();
      if (error) return reply({ error: "Gagal membaca data." }, 500);
      return reply({ record: data || null });
    }

    if (action === "upsert") {
      const input = Array.isArray(body?.records) ? body.records : [];
      if (!input.length || input.length > 200) return reply({ error: "Simpan 1–200 record per permintaan." }, 400);
      const rows = [];
      for (const item of input) {
        const key = String(item?.record_key || "");
        if (!key || key.length > 300 || !isObject(item?.data)) {
          return reply({ error: "Setiap record harus memiliki record_key dan data berbentuk object." }, 400);
        }
        rows.push({
          dataset_key: dataset,
          record_key: key,
          data: item.data,
          updated_by: caller.id,
          updated_at: new Date().toISOString(),
        });
      }
      const { data, error } = await db.from("pilkades_operational_data")
        .upsert(rows, { onConflict: "dataset_key,record_key" })
        .select("record_key, updated_by, updated_at");
      if (error) {
        console.error("Sync upsert:", error.message);
        return reply({ error: "Gagal menyimpan data pusat." }, 500);
      }
      return reply({ saved: data || [], count: data?.length || 0 });
    }

    if (action === "delete") {
      const keys = Array.isArray(body?.record_keys) ? body.record_keys.map((v: unknown) => String(v)) : [];
      if (!keys.length || keys.length > 200 || keys.some((v: string) => !v || v.length > 300)) {
        return reply({ error: "record_keys harus berisi 1–200 kunci yang valid." }, 400);
      }
      const { error, count } = await db.from("pilkades_operational_data")
        .delete({ count: "exact" })
        .eq("dataset_key", dataset).in("record_key", keys);
      if (error) return reply({ error: "Gagal menghapus data pusat." }, 500);
      return reply({ deleted: count || 0 });
    }

    return reply({ error: "Aksi tidak dikenal." }, 400);
  } catch (error) {
    console.error("pilkades-data-sync:", error);
    return reply({ error: "Terjadi kesalahan pada layanan sinkronisasi." }, 500);
  }
});
