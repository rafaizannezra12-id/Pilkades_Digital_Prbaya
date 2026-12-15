import { createClient } from "npm:@supabase/supabase-js@2";
import { verifyPetugasToken } from "../_shared/petugas-token.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const DATASETS = new Set([
  "dps", "hasil_pendataan", "dpt_aktif", "dpt_arsip", "dpt_riwayat",
  "dpt_jurnal", "dptb", "daftar_tps", "penugasan_petugas", "data_calon", "quick_count", "app_config", "dpt_koreksi", "dptb_pengajuan", "team_pemenangan_data",
]);
// Harus sama persis dengan nilai peran di tabel petugas. Tidak memakai includes().
const ALLOWED_ROLES = new Set(["admin pusat", "admin", "admin kantor", "admin panitia", "administrator panitia"]);
const LIMITED_ROLES = new Set(["calon kepala desa", "pemantau"]);
const LIMITED_ROLE_DATASETS = new Set(["daftar_tps", "dpt_aktif", "dptb", "data_calon", "quick_count", "dpt_koreksi"]);
const LIMITED_ROLE_WRITE_DATASETS = new Set(["dptb", "quick_count", "dpt_koreksi"]);
const KPPS_ROLES = new Set(["kpps", "ketua kpps", "petugas rekap / quick count"]);
const CALON_ROLES = new Set(["calon", "calon kepala desa", "calon kades"]);
const TEAM_ROLES = new Set(["tim pemenangan"]);
const MONITOR_ROLES = new Set(["koordinator team pemenangan"]);
const LEGACY_ARCHIVE_ROLES = new Set(["admin panitia", "administrator panitia"]);
// Legacy team_pemenangan_data is an Admin-only archive; Team accounts use pemenangan-team-api.
const TEAM_DATASETS = new Set(["dpt_aktif"]);

const MAX_BODY_BYTES = 1024 * 1024;
const MAX_BATCH = 200;

