import { createClient } from "npm:@supabase/supabase-js@2";
import { verifyPetugasToken } from "../_shared/petugas-token.ts";

const CANDIDATES: Record<string,string> = {
  "53c65692-4b7c-41f0-b1c9-9610110adf73":"01",
  "665ba219-39ae-4f97-b5b7-88f0ca2aa2d4":"02",
  "5be541cf-d088-4253-b624-ab47c5be017b":"03",
  "ce94311f-fccd-4aef-867b-a4aebc592ea5":"04",
  "6322e8c2-929e-4ffc-977d-2424825ef6ff":"05",
};
const HEADERS = {
  "Access-Control-Allow-Origin":"*",
  "Access-Control-Allow-Headers":"authorization, apikey, x-client-info, content-type",
  "Access-Control-Allow-Methods":"POST, OPTIONS",
};
const obj=(v:unknown):Record<string,any>=>v&&typeof v==="object"&&!Array.isArray(v)?v as Record<string,any>:{};
const code=(id:string)=>CANDIDATES[id]||"";
const maskNik=(v:unknown)=>{const s=String(v??"");if(s.includes("*"))return s;const d=s.replace(/\D/g,"");return d.length<8?"":d.slice(0,4)+"*".repeat(Math.max(1,d.length-8))+d.slice(-4);};
const tpsNo=(s:string)=>Number(s.match(/TPS\s*0*(\d+)/i)?.[1]||0);
const reply=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers:{...HEADERS,"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"}});
async function allRows(db:any,table:string,select:string,filters:(q:any)=>any= q=>q){
  const out:any[]=[];let start=0;
  while(true){let q=filters(db.from(table).select(select)).range(start,start+999);const {data,error}=await q;if(error)throw error;out.push(...(data||[]));if(!data||data.length<1000)break;start+=1000;if(start>30000)throw new Error("dataset_too_large");}
  return out;
}
async function loadScope(db:any,caller:any){
  const role=String(caller.peran||"").trim().toLowerCase().replace(/\s+/g," ");
  if(role==="admin pusat")return {admin:true,candidateIds:Object.keys(CANDIDATES),candidateId:null,role};
  if(!["koordinator team pemenangan","calon kepala desa"].includes(role))throw new Error("monitor_role_required");
  const {data,error}=await db.from("pilkades_petugas_penugasan_calon")
    .select("calon_id,tps_id,jenis_penugasan,status").eq("petugas_id",caller.id).eq("status","Aktif");
  if(error)throw error;
  if(!Array.isArray(data)||data.length!==1)throw new Error("active_candidate_assignment_required");
  const a=data[0];
  const expected=role==="koordinator team pemenangan"?"koordinator_team_pemenangan":"pemantau_calon";
  if(a.jenis_penugasan!==expected||a.tps_id!==null||!code(String(a.calon_id)))throw new Error("candidate_assignment_invalid");
  return {admin:false,candidateIds:[String(a.calon_id)],candidateId:String(a.calon_id),role};
}
async function loadMaster(db:any){
  const [tpsRows,candidateRows]=await Promise.all([
    allRows(db,"pilkades_operational_data","record_key,data",{eq:(()=>{})} as any).catch(()=>[]),
    Promise.resolve([]),
  ]);
  return {tpsRows,candidateRows};
}
async function dptRows(db:any){
  return await allRows(db,"pilkades_operational_data","record_key,data",
    (q:any)=>q.eq("dataset_key","dpt_aktif").eq("is_deleted",false));
}
async function teamRows(db:any,scope:any){
  return await allRows(db,"pilkades_team_pemenangan_records","id,calon_id,tps_id,voter_record_key,data,dibuat_oleh,diperbarui_oleh,dibuat_pada,diperbarui_pada,versi",
    (q:any)=>q.in("calon_id",scope.candidateIds).eq("is_deleted",false));
}
function tpsInfo(row:any){const d=obj(row.data);const label=String(d.nomor||d.label||d.nama||"");return {id:String(row.record_key),label,number:tpsNo(label)};}
function candidateInfo(row:any){const d=obj(row.data);return {id:String(row.record_key),kode:code(String(row.record_key)),nama:String(d.nama||"")};}
async function summary(db:any,scope:any){
  const [masters,dpt,teams,assignments,petugas]=await Promise.all([
    allRows(db,"pilkades_operational_data","record_key,data",(q:any)=>q.eq("dataset_key","daftar_tps").eq("is_deleted",false)),
    dptRows(db),teamRows(db,scope),
    allRows(db,"pilkades_petugas_penugasan_calon","petugas_id,calon_id,tps_id,jenis_penugasan,status",(q:any)=>q.eq("status","Aktif").in("calon_id",scope.candidateIds)),
    allRows(db,"petugas","id,nama,username,peran,mode,wilayah,status",(q:any)=>q.eq("status","Aktif")),
  ]);
  const tps=masters.map(tpsInfo).filter((x:any)=>x.id&&x.number>0).sort((a:any,b:any)=>a.number-b.number);
  const tpsMap=new Map(tps.map((x:any)=>[x.id,x]));
  const voterMap=new Map(dpt.map((r:any)=>[String(r.record_key),obj(r.data)]));
  const selected=new Map<string,any[]>();
  for(const row of teams){const key=String(row.voter_record_key);const list=selected.get(key)||[];list.push(row);selected.set(key,list);}
  const candidateTotals:Record<string,number>={"01":0,"02":0,"03":0,"04":0,"05":0};
  const tpsRows=tps.map((t:any)=>{
    const voters=dpt.filter((r:any)=>String(obj(r.data).tpsId||"")===t.id);
    const chosen=teams.filter((r:any)=>r.tps_id===t.id);
    const unique=new Set(chosen.map((r:any)=>String(r.voter_record_key)));
    const genders=voters.map((r:any)=>String(obj(r.data).jenisKelamin||"").toUpperCase());
    const doneKeys=new Set(chosen.map((r:any)=>String(r.voter_record_key)));
    const counts:Record<string,number>={"01":0,"02":0,"03":0,"04":0,"05":0};
    for(const row of chosen){const c=String(obj(row.data).calon||"");if(c in counts)counts[c]++;}
    return {id:t.id,label:t.label,total_pemilih:voters.length,sudah_didata:unique.size,belum_didata:Math.max(0,voters.length-unique.size),
      progres:voters.length?Number((unique.size*100/voters.length).toFixed(1)):0,
      pemilih_l:genders.filter((x:string)=>x==="L").length,pemilih_p:genders.filter((x:string)=>x==="P").length,
      terdata_l:voters.filter((r:any)=>doneKeys.has(String(r.record_key))&&String(obj(r.data).jenisKelamin).toUpperCase()==="L").length,
      terdata_p:voters.filter((r:any)=>doneKeys.has(String(r.record_key))&&String(obj(r.data).jenisKelamin).toUpperCase()==="P").length,
      calon_counts:counts};
  });
  for(const row of teams){const c=String(obj(row.data).calon||"");if(c in candidateTotals)candidateTotals[c]++;}
  const actorMap=new Map(petugas.map((p:any)=>[String(p.id),p]));
  const teamAssignments=assignments.filter((a:any)=>a.jenis_penugasan==="team_pemenangan");
  const actorCounts=new Map<string,{ids:Set<string>;changes:number;last:string;region:string}>();
  for(const row of teams){
    const id=String(row.diperbarui_oleh||row.dibuat_oleh||"");const old=actorCounts.get(id)||{ids:new Set<string>(),changes:0,last:"",region:""};
    old.ids.add(String(row.voter_record_key));old.changes++;const when=String(row.diperbarui_pada||"");if(when>old.last)old.last=when;actorCounts.set(id,old);
  }
  const petugasRows=teamAssignments.map((a:any)=>{
    const p:any=actorMap.get(String(a.petugas_id));if(!p)return null;
    const stats=actorCounts.get(String(a.petugas_id));
    const t=tpsMap.get(String(a.tps_id));
    return {id:p.id,nama:p.nama,username:p.username,wilayah:t?.label||p.wilayah,
      sudah_didata:stats?.ids.size||0,jumlah_perubahan:stats?.changes||0,
      terakhir_aktivitas:stats?.last||null,calon:code(String(a.calon_id))};
  }).filter(Boolean).sort((a:any,b:any)=>b.sudah_didata-a.sudah_didata);
  const total=dpt.length,done=new Set(teams.map((r:any)=>String(r.voter_record_key))).size;
  const gender=dpt.map((r:any)=>String(obj(r.data).jenisKelamin||"").toUpperCase());
  return {total_pemilih:total,sudah_didata:done,belum_didata:Math.max(0,total-done),
    progres:total?Number((done*100/total).toFixed(1)):0,total_laki:gender.filter((x:string)=>x==="L").length,
    total_perempuan:gender.filter((x:string)=>x==="P").length,
    terdata_laki:dpt.filter((r:any)=>teams.some((x:any)=>String(x.voter_record_key)===String(r.record_key))&&String(obj(r.data).jenisKelamin).toUpperCase()==="L").length,
    terdata_perempuan:dpt.filter((r:any)=>teams.some((x:any)=>String(x.voter_record_key)===String(r.record_key))&&String(obj(r.data).jenisKelamin).toUpperCase()==="P").length,
    tps_terdata:tpsRows.filter((x:any)=>x.sudah_didata>0).length,tps_selesai:tpsRows.filter((x:any)=>x.progres===100).length,
    jumlah_tps:tpsRows.length,tps:tpsRows,calon:Object.keys(candidateTotals).map(c=>({calon:c,jumlah:candidateTotals[c],persentase:done?Number((candidateTotals[c]*100/done).toFixed(1)):0})),
    belum_memilih:Math.max(0,total-done),petugas:petugasRows};
}
async function getCaller(db:any,token:string,secret:string){
  const identity=await verifyPetugasToken(token,secret);if(!identity)return null;
  const {data,error}=await db.from("petugas").select("id,nama,username,peran,mode,wilayah,status").eq("id",identity.sub).maybeSingle();
  if(error||!data||String(data.status).toLowerCase()!=="aktif")return null;
  return data;
}
Deno.serve(async(req:Request)=>{
  if(req.method==="OPTIONS")return new Response("ok",{headers:HEADERS});
  if(req.method!=="POST")return reply({error:"method_not_allowed"},405);
  try{
    const url=Deno.env.get("SUPABASE_URL"),secret=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if(!url||!secret)return reply({error:"server_configuration_missing"},500);
    const token=(req.headers.get("Authorization")||"").replace(/^Bearer\s+/i,"").trim();
    const db=createClient(url,secret,{auth:{persistSession:false,autoRefreshToken:false}});
    const caller=await getCaller(db,token,secret);if(!caller)return reply({error:"unauthorized"},401);
    const scope=await loadScope(db,caller);
    const body=obj(await req.json());const action=String(body.action||"");
    const candidates=await allRows(db,"pilkades_operational_data","record_key,data",(q:any)=>q.eq("dataset_key","data_calon").eq("is_deleted",false));
    const candidateList=candidates.map(candidateInfo).filter((x:any)=>x.kode);
    const allowedCandidates=candidateList.filter((x:any)=>scope.candidateIds.includes(x.id));
    if(action==="session")return reply({account:{...caller,calon_id:scope.candidateId,calon_kode:scope.candidateId?code(scope.candidateId):null,calon_nama:allowedCandidates[0]?.nama||null,read_only:true}});
    if(action==="monitor_summary")return reply(await summary(db,scope));
    if(action==="monitor_activity"){
      const limit=Math.max(1,Math.min(100,Number(body.limit)||50)),offset=Math.max(0,Number(body.offset)||0);
      const audits=await allRows(db,"pilkades_team_pemenangan_audit","id,calon_id,tps_id,voter_record_key,aksi,diubah_oleh,diubah_pada",
        (q:any)=>q.in("calon_id",scope.candidateIds).order("diubah_pada",{ascending:false}));
      const page=audits.slice(offset,offset+limit);const ids=[...new Set(page.map((x:any)=>String(x.diubah_oleh)))];
      const actors=ids.length?await allRows(db,"petugas","id,nama,username,peran,mode,wilayah,status",(q:any)=>q.in("id",ids)): [];
      const byId=new Map(actors.map((x:any)=>[String(x.id),x]));
      const tps=await allRows(db,"pilkades_operational_data","record_key,data",(q:any)=>q.eq("dataset_key","daftar_tps").eq("is_deleted",false));
      const tpsById=new Map(tps.map((x:any)=>[String(x.record_key),tpsInfo(x).label]));
      return reply({total:audits.length,records:page.map((x:any)=>{const a:any=byId.get(String(x.diubah_oleh));return {event_id:String(x.id),actor:{nama:a?.nama||"Petugas",wilayah:a?.wilayah||""},action:String(x.aksi),tps_id:String(x.tps_id),changed_at:x.diubah_pada,jumlah_data:1};})});
    }
    if(action==="monitor_tps_voters"){
      const tpsId=String(body.tps_id||"");const status=String(body.status||"semua");
      if(!tpsId||!["semua","terdata","belum_terdata"].includes(status))return reply({error:"invalid_tps_or_status"},400);
      const [dpt,teams,masters]=await Promise.all([dptRows(db),teamRows(db,scope),allRows(db,"pilkades_operational_data","record_key,data",(q:any)=>q.eq("dataset_key","daftar_tps").eq("is_deleted",false))]);
      const tps=masters.map(tpsInfo).find((x:any)=>x.id===tpsId);if(!tps)return reply({error:"tps_not_found"},404);
      const choices=new Set(teams.filter((x:any)=>x.tps_id===tpsId).map((x:any)=>String(x.voter_record_key)));
      const search=String(body.search||"").trim().toLowerCase().slice(0,80);
      let rows=dpt.filter((r:any)=>String(obj(r.data).tpsId||"")===tpsId).map((r:any)=>({record_key:String(r.record_key),data:obj(r.data),status:choices.has(String(r.record_key))?"terdata":"belum_terdata"}));
      if(status!=="semua")rows=rows.filter((x:any)=>x.status===status);
      if(search)rows=rows.filter((x:any)=>String(x.data.nama||"").toLowerCase().includes(search)||String(x.data.nik||"").includes(search));
      const total=rows.length,limit=Math.max(1,Math.min(200,Number(body.limit)||100)),offset=Math.max(0,Number(body.offset)||0);
      return reply({tps:{id:tps.id,label:tps.label},status,total,limit,offset,records:rows.slice(offset,offset+limit).map((x:any,i:number)=>({nomor_urut:offset+i+1,status:x.status,data:{...x.data,nik:maskNik(x.data.nik)}}))});
    }
    if(action==="monitor_team_voters"){
      const actorId=String(body.actor_id||"").trim(),from=String(body.from_date||""),to=String(body.to_date||"");
      if(!actorId||!/^\d{4}-\d{2}-\d{2}$/.test(from)||!/^\d{4}-\d{2}-\d{2}$/.test(to)||from>to)return reply({error:"invalid_team_or_date_filter"},400);
      const [assignments,actor,teams,dpt]=await Promise.all([
        allRows(db,"pilkades_petugas_penugasan_calon","petugas_id,calon_id,tps_id,jenis_penugasan,status",(q:any)=>q.eq("petugas_id",actorId).eq("status","Aktif")),
        db.from("petugas").select("id").eq("id",actorId).maybeSingle().then((x:any)=>x.data),
        teamRows(db,scope),dptRows(db)]);
      if(!actor||!assignments.some((x:any)=>x.jenis_penugasan==="team_pemenangan"&&scope.candidateIds.includes(String(x.calon_id))))return reply({error:"team_outside_candidate_scope"},403);
      const audits=await allRows(db,"pilkades_team_pemenangan_audit","voter_record_key,diubah_pada,diubah_oleh,calon_id",
        (q:any)=>q.eq("diubah_oleh",actorId).in("calon_id",scope.candidateIds).gte("diubah_pada",from+"T00:00:00+07:00").lte("diubah_pada",to+"T23:59:59+07:00"));
      const keys=new Set(audits.map((x:any)=>String(x.voter_record_key)));
      const search=String(body.search||"").trim().toLowerCase().slice(0,80);
      const rows=teams.filter((x:any)=>keys.has(String(x.voter_record_key))&&String(x.diperbarui_oleh)===actorId)
        .map((x:any)=>({record:x,voter:dpt.find((v:any)=>String(v.record_key)===String(x.voter_record_key))}))
        .filter((x:any)=>x.voter)
        .filter((x:any)=>!search||String(obj(x.voter.data).nama||"").toLowerCase().includes(search)||String(obj(x.voter.data).nik||"").includes(search))
        .sort((a:any,b:any)=>String(b.record.diperbarui_pada).localeCompare(String(a.record.diperbarui_pada)));
      const total=rows.length,limit=Math.max(1,Math.min(200,Number(body.limit)||100)),offset=Math.max(0,Number(body.offset)||0);
      return reply({actor_id:actorId,total,limit,offset,records:rows.slice(offset,offset+limit).map((x:any,i:number)=>({nomor_urut:offset+i+1,data:{...obj(x.voter.data),nik:maskNik(obj(x.voter.data).nik)},changed_at:x.record.diperbarui_pada}))});
    }
    if(action==="monitor_candidate_voters"){
      const requested=String(body.candidate||"semua");
      const chosen=scope.admin?(requested==="semua"?scope.candidateIds:scope.candidateIds.filter((id:string)=>code(id)===requested)):scope.candidateIds;
      if(!scope.admin&&requested!=="semua"&&requested!==code(scope.candidateId||""))return reply({error:"candidate_outside_assignment"},403);
      if(!chosen.length)return reply({error:"invalid_candidate_filter"},400);
      const [teams,dpt,masters]=await Promise.all([teamRows(db,{candidateIds:chosen}),dptRows(db),allRows(db,"pilkades_operational_data","record_key,data",(q:any)=>q.eq("dataset_key","daftar_tps").eq("is_deleted",false))]);
      const tpsMap=new Map(masters.map((x:any)=>[String(x.record_key),tpsInfo(x).label]));
      const rows=teams.map((x:any)=>({x,v:dpt.find((r:any)=>String(r.record_key)===String(x.voter_record_key))}))
        .filter((z:any)=>z.v).sort((a:any,b:any)=>String(b.x.diperbarui_pada).localeCompare(String(a.x.diperbarui_pada)));
      const total=rows.length,limit=Math.max(1,Math.min(200,Number(body.limit)||100)),offset=Math.max(0,Number(body.offset)||0);
      return reply({candidate:scope.admin?requested:code(scope.candidateId||""),total,limit,offset,records:rows.slice(offset,offset+limit).map((z:any,i:number)=>({nomor_urut:offset+i+1,candidate:String(obj(z.x.data).calon||""),tps:tpsMap.get(String(z.x.tps_id))||"",data:{...obj(z.v.data),nik:maskNik(obj(z.v.data).nik)},changed_at:z.x.diperbarui_pada}))});
    }
    return reply({error:"read_only_action_not_allowed"},403);
  }catch(error){
    const message=error instanceof Error?error.message:"internal_error";
    console.error("pemantau-pemenangan-api",message);
    const status=message==="unauthorized"?401:message.includes("role_required")||message.includes("assignment")?403:500;
    return reply({error:status===403?message:"monitor_service_error"},status);
  }
});