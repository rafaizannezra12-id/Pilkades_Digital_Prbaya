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
function maskNik(value: unknown) {
  const nik = String(value || "").replace(/\D/g, "");
  if (nik.length < 8) return "";
  return nik.slice(0, 4) + "********" + nik.slice(-4);
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "GET") return reply({ error: "Metode tidak diizinkan." }, 405);
  try {
    const url = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !serviceKey) return reply({ error: "Konfigurasi server belum lengkap." }, 500);
    const db = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

    const params = new URL(req.url).searchParams;
    const action = params.get("action") || "";

    // Konfigurasi visibilitas menu portal. Hanya mengembalikan flag menu yang diizinkan,
    // tanpa membuka konfigurasi halaman tambahan atau data operasional lainnya.
    if (action === "publication_menu") {
      const { data: configRow, error } = await db.from("pilkades_operational_data")
        .select("data")
        .eq("dataset_key", "app_config")
        .eq("record_key", "website_publication")
        .eq("is_deleted", false)
        .maybeSingle();
      if (error) {
        console.error("Public publication menu:", error.message);
        return reply({ error: "Pengaturan menu publik gagal dibaca." }, 500);
      }
      const config = isObject(configRow?.data) ? configRow.data : {};
      const builtins = isObject(config.builtins) ? config.builtins : {};
      return reply({ ok: true, menus: {
        "profil-calon": builtins["profil-calon"] === true,
        "cek-dps-dpt": builtins["cek-dps-dpt"] === true,
        "rekap-dps": builtins["rekap-dps"] === true,
        "rekap-hadir": builtins["rekap-hadir"] === true,
        "quick-count": builtins["quick-count"] === true
      } });
    }

    // Pencarian DPT publik: wajib memasukkan nama minimal 3 karakter atau
    // minimal 8 digit awal NIK. NIK lengkap tidak pernah dikirim kembali.
    if (action === "search_dpt") {
      const q = (params.get("q") || "").trim();
      const digits = q.replace(/\D/g, "");
      if (q.length < 3) return reply({ error: "Masukkan minimal 3 karakter nama atau 8 digit NIK untuk mencari." }, 400);
      if (digits.length > 0 && digits.length < 8 && digits.length === q.replace(/\s/g, "").length) {
        return reply({ error: "Pencarian menggunakan NIK harus minimal 8 digit." }, 400);
      }
      let query = db.from("pilkades_operational_data")
        .select("record_key,data,updated_at", { count: "exact" })
        .eq("dataset_key", "dpt_aktif").eq("is_deleted", false);
      if (digits.length >= 8 && digits.length === q.replace(/\s/g, "").length) {
        query = query.ilike("data->>nik", digits + "%");
      } else {
        query = query.ilike("data->>nama", "%" + q.replace(/[,%()]/g, " ") + "%");
      }
      const { data, error, count } = await query.order("record_key", { ascending: true }).limit(15);
      if (error) {
        console.error("DPT search:", error.message);
        return reply({ error: "Pencarian DPT gagal diproses." }, 500);
      }
      const { data: tpsRows, error: tpsError } = await db.from("pilkades_operational_data")
        .select("record_key,data").eq("dataset_key", "daftar_tps").eq("is_deleted", false).limit(100);
      if (tpsError) return reply({ error: "Gagal membaca referensi TPS." }, 500);
      const tpsById = new Map<string, string>();
      for (const row of tpsRows || []) {
        const d = isObject(row.data) ? row.data : {};
        const id = String(d.id || row.record_key || "");
        const number = String(d.nomor || d.no || "").replace(/^TPS\s*/i, "");
        const name = String(d.nomor || d.no || (number ? "TPS " + number : d.nama || d.label || ""));
        if (id) tpsById.set(id, name);
      }
      const records = (data || []).map((row) => {
        const d = isObject(row.data) ? row.data : {};
        const tpsId = String(d.tpsId || "");
        return {
          record_key: row.record_key,
          nama: String(d.nama || ""),
          nik_mask: maskNik(d.nik),
          jk: String(d.jenisKelamin || ""),
          dusun: String(d.dusun || ""),
          rt: String(d.rt || ""),
          rw: String(d.rw || ""),
          tps: tpsById.get(tpsId) || tpsId,
          status: String(d.status || ""),
        };
      });
      return reply({ ok: true, records, total_match: count || 0, limit: 15 });
    }

    // Public read-only attendance roster. It returns names, dusun and TPS only;
    // full NIK and all write operations remain inaccessible to anonymous visitors.
    if (action === "attendance_public_list") {
      const limit = Math.min(500, Math.max(1, Number(params.get("limit") || 500)));
      const offset = Math.max(0, Number(params.get("offset") || 0));
      const { data: rows, error, count } = await db.from("pilkades_operational_data")
        .select("record_key,data", { count: "exact" })
        .eq("dataset_key", "dpt_aktif").eq("is_deleted", false)
        .order("record_key", { ascending: true }).range(offset, offset + limit - 1);
      if (error) {
        console.error("Public attendance roster:", error.message);
        return reply({ error: "Gagal membaca daftar pemilih." }, 500);
      }
      const keys = (rows || []).map((row) => String(row.record_key));
      const tpsIds = [...new Set((rows || []).map((row) => {
        const d = isObject(row.data) ? row.data : {};
        return String(d.tpsId || "");
      }).filter(Boolean))];
      const [{ data: attendance, error: attendanceError }, { data: tpsRows, error: tpsError }] = await Promise.all([
        keys.length ? db.from("pilkades_kehadiran_pemilih").select("dpt_record_key,hadir").in("dpt_record_key", keys) : Promise.resolve({ data: [], error: null }),
        db.from("pilkades_operational_data").select("record_key,data")
          .eq("dataset_key", "daftar_tps").eq("is_deleted", false).limit(100),
      ]);
      if (attendanceError || tpsError) {
        console.error("Public attendance references:", attendanceError?.message || tpsError?.message);
        return reply({ error: "Gagal membaca status kehadiran atau referensi TPS." }, 500);
      }
      const hadirByKey = new Map<string, boolean>();
      for (const item of attendance || []) hadirByKey.set(String(item.dpt_record_key), item.hadir === true);
      const tpsById = new Map<string, string>();
      for (const row of tpsRows || []) {
        const d = isObject(row.data) ? row.data : {};
        const id = String(d.id || row.record_key || "");
        const label = String(d.nomor || d.no || d.nama || d.label || id);
        if (id) tpsById.set(id, label);
      }
      const records = (rows || []).map((row) => {
        const d = isObject(row.data) ? row.data : {};
        const key = String(row.record_key);
        const tpsId = String(d.tpsId || "");
        return {
          record_key: key,
          nama: String(d.nama || ""),
          dusun: String(d.dusun || ""),
          tps: tpsById.get(tpsId) || tpsId || "TPS belum ditetapkan",
          hadir: hadirByKey.get(key) === true,
        };
      });
      return reply({ ok: true, records, total: count || 0, limit, offset });
    }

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
      if (dataset === "dps") {
        const { data: recap, error: recapError } = await db.rpc("pilkades_public_dps_recap");
        if (recapError) {
          console.error("DPS recap:", recapError.message);
          return reply({ error: "Gagal menyusun rekap DPS." }, 500);
        }
        output[dataset] = recap || { total_record: count || 0 };
      } else if (COUNT_ONLY.has(dataset)) {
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
              data: { tps_id: value.tpsId, calon_nomor: nomor, suara: countValue },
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