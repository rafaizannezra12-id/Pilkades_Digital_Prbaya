import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
};
const PUBLIC_FIELDS: Record<string, string[]> = {
  data_calon: ["id", "no", "nomor", "nomor_urut", "nama", "foto", "visi", "misi", "program", "status"],
  daftar_tps: ["id", "nomor", "no", "nama", "dusun", "alamat", "status", "jumlah_pemilih", "total_pemilih"],
  quick_count: ["tps_id", "tps", "nomor_tps", "calon_id", "calon_nama", "calon_nomor", "suara", "jumlah_suara", "suara_sah", "suara_tidak_sah", "total_suara", "updated_at"],
};
const COUNT_ONLY = new Set(["dps", "hasil_pendataan", "dpt_aktif"]);

function reply(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}
function isObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
function sanitize(dataset: string, value: unknown) {
  if (!isObject(value)) return {};
  const allowed = new Set(PUBLIC_FIELDS[dataset] || []);
  const result: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    if (allowed.has(key) && (item === null || ["string", "number", "boolean"].includes(typeof item))) {
      result[key] = item;
    }
  }
  return result;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "GET") return reply({ error: "Metode tidak diizinkan." }, 405);
  try {
    const url = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !serviceKey) return reply({ error: "Konfigurasi server belum lengkap." }, 500);
    const db = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const datasets = ["data_calon", "daftar_tps", "quick_count", "dps", "hasil_pendataan", "dpt_aktif"];
    const output: Record<string, unknown> = {};
    for (const dataset of datasets) {
      const { data, error, count } = await db.from("pilkades_operational_data")
        .select("record_key,data,version,updated_at", { count: "exact" })
        .eq("dataset_key", dataset).eq("is_deleted", false)
        .order("record_key", { ascending: true }).range(0, 4999);
      if (error) {
        console.error("Public read:", dataset, error.message);
        return reply({ error: "Gagal membaca data publik." }, 500);
      }
      if (COUNT_ONLY.has(dataset)) {
        output[dataset] = { total_record: count || 0 };
      } else if (dataset === "quick_count") {
        const flattened: Record<string, unknown>[] = [];
        for (const row of data || []) {
          const value = isObject(row.data) ? row.data : {};
          const hasil = isObject(value.hasil) ? value.hasil : {};
          for (const [nomor, suara] of Object.entries(hasil)) {
            const countValue = Number(suara);
            if (!Number.isFinite(countValue) || countValue < 0) continue;
            flattened.push({
              record_key: String(row.record_key) + ":" + nomor,
              data: {
                tps_id: value.tpsId,
                calon_nomor: nomor,
                suara: countValue,
              },
              updated_at: row.updated_at,
            });
          }
        }
        output[dataset] = flattened;
      } else if (dataset === "data_calon") {
        const candidates: Record<string, unknown>[] = [];
        for (const row of data || []) {
          const value = isObject(row.data) ? row.data : {};
          const safe = sanitize(dataset, value);
          const media = isObject(value.media) ? value.media : {};
          const foto = isObject(media.foto) ? media.foto : {};
          const path = String(foto.path || "");
          if (path) {
            const { data: signed } = await db.storage.from("pilkades-media").createSignedUrl(path, 3600);
            if (signed?.signedUrl) safe.foto = signed.signedUrl;
          }
          candidates.push({ record_key: row.record_key, data: safe, updated_at: row.updated_at });
        }
        output[dataset] = candidates;
      } else {
        output[dataset] = (data || []).map((row) => ({
          record_key: row.record_key,
          data: sanitize(dataset, row.data),
          updated_at: row.updated_at,
        }));
      }
    }
    return reply({ ok: true, data: output, generated_at: new Date().toISOString() });
  } catch (error) {
    console.error("pilkades-public-data:", error);
    return reply({ error: "Terjadi kesalahan layanan data publik." }, 500);
  }
});