function reply(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}
function isObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
function validVersion(value: unknown): value is number {
  return Number.isSafeInteger(value) && Number(value) >= 0;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return reply({ error: "Metode tidak diizinkan." }, 405);

  try {
    const rawBody = await req.text();
    if (new TextEncoder().encode(rawBody).byteLength > MAX_BODY_BYTES) {
      return reply({ error: "Ukuran permintaan melebihi batas 1 MB." }, 413);
    }
    let body: Record<string, unknown>;
    try {
      const parsed = JSON.parse(rawBody);
      if (!isObject(parsed)) return reply({ error: "Format permintaan tidak valid." }, 400);
      body = parsed;
    } catch {
      return reply({ error: "JSON permintaan tidak valid." }, 400);
    }

    const url = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !serviceKey) return reply({ error: "Konfigurasi server belum lengkap." }, 500);

    const authorization = req.headers.get("Authorization") || "";
    const tokenMatch = authorization.match(/^Bearer\s+(.+)$/i);
    const token = tokenMatch?.[1]?.trim() || "";
    const identity = await verifyPetugasToken(token, serviceKey);
    if (!identity) return reply({ error: "Token login tidak valid atau telah kedaluwarsa. Silakan login kembali." }, 401);

    const db = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: caller, error: callerError } = await db.from("petugas")
      .select("id, nama, peran, mode, status, wilayah")
      .eq("id", identity.sub)
      .maybeSingle();
    if (callerError || !caller || String(caller.status || "").trim().toLowerCase() !== "aktif") {
      return reply({ error: "Akun petugas tidak aktif." }, 401);
    }

    const role = String(caller.peran || "").trim().toLowerCase().replace(/\s+/g, " ");
    const isAdminPanitia = ALLOWED_ROLES.has(role);
    const isAdminPusat = role === "admin pusat";
    const isKpps = KPPS_ROLES.has(role) || String(caller.mode || "").trim().toLowerCase() === "kpps";
    const mode = String(caller.mode || "").trim().toLowerCase();
    const isCalon = CALON_ROLES.has(role) || LIMITED_ROLES.has(role) || mode === "calon" || mode === "pemantau";
    const isTeamPemenangan = TEAM_ROLES.has(role) || mode === "team-pemenangan";
    // Role pemantau tetap dibatasi ke endpoint ringkasan/riwayat, tetapi endpoint
    // ringkasan/riwayat legacy di bawah ini selanjutnya ditutup untuk pemantau dan Admin-only.
    const isMonitor = MONITOR_ROLES.has(role) || mode === "pemantau-pemenangan";
    if (!isAdminPanitia && !isKpps && !isCalon && !isTeamPemenangan && !isMonitor) {
      return reply({ error: "Akses dataset tidak diizinkan untuk peran akun ini." }, 403);
    }

    const action = String(body.action || "");
    if (String(body.dataset || "") === "team_pemenangan_data" &&
        (!LEGACY_ARCHIVE_ROLES.has(role) || !new Set(["list", "get"]).has(action))) {
      return reply({ error: "Arsip legacy hanya dapat dibaca Admin Panitia." }, 403);
    }
    if (isMonitor && !new Set(["monitor_summary","monitor_activity"]).has(action)) {
      return reply({ error: "Akun pemantau hanya dapat membaca ringkasan dan riwayat pemantauan." }, 403);
    }
    if (isMonitor && new Set(["upsert","delete","dptb_submit","dptb_review","dptb_pending_list"]).has(action)) {
      return reply({ error: "Aplikasi Pemantau Pemenangan bersifat read-only." }, 403);
    }
    if (isTeamPemenangan && !TEAM_DATASETS.has(String(body.dataset || "")) && !new Set(["event"]).has(action)) {
      return reply({ error: "Akun Tim Pemenangan hanya dapat mengakses data pemilih dan hasil pendataan tim." }, 403);
    }
    if (isTeamPemenangan && action === "delete") {
      return reply({ error: "Data pendataan tidak dapat dihapus melalui aplikasi ini." }, 403);
    }
    // Calon dan Pemantau dapat memakai menu operasional di luar Master Data.
    if (isCalon && !LIMITED_ROLE_DATASETS.has(String(body.dataset || "")) &&
        !new Set(["event"]).has(action)) {
      return reply({ error: "Dataset ini termasuk Master Data atau Administrasi Sistem dan tidak tersedia untuk akun ini." }, 403);
    }
    if (role === "admin" && String(body.dataset || "") === "app_config") {
      return reply({ error: "Administrasi Sistem hanya dapat diakses Admin Pusat." }, 403);
    }
    if (action === "assignment") {
      if (!isKpps) return reply({ error: "Penugasan TPS khusus akun KPPS." }, 403);
      const match = String(caller.wilayah || "").trim().match(/^TPS\s*0*(\d+)$/i);
      const assignedNumber = match ? Number(match[1]) : 0;
      if (!Number.isSafeInteger(assignedNumber) || assignedNumber < 1) {
        return reply({ error: "Penugasan TPS pada profil KPPS di Supabase belum valid." }, 403);
      }
      const { data: tpsRows, error: tpsError } = await db.from("pilkades_operational_data")
        .select("record_key, data")
        .eq("dataset_key", "daftar_tps").eq("is_deleted", false);
      if (tpsError) return reply({ error: "Gagal membaca master TPS pusat." }, 500);
      const matches = (tpsRows || []).filter((row: any) => {
        const d = isObject(row.data) ? row.data : {};
        const raw = String(d.nomor ?? d.noTps ?? d.kode ?? "").trim().replace(/^TPS\s*/i, "");
        return /^\d+$/.test(raw) && Number(raw) === assignedNumber;
      });
      if (matches.length !== 1) {
        return reply({ error: matches.length ? "Nomor TPS pada master pusat terduplikasi." : "TPS penugasan akun tidak ditemukan pada master TPS pusat." }, 403);
      }
      const row = matches[0];
      const source = isObject(row.data) ? row.data : {};
      const tpsId = String(source.id || row.record_key || "").trim();
      if (!tpsId) return reply({ error: "ID TPS pusat tidak valid." }, 403);
      const label = "TPS " + String(assignedNumber).padStart(3, "0");
      return reply({
        assignment: {
          petugas: { id: caller.id, nama: caller.nama, peran: caller.peran, mode: caller.mode },
          tps: { ...source, id: tpsId, recordKey: String(row.record_key), nomor: label, label }
        }
      });
    }
    if (action === "event") {
      const eventType = String(body.event_type || "");
      if (!new Set(["dashboard_view", "heartbeat"]).has(eventType)) {
        return reply({ error: "Jenis aktivitas tidak diizinkan." }, 400);
      }
      if (!isAdminPanitia && !isKpps && !isCalon && !isTeamPemenangan) return reply({ error: "Akses pencatatan aktivitas tidak diizinkan." }, 403);
      const eventData = {
        event_type: eventType,
        page: isKpps ? "Dashboard KPPS" : (isTeamPemenangan ? "Dashboard Team Pemenangan" : "Dashboard Monitoring"),
        status: eventType === "heartbeat" ? "active" : "viewed",
        tpsId: isKpps ? String(caller.wilayah || "") : null,
        mode: String(caller.mode || ""),
      };
      const { error: eventError } = await db.from("pilkades_operational_data_audit").insert({
        dataset_key: "app_activity",
        record_key: crypto.randomUUID(),
        action: eventType,
        old_data: null,
        new_data: eventData,
        old_version: null,
        new_version: 1,
        changed_by: caller.id,
      });
      if (eventError) {
        console.error("Activity event:", eventError.message);
        return reply({ error: "Gagal mencatat aktivitas dashboard." }, 500);
      }
      return reply({ recorded: true });
    }
    if (action === "activity") {
      if (!isAdminPusat) return reply({ error: "Log aktivitas hanya dapat diakses Admin Pusat." }, 403);
      const limit = Number(body.limit ?? 30);
      const offset = Number(body.offset ?? 0);
      if (!Number.isInteger(limit) || limit < 1 || limit > 100 ||
          !Number.isSafeInteger(offset) || offset < 0 || offset > 10000) {
        return reply({ error: "Parameter halaman log tidak valid." }, 400);
      }
      // Abaikan INSERT massal hasil impor DPS/DPT agar log dashboard berisi
      // tindakan operasional, bukan ribuan baris impor individual.
      const { data: logs, error: logError, count } = await db.from("pilkades_operational_data_audit")
        .select("id,dataset_key,record_key,action,old_data,new_data,changed_by,changed_at", { count: "exact" })
        .neq("action", "heartbeat")
        .or("dataset_key.eq.app_activity,dataset_key.not.in.(dps,dpt_aktif),and(dataset_key.eq.dpt_aktif,action.eq.update),and(dataset_key.eq.dpt_aktif,action.eq.delete),and(dataset_key.eq.dps,action.eq.update),and(dataset_key.eq.dps,action.eq.delete)")
        .order("changed_at", { ascending: false })
        .range(offset, offset + limit - 1);
      if (logError) {
        console.error("Activity log:", logError.message);
        return reply({ error: "Gagal membaca riwayat aktivitas." }, 500);
      }
      const actorIds = Array.from(new Set((logs || []).map((row: any) => String(row.changed_by || "")).filter(Boolean)));
      const actorsById = new Map<string, Record<string, unknown>>();
      if (actorIds.length) {
        const { data: actors, error: actorError } = await db.from("petugas")
          .select("id,nama,peran,mode,wilayah")
          .in("id", actorIds);
        if (actorError) return reply({ error: "Gagal membaca identitas pelaku aktivitas." }, 500);
        (actors || []).forEach((actor: any) => actorsById.set(String(actor.id), actor));
      }
      const { data: heartbeats, error: heartbeatError } = await db.from("pilkades_operational_data_audit")
        .select("changed_by,new_data,changed_at")
        .eq("dataset_key", "app_activity")
        .eq("action", "heartbeat")
        .order("changed_at", { ascending: false })
        .limit(200);
      if (heartbeatError) return reply({ error: "Gagal membaca status aktif petugas." }, 500);
      const heartbeatByPetugas = new Map<string, any[]>();
      (heartbeats || []).forEach((row: any) => {
        const id = String(row.changed_by || "");
        if (!id) return;
        if (!heartbeatByPetugas.has(id)) heartbeatByPetugas.set(id, []);
        heartbeatByPetugas.get(id)!.push(row);
      });
      const latestByPetugas = new Map<string, any>();
      heartbeatByPetugas.forEach((rows, id) => { if (rows.length) latestByPetugas.set(id, rows[0]); });
      const activeIds = Array.from(latestByPetugas.keys());
      const { data: activeActors, error: activeActorError } = activeIds.length
        ? await db.from("petugas").select("id,nama,peran,mode,wilayah,status").in("id", activeIds)
        : { data: [], error: null };
      if (activeActorError) return reply({ error: "Gagal membaca petugas yang aktif." }, 500);
      const now = Date.now();
      const activePetugas = (activeActors || []).map((actor: any) => {
        const heartbeat = latestByPetugas.get(String(actor.id));
        const lastSeen = new Date(heartbeat.changed_at).getTime();
        const isActive = Number.isFinite(lastSeen) && now - lastSeen <= 120000 &&
          String(actor.status || "").trim().toLowerCase() === "aktif";
        const trail = heartbeatByPetugas.get(String(actor.id)) || [];
        let startedAt = lastSeen;
        for (let i = 1; i < trail.length; i++) {
          const previous = new Date(trail[i - 1].changed_at).getTime();
          const current = new Date(trail[i].changed_at).getTime();
          if (!Number.isFinite(previous) || !Number.isFinite(current) || previous - current > 120000) break;
          startedAt = current;
        }
        return {
          id: actor.id, nama: actor.nama, peran: actor.peran, mode: actor.mode,
          wilayah: actor.wilayah, status: isActive ? "Aktif" : "Tidak aktif",
          last_seen: heartbeat.changed_at,
          duration_minutes: isActive ? Math.max(0, Math.floor((lastSeen - startedAt) / 60000)) : 0,
        };
      }).filter((actor: any) => actor.status === "Aktif");
      return reply({
        records: (logs || []).map((row: any) => ({
          id: row.id,
          dataset_key: row.dataset_key,
          record_key: row.record_key,
          action: row.action,
          old_data: row.old_data,
          new_data: row.new_data,
          changed_by: row.changed_by,
          changed_at: row.changed_at,
          actor: actorsById.get(String(row.changed_by || "")) || null,
        })),
        active_petugas: activePetugas,
        total: count || 0,
        limit,
        offset,
      });
    }
    if (action === "monitor_summary") {
      if (!LEGACY_ARCHIVE_ROLES.has(role)) return reply({ error: "Arsip legacy Team Pemenangan hanya dapat diakses Admin Panitia." }, 403);
      const readAll = async (dataset: string) => {
        const rows: any[] = []; let from = 0; const pageSize = 1000;
        while (true) {
          const { data, error } = await db.from("pilkades_operational_data")
            .select("record_key,data,updated_at,updated_by").eq("dataset_key", dataset)
            .eq("is_deleted", false).order("record_key", { ascending: true }).range(from, from + pageSize - 1);
          if (error) throw error;
          rows.push(...(data || [])); if (!data || data.length < pageSize) break; from += pageSize;
        }
        return rows;
      };
      try {
        const [voters, choices, tpsRows, actors, audits] = await Promise.all([
          readAll("dpt_aktif"), readAll("team_pemenangan_data"), readAll("daftar_tps"),
          db.from("petugas").select("id,nama,username,peran,mode,wilayah,status").eq("status","Aktif"),
          db.from("pilkades_operational_data_audit").select("record_key,action,changed_by,changed_at,new_data,old_data")
            .eq("dataset_key","team_pemenangan_data").order("changed_at",{ascending:false}).limit(10000)
        ]);
        if (actors.error) throw actors.error; if (audits.error) throw audits.error;
        const tpsName = new Map<string,string>();
        for (const row of tpsRows) { const d=isObject(row.data)?row.data:{}; tpsName.set(String(d.id||row.record_key),String(d.nomor||d.noTps||d.kode||row.record_key)); }
        const voterByTps = new Map<string,number>();
        for (const row of voters) { const d=isObject(row.data)?row.data:{}; const id=String(d.tpsId||""); if(id)voterByTps.set(id,(voterByTps.get(id)||0)+1); }
        const choiceByTps = new Map<string,number>(); const candidateCounts = new Map<string,number>();
        let unselected=0;
        for (const row of choices) { const d=isObject(row.data)?row.data:{}; const id=String(d.tpsId||""); const c=String(d.calon||""); if(id)choiceByTps.set(id,(choiceByTps.get(id)||0)+1); if(c)candidateCounts.set(c,(candidateCounts.get(c)||0)+1); }
        const tpsIds=new Set([...tpsRows.map((row:any)=>{const d=isObject(row.data)?row.data:{};return String(d.id||row.record_key||"");}).filter(Boolean),...voterByTps.keys(),...choiceByTps.keys()]);
        const tps=Array.from(tpsIds).map(id=>{const total=voterByTps.get(id)||0;const done=choiceByTps.get(id)||0;return {id,label:tpsName.get(id)||id,total_pemilih:total,sudah_didata:done,belum_didata:Math.max(0,total-done),progres:total?Math.min(100,done/total*100):0};}).sort((a,b)=>a.label.localeCompare(b.label,"id",{numeric:true}));
        const total=voters.length, selected=choices.length; const petugasRows=actors.data||[];
        const actorWork=new Map<string,{keys:Set<string>,last:string}>();
        for(const a of audits.data||[]){const id=String(a.changed_by||"");if(!id)continue;const v=actorWork.get(id)||{keys:new Set<string>(),last:String(a.changed_at||"")};if(a.record_key)v.keys.add(String(a.record_key));if(!v.last||String(a.changed_at)>v.last)v.last=String(a.changed_at||"");actorWork.set(id,v);}
        const petugas=petugasRows.filter((p:any)=>String(p.mode||"").toLowerCase()==="team-pemenangan"||String(p.peran||"").toLowerCase()==="tim pemenangan")
          .map((p:any)=>{const w=actorWork.get(String(p.id))||{keys:new Set<string>(),last:""};return {id:p.id,nama:p.nama,username:p.username,wilayah:p.wilayah,sudah_didata:w.keys.size,jumlah_perubahan:w.keys.size,terakhir_aktivitas:w.last};});
        const calon=Array.from({length:5},(_,i)=>{const key=String(i+1).padStart(2,"0");const jumlah=candidateCounts.get(key)||0;return {calon:key,jumlah,persentase:selected?jumlah/selected*100:0};});
        return reply({total_pemilih:total,sudah_didata:selected,belum_didata:Math.max(0,total-selected),progres:total?selected/total*100:0,tps_selesai:tps.filter(x=>x.total_pemilih>0&&x.sudah_didata>=x.total_pemilih).length,jumlah_tps:tps.length,tps,petugas,calon,belum_memilih:Math.max(0,total-selected),updated_at:new Date().toISOString()});
      } catch(error) { console.error("Monitor summary:",error); return reply({error:"Gagal menyusun ringkasan pemantauan."},500); }
    }
    if (action === "monitor_activity") {
      if (!LEGACY_ARCHIVE_ROLES.has(role)) return reply({ error: "Riwayat arsip legacy hanya dapat diakses Admin Panitia." }, 403);
      const limit=Number(body.limit??100), offset=Number(body.offset??0);
      if(!Number.isInteger(limit)||limit<1||limit>100||!Number.isSafeInteger(offset)||offset<0) return reply({error:"Parameter riwayat tidak valid."},400);
      const {data:logs,error,count}=await db.from("pilkades_operational_data_audit")
        .select("id,dataset_key,record_key,action,old_data,new_data,changed_by,changed_at",{count:"exact"})
        .eq("dataset_key","team_pemenangan_data").order("changed_at",{ascending:false}).range(offset,offset+limit-1);
      if(error)return reply({error:"Gagal membaca riwayat pendataan."},500);
      const ids=Array.from(new Set((logs||[]).map((x:any)=>String(x.changed_by||"")).filter(Boolean)));
      const {data:actors,error:actorError}=ids.length?await db.from("petugas").select("id,nama,username,peran,mode,wilayah").in("id",ids):{data:[],error:null};
      if(actorError)return reply({error:"Gagal membaca identitas petugas."},500);
      const byId=new Map((actors||[]).map((a:any)=>[String(a.id),a]));
      return reply({records:(logs||[]).map((x:any)=>({id:x.id,record_key:x.record_key,action:x.action,changed_at:x.changed_at,changed_by:x.changed_by,actor:byId.get(String(x.changed_by||""))||null,jumlah_data:1})) ,total:count||0,limit,offset});
    }
    const dataset = String(body.dataset || "");
    if (!DATASETS.has(dataset)) return reply({ error: "Dataset tidak dikenal." }, 400);
    if (isCalon && !LIMITED_ROLE_DATASETS.has(dataset)) {
      return reply({ error: "Dataset ini termasuk Master Data atau Administrasi Sistem dan tidak tersedia untuk akun ini." }, 403);
    }

    // KPPS hanya boleh mengakses DPT/DPTb milik TPS yang ditetapkan pada profilnya.
    // Penentuan TPS dilakukan di server dari master daftar_tps; nilai TPS dari browser
    // tidak pernah dipakai sebagai sumber otorisasi.
    let assignedTpsId: string | null = null;
    if (isKpps || isTeamPemenangan) {
      if (isKpps && !new Set(["daftar_tps", "dpt_aktif", "dptb", "dptb_pengajuan", "quick_count", "dpt_koreksi", "data_calon"]).has(dataset)) {
        return reply({ error: "Dataset ini tidak dapat diakses oleh akun KPPS." }, 403);
      }
      const match = String(caller.wilayah || "").trim().match(/^TPS\s*0*(\d+)$/i);
      const assignedNumber = match ? Number(match[1]) : 0;
      if (!Number.isSafeInteger(assignedNumber) || assignedNumber < 1) {
        return reply({ error: isTeamPemenangan ? "TPS penugasan pada akun Tim Pemenangan belum valid." : "TPS penugasan pada akun KPPS belum valid." }, 403);
      }
      const { data: tpsRows, error: tpsError } = await db.from("pilkades_operational_data")
        .select("record_key, data")
        .eq("dataset_key", "daftar_tps").eq("is_deleted", false);
      if (tpsError) return reply({ error: "Gagal memverifikasi penugasan TPS." }, 500);
      const tps = (tpsRows || []).find((row: any) => {
        const d = isObject(row.data) ? row.data : {};
        const raw = String(d.nomor ?? d.noTps ?? d.kode ?? "").trim().replace(/^TPS\s*/i, "");
        return /^\d+$/.test(raw) && Number(raw) === assignedNumber;
      });
      if (!tps) return reply({ error: isTeamPemenangan ? "TPS pada akun Tim Pemenangan tidak ditemukan pada master TPS pusat." : "TPS pada akun KPPS tidak ditemukan pada master TPS pusat." }, 403);
      assignedTpsId = String((tps.data as Record<string, unknown>).id || tps.record_key || "").trim();
      if (!assignedTpsId) return reply({ error: "ID TPS pusat tidak valid." }, 403);
    }

    // Pengajuan DPTb hanya dari KPPS; TPS ditentukan dari penugasan server.
    if (action === "dptb_submit") {
      if (!isKpps || !assignedTpsId) return reply({ error: "Pengajuan DPTb hanya dapat dikirim oleh akun KPPS dengan TPS valid." }, 403);
      const input = isObject(body.data) ? body.data : null;
      if (!input) return reply({ error: "Data formulir DPTb tidak valid." }, 400);
      const nik = String(input.nik || "").replace(/\D/g, "");
      const nama = String(input.nama || "").trim();
      if (!/^\d{16}$/.test(nik) || !nama) return reply({ error: "NIK harus 16 digit dan nama wajib diisi." }, 400);
      for (const key of ["dpt_aktif", "dptb", "dptb_pengajuan"]) {
        const matchData = key === "dptb_pengajuan" ? { nik, statusPersetujuan: "Menunggu Persetujuan" } : { nik };
        const { data: found, error: findError } = await db.from("pilkades_operational_data").select("record_key").eq("dataset_key", key).eq("is_deleted", false).contains("data", matchData).limit(1);
        if (findError) return reply({ error: "Gagal memeriksa duplikasi NIK." }, 500);
        if ((found || []).length) return reply({ error: "NIK sudah tercatat pada DPT, DPTb, atau pengajuan lain." }, 409);
      }
      const requestKey = "DPTB-" + crypto.randomUUID().toUpperCase();
      const requestData = { ...input, id: requestKey, jenisData: "DPTb", tpsId: assignedTpsId, nik, nama, statusPersetujuan: "Menunggu Persetujuan", diajukanOleh: caller.id, namaPengaju: caller.nama, waktuDibuat: new Date().toISOString() };
      const saved = await db.rpc("pilkades_sync_write", { p_dataset: "dptb_pengajuan", p_actor: caller.id, p_records: [{ record_key: requestKey, expected_version: 0, data: requestData }], p_action: "upsert" });
      if (saved.error) { console.error("DPTb submit:", saved.error.message); return reply({ error: "Pengajuan DPTb gagal disimpan." }, 500); }
      return reply({ submitted: true, request_key: requestKey, status: "Menunggu Persetujuan" });
    }
    if (action === "dptb_pending_list") {
      if (!isAdminPanitia) return reply({ error: "Daftar pengajuan DPTb hanya dapat diakses Admin Panitia." }, 403);
      const { data: requests, error: requestError } = await db.from("pilkades_operational_data").select("record_key,data,version,updated_at").eq("dataset_key", "dptb_pengajuan").eq("is_deleted", false).order("updated_at", { ascending: false }).limit(300);
      if (requestError) return reply({ error: "Gagal memuat antrean pengajuan DPTb." }, 500);
      return reply({ records: requests || [] });
    }
    if (action === "dptb_review") {
      if (!isAdminPanitia) return reply({ error: "Persetujuan DPTb hanya dapat dilakukan Admin Panitia." }, 403);
      const requestKey = String(body.request_key || "").trim();
      const approved = body.approved === true;
      const note = String(body.note || "").trim().slice(0, 500);
      if (!requestKey || requestKey.length > 300) return reply({ error: "ID pengajuan tidak valid." }, 400);
      const { data: decision, error: decisionError } = await db.rpc("pilkades_dptb_review", { p_request_key: requestKey, p_actor: caller.id, p_approved: approved, p_note: note });
      if (decisionError) { console.error("DPTb review:", decisionError.message); return reply({ error: decisionError.message.includes("sudah diproses") ? decisionError.message : "Keputusan DPTb gagal disimpan." }, 409); }
      return reply(decision);
    }
    if (action === "list") {
      const limit = Number(body.limit ?? 200);
      const offset = Number(body.offset ?? 0);
      if (!Number.isInteger(limit) || limit < 1 || limit > 500 ||
          !Number.isSafeInteger(offset) || offset < 0) {
        return reply({ error: "limit/offset tidak valid." }, 400);
      }
      let query = db.from("pilkades_operational_data")
        .select("record_key, data, version, is_deleted, updated_by, updated_at", { count: "exact" })
        .eq("dataset_key", dataset);
      // Secara default hanya kirim record aktif. Tombstone tetap tersedia khusus
      // untuk operasi sinkronisasi Panitia yang secara eksplisit memintanya.
      const includeDeleted = body.include_deleted === true && isAdminPusat;
      if (!includeDeleted || isKpps || isTeamPemenangan) query = query.eq("is_deleted", false);
      if ((isKpps || isTeamPemenangan) && assignedTpsId) {
        if (dataset === "daftar_tps") query = query.eq("record_key", assignedTpsId);
        else if (dataset !== "data_calon") query = query.contains("data", { tpsId: assignedTpsId });
      }
      const { data, error, count } = await query.order("record_key", { ascending: true })
        .range(offset, offset + limit - 1);
      if (error) return reply({ error: "Gagal membaca dataset." }, 500);
      return reply({ records: data || [], total: count || 0, limit, offset });
    }

    if (action === "get") {
      const key = String(body.record_key || "");
      if (!key || key.length > 300) return reply({ error: "record_key tidak valid." }, 400);
      let query = db.from("pilkades_operational_data")
        .select("record_key, data, version, is_deleted, updated_by, updated_at")
        .eq("dataset_key", dataset).eq("record_key", key);
      if (isCalon) query = query.eq("is_deleted", false);
      if ((isKpps || isTeamPemenangan) && assignedTpsId) {
        query = query.eq("is_deleted", false);
        if (dataset === "daftar_tps") query = query.eq("record_key", assignedTpsId);
        else if (dataset !== "data_calon") query = query.contains("data", { tpsId: assignedTpsId });
      }
      const { data, error } = await query.maybeSingle();
      if (error) return reply({ error: "Gagal membaca data." }, 500);
      return reply({ record: data || null });
    }

    if (action === "upsert" || action === "delete") {
      if (isTeamPemenangan && (dataset !== "team_pemenangan_data" || !assignedTpsId || action !== "upsert")) return reply({ error: "Tim Pemenangan hanya boleh menyimpan hasil pendataan untuk TPS penugasannya." }, 403);
      if (isCalon && (!LIMITED_ROLE_WRITE_DATASETS.has(dataset) || action === "delete")) {
        return reply({ error: "Akun Calon Kepala Desa dan Pemantau hanya dapat melakukan perubahan operasional yang diizinkan; penghapusan dan perubahan master tidak diperbolehkan." }, 403);
      }
      if (isKpps && (dataset === "daftar_tps" || dataset === "data_calon" || dataset === "dptb")) return reply({ error: "KPPS hanya dapat membaca master TPS, calon, dan DPTb resmi. Pengajuan DPTb harus melalui persetujuan Admin." }, 403);
      if (isKpps && dataset === "dptb_pengajuan" && action !== "upsert") return reply({ error: "KPPS hanya dapat mengirim pengajuan DPTb baru." }, 403);
      const records = body.records;
      if (!Array.isArray(records) || records.length < 1 || records.length > MAX_BATCH) {
        return reply({ error: "Batch harus berisi 1–200 record." }, 400);
      }
      for (const item of records) {
        if (!isObject(item)) return reply({ error: "Format record tidak valid." }, 400);
        const key = typeof item.record_key === "string" ? item.record_key.trim() : "";
        if (!key || key.length > 300 || !validVersion(item.expected_version)) {
          return reply({ error: "Setiap record wajib memiliki record_key dan expected_version yang valid." }, 400);
        }
        if (action === "upsert" && !isObject(item.data)) {
          return reply({ error: "Data setiap record harus berbentuk object." }, 400);
        }
      }

      if (isTeamPemenangan && assignedTpsId) {
        for (const item of records as Record<string, unknown>[]) {
          const key = String(item.record_key || "").trim();
          const nextData = item.data;
          if (action !== "upsert" || !isObject(nextData) ||
              String(nextData.tpsId ?? "").trim() !== assignedTpsId ||
              !["01", "02", "03", "04", "05"].includes(String(nextData.calon || "")) ||
              nextData.simulasi !== true) {
            return reply({ error: "Pilihan calon tidak sesuai dengan TPS penugasan atau format simulasi." }, 403);
          }
          const { data: voter, error: voterError } = await db.from("pilkades_operational_data")
            .select("record_key").eq("dataset_key", "dpt_aktif").eq("record_key", key)
            .eq("is_deleted", false).contains("data", { tpsId: assignedTpsId }).maybeSingle();
          if (voterError) return reply({ error: "Gagal memverifikasi pemilih pada TPS penugasan." }, 500);
          if (!voter) return reply({ error: "Pemilih tidak termasuk TPS penugasan akun ini." }, 403);
          const { data: existing, error: existingError } = await db.from("pilkades_operational_data")
            .select("data,is_deleted").eq("dataset_key", dataset).eq("record_key", key).maybeSingle();
          if (existingError) return reply({ error: "Gagal memverifikasi hasil pendataan." }, 500);
          if (existing && (!isObject(existing.data) || String(existing.data.tpsId ?? "") !== assignedTpsId)) {
            return reply({ error: "Data hasil pendataan berada di luar TPS penugasan." }, 403);
          }
        }
      }
      if (isKpps && dataset === "dpt_koreksi") {
        if (action !== "upsert") return reply({ error: "KPPS hanya dapat mengajukan koreksi baru." }, 403);
        for (const item of records as Record<string, unknown>[]) {
          const key = String(item.record_key || "").trim();
          const nextData = item.data;
          if (!isObject(nextData) || nextData.record_type !== "koreksi" ||
              String(nextData.tpsId ?? "").trim() !== assignedTpsId ||
              String(nextData.status || "") !== "Menunggu Persetujuan") {
            return reply({ error: "KPPS hanya boleh mengirim pengajuan koreksi berstatus menunggu untuk TPS penugasannya." }, 403);
          }
          const { data: existing, error: existingError } = await db.from("pilkades_operational_data")
            .select("record_key").eq("dataset_key", dataset).eq("record_key", key)
            .maybeSingle();
          if (existingError) return reply({ error: "Gagal memverifikasi pengajuan koreksi." }, 500);
          if (existing) return reply({ error: "KPPS tidak berwenang mengubah pengajuan koreksi yang sudah ada." }, 403);
        }
      }

      if (isKpps && assignedTpsId) {
        for (const item of records as Record<string, unknown>[]) {
          const key = String(item.record_key || "").trim();
          const { data: existing, error: existingError } = await db.from("pilkades_operational_data")
            .select("data,is_deleted").eq("dataset_key", dataset).eq("record_key", key)
            .maybeSingle();
          if (existingError) return reply({ error: "Gagal memverifikasi kepemilikan data." }, 500);
          if (existing && existing.is_deleted) {
            return reply({ error: "KPPS tidak berwenang mengaktifkan kembali record yang sudah dihapus." }, 403);
          }
          if (action === "upsert") {
            const nextData = item.data;
            if (!isObject(nextData) || String(nextData.tpsId ?? "").trim() !== assignedTpsId) {
              return reply({ error: "KPPS hanya boleh menyimpan data untuk TPS penugasannya." }, 403);
            }
            if (existing && (!isObject(existing.data) ||
                String(existing.data.tpsId ?? "").trim() !== assignedTpsId)) {
              return reply({ error: "KPPS tidak berwenang mengubah data di luar TPS penugasannya." }, 403);
            }
          } else if (!existing || !isObject(existing.data) ||
              String(existing.data.tpsId ?? "").trim() !== assignedTpsId) {
            return reply({ error: "KPPS tidak berwenang menghapus data di luar TPS penugasannya." }, 403);
          }
        }
      }

      const { data, error } = await db.rpc("pilkades_sync_write", {
        p_dataset: dataset,
        p_actor: caller.id,
        p_records: records,
        p_action: action,
      });
      if (error) {
        console.error("Sync write:", error.message);
        return reply({ error: "Gagal memproses perubahan data pusat." }, 500);
      }
      return reply(data);
    }

    return reply({ error: "Aksi tidak dikenal." }, 400);
  } catch (error) {
    console.error("pilkades-data-sync:", error);
    return reply({ error: "Terjadi kesalahan pada layanan sinkronisasi." }, 500);
  }
});
