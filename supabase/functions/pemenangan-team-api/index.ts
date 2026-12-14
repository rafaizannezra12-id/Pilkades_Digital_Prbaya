import { createClient } from "npm:@supabase/supabase-js@2";
import { verifyPetugasToken } from "../_shared/petugas-token.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const CANDIDATE_CODES = new Map<string, string>([
  ["53c65692-4b7c-41f0-b1c9-9610110adf73", "01"],
  ["665ba219-39ae-4f97-b5b7-88f0ca2aa2d4", "02"],
  ["5be541cf-d088-4253-b624-ab47c5be017b", "03"],
  ["ce94311f-fccd-4aef-867b-a4aebc592ea5", "04"],
  ["6322e8c2-929e-4ffc-977d-2424825ef6ff", "05"],
]);
function reply(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}
function object(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
function maskNik(value: unknown): string {
  const raw = String(value ?? "");
  if (raw.includes("*")) return raw;
  const digits = raw.replace(/\D/g, "");
  if (digits.length < 8) return "";
  return digits.slice(0, 4) + "*".repeat(Math.max(1, digits.length - 8)) + digits.slice(-4);
}
function tpsNumber(label: string): number {
  const match = label.match(/TPS\s*0*(\d+)/i);
  return match ? Number(match[1]) : 0;
}
Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return reply({ error: "Metode tidak diizinkan." }, 405);
  try {
    const raw = await req.text();
    if (new TextEncoder().encode(raw).byteLength > 1024 * 1024) return reply({ error: "Ukuran permintaan melebihi 1 MB." }, 413);
    let body: Record<string, unknown>;
    try { body = object(JSON.parse(raw)); } catch { return reply({ error: "JSON permintaan tidak valid." }, 400); }

    const url = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !serviceKey) return reply({ error: "Konfigurasi server belum lengkap." }, 500);
    const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "").trim();
    const identity = await verifyPetugasToken(token, serviceKey);
    if (!identity) return reply({ error: "Sesi tidak valid. Silakan login kembali." }, 401);

    const db = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: caller, error: callerError } = await db.from("petugas")
      .select("id,nama,username,peran,mode,wilayah,status")
      .eq("id", identity.sub).maybeSingle();
    if (callerError || !caller || String(caller.status).toLowerCase() !== "aktif") return reply({ error: "Akun tidak aktif atau tidak ditemukan." }, 401);

    const role = String(caller.peran || "").trim().toLowerCase().replace(/\s+/g, " ");
    const isTeam = role === "tim pemenangan" || String(caller.mode || "").toLowerCase() === "team-pemenangan";
    const isCoordinator = role === "koordinator team pemenangan" || String(caller.mode || "").toLowerCase() === "pemantau-pemenangan";
    if (!isTeam && !isCoordinator) return reply({ error: "Aplikasi ini hanya untuk akun Team Pemenangan." }, 403);

    const { data: assignments, error: assignmentError } = await db.from("pilkades_petugas_penugasan_calon")
      .select("id,calon_id,tps_id,jenis_penugasan,status")
      .eq("petugas_id", caller.id).eq("status", "Aktif");
    if (assignmentError) return reply({ error: "Gagal memeriksa penugasan akun." }, 500);
    if (!Array.isArray(assignments) || assignments.length !== 1) return reply({ error: "Akun belum memiliki satu penugasan aktif yang valid." }, 403);
    const assignment = assignments[0];
    if (isTeam && (assignment.jenis_penugasan !== "team_pemenangan" || !assignment.tps_id)) return reply({ error: "Penugasan Team Pemenangan harus mencakup satu calon dan satu TPS." }, 403);
    if (isCoordinator && (assignment.jenis_penugasan !== "koordinator_team_pemenangan" || assignment.tps_id !== null)) return reply({ error: "Penugasan Koordinator tidak valid." }, 403);

    const { data: candidateRow, error: candidateError } = await db.from("pilkades_operational_data")
      .select("data").eq("dataset_key", "data_calon").eq("record_key", assignment.calon_id).eq("is_deleted", false).maybeSingle();
    if (candidateError || !candidateRow) return reply({ error: "Data calon pada penugasan tidak ditemukan." }, 403);
    const candidate = object(candidateRow.data);
    const candidateCode = CANDIDATE_CODES.get(String(assignment.calon_id));
    if (!candidateCode) return reply({ error: "Calon belum memiliki kode penomoran yang valid." }, 403);

    let tpsLabel = "Seluruh TPS";
    if (assignment.tps_id) {
      const { data: tpsRow, error: tpsError } = await db.from("pilkades_operational_data")
        .select("data").eq("dataset_key", "daftar_tps").eq("record_key", assignment.tps_id).eq("is_deleted", false).maybeSingle();
      if (tpsError || !tpsRow) return reply({ error: "TPS penugasan tidak ditemukan pada master TPS." }, 403);
      const tpsData = object(tpsRow.data);
      tpsLabel = String(tpsData.nomor || tpsData.label || tpsData.nama || "");
      if (!/^TPS\s*0*\d+$/i.test(tpsLabel)) return reply({ error: "Label TPS penugasan tidak valid." }, 403);
    }

    const action = String(body.action || "");
    if (action === "session") {
      return reply({ account: {
        id: caller.id, nama: caller.nama, username: caller.username, peran: caller.peran,
        mode: caller.mode, wilayah: tpsLabel, calon_id: assignment.calon_id,
        calon_kode: candidateCode, calon_nama: String(candidate.nama || ""),
        tps_id: assignment.tps_id,
      }});
    }

    if (action === "list") {
      const dataset = String(body.dataset || "");
      const limit = Math.max(1, Math.min(500, Number(body.limit) || 100));
      const offset = Math.max(0, Number(body.offset) || 0);
      if (!Number.isSafeInteger(offset) || offset > 100000) return reply({ error: "Offset halaman tidak valid." }, 400);

      if (dataset === "dpt_aktif") {
        if (!isTeam || !assignment.tps_id) return reply({ error: "DPT hanya tersedia bagi akun Team yang memiliki penugasan TPS." }, 403);
        const query = db.from("pilkades_operational_data")
          .select("record_key,data", { count: "exact" })
          .eq("dataset_key", "dpt_aktif").eq("is_deleted", false)
          .contains("data", { tpsId: assignment.tps_id })
          .order("record_key", { ascending: true }).range(offset, offset + limit - 1);
        const { data, error, count } = await query;
        if (error) return reply({ error: "Gagal membaca DPT TPS penugasan." }, 500);
        const records = (data || []).map((row: any) => {
          const d = object(row.data);
          return {
            record_key: row.record_key,
            version: 0,
            data: {
              nama: String(d.nama || ""),
              nik: maskNik(d.nik),
              dusun: String(d.dusun || d.namaDusun || ""),
              alamat: String(d.alamat || d.alamatLengkap || ""),
              jenisKelamin: String(d.jenisKelamin || d.jenis_kelamin || ""),
              tpsId: assignment.tps_id,
              tpsNumber: tpsNumber(tpsLabel),
              tpsLabel,
            },
          };
        });
        return reply({ total: count || 0, records, limit, offset });
      }

      if (dataset === "team_pemenangan_data") {
        let query = db.from("pilkades_team_pemenangan_records")
          .select("voter_record_key,data,versi,tps_id", { count: "exact" })
          .eq("calon_id", assignment.calon_id).eq("is_deleted", false)
          .order("voter_record_key", { ascending: true });
        if (isTeam) query = query.eq("tps_id", assignment.tps_id);
        const { data, error, count } = await query.range(offset, offset + limit - 1);
        if (error) return reply({ error: "Gagal membaca hasil pendataan Team." }, 500);
        return reply({
          total: count || 0,
          records: (data || []).map((row: any) => ({
            record_key: row.voter_record_key, data: row.data, version: row.versi,
          })),
          limit, offset,
        });
      }
      return reply({ error: "Dataset tidak diizinkan." }, 400);
    }

    if (action === "upsert") {
      if (!isTeam || assignment.jenis_penugasan !== "team_pemenangan") return reply({ error: "Akun ini hanya memiliki akses baca." }, 403);
      const records = body.records;
      if (!Array.isArray(records) || records.length !== 1) return reply({ error: "Satu record per permintaan." }, 400);
      const item = object(records[0]);
      const key = String(item.record_key || "").trim();
      const expected = Number(item.expected_version);
      const data = object(item.data);
      const choice = String(data.calon || "");
      if (!key || !Number.isSafeInteger(expected) || expected < 0 || !["01","02","03","04","05"].includes(choice) || data.simulasi !== true) {
        return reply({ error: "Format pilihan simulasi tidak valid." }, 400);
      }
      const { data: saved, error } = await db.rpc("pilkades_team_pemenangan_save_record", {
        p_petugas_id: caller.id,
        p_calon_id: assignment.calon_id,
        p_tps_id: assignment.tps_id,
        p_voter_record_key: key,
        p_data: { calon: choice, simulasi: true },
        p_expected_version: expected,
      });
      if (error) {
        if (/active_candidate_tps_assignment_required|voter_outside_assigned_tps|record_outside_active_assignment/i.test(error.message)) {
          return reply({ error: "Pemilih atau data berada di luar penugasan akun." }, 403);
        }
        console.error("team upsert", error.message);
        return reply({ error: "Gagal menyimpan hasil pendataan." }, 500);
      }
      if (saved?.conflict === true) {
        return reply({
          saved: [],
          conflicts: [{ record_key: key, expected_version: expected, current_version: Number(saved.current_version || 0), reason: "version_conflict" }],
          saved_count: 0,
          conflict_count: 1,
        });
      }
      if (saved?.saved !== true || !Number.isSafeInteger(Number(saved.version))) {
        return reply({ error: "Penyimpanan belum dapat diverifikasi." }, 502);
      }
      return reply({
        saved: [{ record_key: key, version: Number(saved.version), is_deleted: false }],
        conflicts: [],
        saved_count: 1,
        conflict_count: 0,
      });
    }
    return reply({ error: "Aksi tidak dikenal." }, 400);
  } catch (error) {
    console.error("pemenangan-team-api", error);
    return reply({ error: "Terjadi kesalahan pada layanan Team Pemenangan." }, 500);
  }
});
