import { validateSnapshotCounts } from "./import-guard.ts";
interface Statement { bind(...values: unknown[]): Statement; first<T=Record<string,unknown>>(): Promise<T|null>; all<T=Record<string,unknown>>(): Promise<{results:T[]}>; run(): Promise<unknown>; }
interface D1 { prepare(sql:string): Statement; batch<T=unknown>(statements:Statement[]):Promise<T[]>; }
interface ServiceBinding { fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>; }
interface Env {
  DB:D1; IDENTITY:ServiceBinding; MONITOR:ServiceBinding;
  TEAM_IMPORT_SECRET:string; MONITOR_EVENT_SECRET:string; ALLOWED_ORIGINS?:string;
}
type Session={id:string;nama:string;username:string;peran:string;mode:string|null;wilayah:string|null;candidate_code:string|null};
const enc=new TextEncoder();
const hex=(a:ArrayBuffer)=>[...new Uint8Array(a)].map(x=>x.toString(16).padStart(2,"0")).join("");
async function sign(raw:string,secret:string){const k=await crypto.subtle.importKey("raw",enc.encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);return hex(await crypto.subtle.sign("HMAC",k,enc.encode(raw)));}
async function validSig(raw:string,sig:string,secret:string){if(!secret||!/^[a-f0-9]{64}$/i.test(sig))return false;const k=await crypto.subtle.importKey("raw",enc.encode(secret),{name:"HMAC",hash:"SHA-256"},false,["verify"]);return crypto.subtle.verify("HMAC",k,Uint8Array.from(sig.match(/../g)!,x=>parseInt(x,16)),enc.encode(raw));}
function cors(req:Request,env:Env){const origin=req.headers.get("Origin")||"";const allowed=(env.ALLOWED_ORIGINS||"").split(",").map(x=>x.trim()).filter(Boolean);const h=new Headers({"Vary":"Origin","Access-Control-Allow-Headers":"authorization,content-type,x-team-import-signature","Access-Control-Allow-Methods":"POST,OPTIONS"});if(allowed.includes(origin))h.set("Access-Control-Allow-Origin",origin);return h;}
function reply(req:Request,env:Env,data:unknown,status=200){const h=cors(req,env);h.set("content-type","application/json; charset=utf-8");h.set("cache-control","no-store");return new Response(JSON.stringify(data),{status,headers:h});}
async function readSession(req:Request,env:Env):Promise<Session|null>{
 const token=(req.headers.get("authorization")||"").replace(/^Bearer\s+/i,"").trim();
 if(!token)return null;
 const r=await env.IDENTITY.fetch("https://identity.internal/v1/session/check",{method:"POST",headers:{"content-type":"application/json",authorization:"Bearer "+token},body:JSON.stringify({app:"team"})});
 if(!r.ok){
  const detail=(await r.clone().text()).slice(0,200);
  console.error("team-identity-session-rejected",{status:r.status,body:detail});
  if(r.status===401||r.status===403)return null;
  throw new Error("identity_service_unavailable");
 }
 const j=await r.json() as {valid?:boolean;account?:Session};
 if(!j.valid||!j.account){console.error("team-identity-session-invalid",{valid:j.valid===true,hasAccount:!!j.account});return null;}
 return j.account;
}
export function maskNik(raw:string){if(raw.includes("*"))return raw;const d=raw.replace(/\D/g,"");if(d.length<8)return "";return d.slice(0,4)+"*".repeat(Math.max(1,d.length-8))+d.slice(-4);}
export function safeVoter(input:Record<string,unknown>){const tps=String(input.tpsId??input.tps_id??"").trim();const number=Number(input.tpsNumber??input.tps_number);if(!tps||!Number.isInteger(number)||number<1)throw new Error("tps_assignment_required");const rawGender=String(input.jenisKelamin??input.jenis_kelamin??input.jk??"").trim().toUpperCase();const jenisKelamin=["L","LAKI-LAKI","LAKI LAKI"].includes(rawGender)?"L":["P","PEREMPUAN"].includes(rawGender)?"P":"";return {nama:String(input.nama??"").slice(0,160),nik:maskNik(String(input.nik??"")),dusun:String(input.dusun??"").slice(0,120),alamat:String(input.alamat??"").slice(0,240),jenisKelamin,tpsId:tps,tpsNumber:number,tpsLabel:String(input.tpsLabel??input.tps_label??("TPS "+String(number).padStart(3,"0"))).slice(0,80)};}
async function assignedTps(env:Env,session:Session){const match=String(session.wilayah||"").trim().match(/^TPS\s*0*(\d+)$/i);const number=match?Number(match[1]):0;if(!Number.isSafeInteger(number)||number<1)return null;return env.DB.prepare("SELECT tps_id,tps_number,tps_label FROM tps_reference WHERE tps_number=?").bind(number).first<{tps_id:string;tps_number:number;tps_label:string}>();}
async function makeSummary(env:Env){
 const totals=await env.DB.prepare("SELECT count(*) total,sum(CASE WHEN json_extract(data_json,'$.jenisKelamin')='L' THEN 1 ELSE 0 END) laki,sum(CASE WHEN json_extract(data_json,'$.jenisKelamin')='P' THEN 1 ELSE 0 END) perempuan FROM voters").first<{total:number;laki:number;perempuan:number}>();
 const picked=await env.DB.prepare("SELECT count(*) total,sum(CASE WHEN EXISTS(SELECT 1 FROM team_choices c WHERE c.record_key=v.record_key) AND json_extract(v.data_json,'$.jenisKelamin')='L' THEN 1 ELSE 0 END) laki,sum(CASE WHEN EXISTS(SELECT 1 FROM team_choices c WHERE c.record_key=v.record_key) AND json_extract(v.data_json,'$.jenisKelamin')='P' THEN 1 ELSE 0 END) perempuan FROM voters v WHERE EXISTS(SELECT 1 FROM team_choices c WHERE c.record_key=v.record_key)").first<{total:number;laki:number;perempuan:number}>();
 const cand=await env.DB.prepare("SELECT candidate calon,count(*) jumlah FROM team_choices GROUP BY candidate ORDER BY candidate").all<{calon:string;jumlah:number}>();
 const candTps=await env.DB.prepare("SELECT tps_id,candidate calon,count(*) jumlah FROM team_choices GROUP BY tps_id,candidate ORDER BY tps_id,candidate").all<{tps_id:string;calon:string;jumlah:number}>();
 const tps=await env.DB.prepare(`SELECT r.tps_id,r.tps_label label,count(v.record_key) total_pemilih,
 sum(CASE WHEN c.record_key IS NOT NULL THEN 1 ELSE 0 END) sudah_didata,
 sum(CASE WHEN json_extract(v.data_json,'$.jenisKelamin')='L' THEN 1 ELSE 0 END) pemilih_l,
 sum(CASE WHEN json_extract(v.data_json,'$.jenisKelamin')='P' THEN 1 ELSE 0 END) pemilih_p,
 sum(CASE WHEN c.record_key IS NOT NULL AND json_extract(v.data_json,'$.jenisKelamin')='L' THEN 1 ELSE 0 END) terdata_l,
 sum(CASE WHEN c.record_key IS NOT NULL AND json_extract(v.data_json,'$.jenisKelamin')='P' THEN 1 ELSE 0 END) terdata_p
 FROM tps_reference r LEFT JOIN voters v ON v.tps_id=r.tps_id LEFT JOIN (SELECT record_key,1 AS is_done FROM team_choices GROUP BY record_key) c ON c.record_key=v.record_key GROUP BY r.tps_id,r.tps_label,r.tps_number ORDER BY r.tps_number`).all<Record<string,number|string>>();
 const petugas=await env.DB.prepare(`SELECT actor_id id,actor_name nama,actor_username username,actor_region wilayah,candidate,count(DISTINCT record_key) sudah_didata,count(*) jumlah_perubahan,max(changed_at) terakhir_aktivitas
 FROM team_activity GROUP BY actor_id,actor_name,actor_username,actor_region,candidate ORDER BY terakhir_aktivitas DESC LIMIT 100`).all<Record<string,unknown>>();
 const total=Number(totals?.total||0), selected=Number(picked?.total||0);
 const tpsRows=tps.results.map(x=>{const all=Number(x.total_pemilih||0),done=Number(x.sudah_didata||0);const calonCounts:Record<string,number>={"01":0,"02":0,"03":0,"04":0,"05":0};for(const row of candTps.results)if(row.tps_id===x.tps_id)calonCounts[row.calon]=Number(row.jumlah||0);return {id:x.tps_id,label:x.label,total_pemilih:all,sudah_didata:done,belum_didata:all-done,progres:all?Number((done/all*100).toFixed(1)):0,pemilih_l:Number(x.pemilih_l||0),pemilih_p:Number(x.pemilih_p||0),terdata_l:Number(x.terdata_l||0),terdata_p:Number(x.terdata_p||0),calon_counts:calonCounts};});
 const petugasRows=petugas.results.map(x=>({...x,terakhir_aktivitas:new Date(Number(x.terakhir_aktivitas||0)*1000).toISOString()}));
 const totalSelections=cand.results.reduce((sum,x)=>sum+Number(x.jumlah||0),0);
 return {total_pemilih:total,sudah_didata:selected,belum_didata:total-selected,progres:total?Number((selected/total*100).toFixed(1)):0,total_laki:Number(totals?.laki||0),total_perempuan:Number(totals?.perempuan||0),terdata_laki:Number(picked?.laki||0),terdata_perempuan:Number(picked?.perempuan||0),tps_terdata:tpsRows.filter(x=>x.sudah_didata>0).length,tps_selesai:tpsRows.filter(x=>x.progres===100).length,jumlah_tps:tpsRows.length,tps:tpsRows,calon:Array.from({length:5},(_,i)=>{const code=String(i+1).padStart(2,"0");const found=cand.results.find(x=>x.calon===code);const n=Number(found?.jumlah||0);return {calon:code,jumlah:n,persentase:totalSelections?Number((n/totalSelections*100).toFixed(1)):0};}),belum_memilih:total-selected,petugas:petugasRows};
}
async function queueMonitor(env:Env,payload:Record<string,unknown>){const eventId=crypto.randomUUID();await env.DB.prepare("INSERT INTO monitor_outbox(event_id,payload_json,available_at) VALUES(?,?,unixepoch())").bind(eventId,JSON.stringify({event_id:eventId,...payload})).run();}
async function flushMonitor(env:Env){
 const rows=await env.DB.prepare("SELECT event_id,payload_json,attempts FROM monitor_outbox WHERE delivered_at IS NULL AND available_at<=unixepoch() ORDER BY available_at LIMIT 10").all<{event_id:string;payload_json:string;attempts:number}>();
 for(const row of rows.results){
  try{
   const body=row.payload_json;
   const signature=await sign(body,env.MONITOR_EVENT_SECRET);
   const r=await env.MONITOR.fetch("https://monitor.internal/internal/replicate",{method:"POST",headers:{"content-type":"application/json","x-monitor-signature":signature},body});
   if(!r.ok){const responseBody=(await r.clone().text()).slice(0,300);console.error("team-monitor-delivery-rejected",{status:r.status,statusText:r.statusText,body:responseBody,event_id:row.event_id});throw new Error("monitor_delivery_http_"+r.status);}
   await env.DB.prepare("UPDATE monitor_outbox SET delivered_at=unixepoch() WHERE event_id=?").bind(row.event_id).run();
  }catch(error){
   console.error("team-monitor-delivery-failed",{event_id:row.event_id,attempts:row.attempts,error:error instanceof Error?error.message:String(error)});
   await env.DB.prepare("UPDATE monitor_outbox SET attempts=attempts+1,available_at=unixepoch()+min(3600,30*(attempts+1)) WHERE event_id=?").bind(row.event_id).run();
  }
 }
}
async function publishSnapshot(env:Env){const summary=await makeSummary(env);await env.DB.prepare("INSERT INTO team_summary(snapshot_id,summary_json,updated_at) VALUES(1,?,unixepoch()) ON CONFLICT(snapshot_id) DO UPDATE SET summary_json=excluded.summary_json,updated_at=unixepoch()").bind(JSON.stringify(summary)).run();await queueMonitor(env,{type:"summary.snapshot",summary});await flushMonitor(env);}
async function updateCachedSummary(env:Env,session:Session,tpsId:string,oldCandidate:string|null,newCandidate:string,isNew:boolean,previousActorId:string|null,voterGender:string){const row=await env.DB.prepare("SELECT summary_json FROM team_summary WHERE snapshot_id=1").first<{summary_json:string}>();if(!row)throw new Error("summary_snapshot_not_ready");const s=JSON.parse(row.summary_json) as Record<string,any>;if(isNew){
    if(isNew&&voterGender==="L"){s.terdata_laki=Number(s.terdata_laki||0)+1;const t=s.tps.find((x:any)=>x.id===tpsId);if(t)t.terdata_l=Number(t.terdata_l||0)+1;}
    if(isNew&&voterGender==="P"){s.terdata_perempuan=Number(s.terdata_perempuan||0)+1;const t=s.tps.find((x:any)=>x.id===tpsId);if(t)t.terdata_p=Number(t.terdata_p||0)+1;}
    s.sudah_didata=Number(s.sudah_didata||0)+1;s.belum_didata=Math.max(0,Number(s.total_pemilih||0)-s.sudah_didata);}if(oldCandidate!==newCandidate){const old=s.calon.find((x:any)=>x.calon===oldCandidate);if(old)old.jumlah=Math.max(0,Number(old.jumlah||0)-1);const next=s.calon.find((x:any)=>x.calon===newCandidate);if(next)next.jumlah=Number(next.jumlah||0)+1;}const tpsSummary=s.tps.find((x:any)=>x.id===tpsId);if(tpsSummary){if(!tpsSummary.calon_counts)tpsSummary.calon_counts={"01":0,"02":0,"03":0,"04":0,"05":0};if(oldCandidate)tpsSummary.calon_counts[oldCandidate]=Math.max(0,Number(tpsSummary.calon_counts[oldCandidate]||0)-1);tpsSummary.calon_counts[newCandidate]=Number(tpsSummary.calon_counts[newCandidate]||0)+1;}const selected=Number(s.sudah_didata||0),total=Number(s.total_pemilih||0);s.progres=total?Number((selected/total*100).toFixed(1)):0;s.belum_memilih=Math.max(0,total-selected);for(const x of s.calon)x.persentase=selected?Number((Number(x.jumlah||0)/selected*100).toFixed(1)):0;const t=s.tps.find((x:any)=>x.id===tpsId);if(t&&isNew){t.sudah_didata=Number(t.sudah_didata||0)+1;t.belum_didata=Math.max(0,Number(t.total_pemilih||0)-t.sudah_didata);t.progres=t.total_pemilih?Number((t.sudah_didata/t.total_pemilih*100).toFixed(1)):0;}s.tps_selesai=s.tps.filter((x:any)=>x.progres===100).length;s.tps_terdata=s.tps.filter((x:any)=>Number(x.sudah_didata||0)>0).length;const actor=s.petugas.find((x:any)=>x.id===session.id&&x.candidate===session.candidate_code);const now=new Date().toISOString();if(actor){actor.jumlah_perubahan=Number(actor.jumlah_perubahan||0)+1;actor.sudah_didata=Number(actor.sudah_didata||0)+((isNew||previousActorId!==session.id)?1:0);actor.terakhir_aktivitas=now;}else{s.petugas.push({id:session.id,nama:session.nama,username:session.username,wilayah:session.wilayah,candidate:session.candidate_code,sudah_didata:isNew?1:0,jumlah_perubahan:1,terakhir_aktivitas:now});}s.updated_at=now;await env.DB.prepare("UPDATE team_summary SET summary_json=?,updated_at=unixepoch() WHERE snapshot_id=1").bind(JSON.stringify(s)).run();return s;}
export default {
 async scheduled(_controller:unknown,env:Env):Promise<void>{
  try{
   const state=await env.DB.prepare("SELECT ready FROM dataset_state WHERE dataset_key=?").bind("dpt_aktif").first<{ready:number}>();
   if(Number(state?.ready||0)!==1)return;
   const existing=await env.DB.prepare("SELECT summary_json FROM team_summary WHERE snapshot_id=1").first<{summary_json:string}>();
   if(!existing){
    await publishSnapshot(env);
    return;
   }
   const cached=JSON.parse(existing.summary_json) as Record<string,any>;
   const hasTpsCounts=Array.isArray(cached.tps)&&cached.tps.every((x:any)=>x&&x.calon_counts&&typeof x.calon_counts==="object");
   const tpsCandidateTotal=hasTpsCounts?cached.tps.reduce((sum:number,x:any)=>sum+Object.values(x.calon_counts).reduce((n:number,value:any)=>n+Math.max(0,Number(value)||0),0),0): -1;
   const globalCandidateTotal=Array.isArray(cached.calon)?cached.calon.reduce((sum:number,x:any)=>sum+Math.max(0,Number(x?.jumlah)||0),0): -1;
   if(!hasTpsCounts||tpsCandidateTotal!==globalCandidateTotal||globalCandidateTotal!==Number(cached.sudah_didata||0)){
    await publishSnapshot(env);
    return;
   }
   await queueMonitor(env,{type:"summary.snapshot",summary:cached});
   await flushMonitor(env);
  }catch(error){console.error("team-monitor-scheduled-snapshot-failed",error);}
 },
 async fetch(req:Request,env:Env):Promise<Response>{
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers:cors(req,env)});
 if(req.method!=="POST")return reply(req,env,{error:"method_not_allowed"},405);
 const path=new URL(req.url).pathname;
 try{
  if(path==="/internal/import/tps"){
   const raw=await req.text();if(!(await validSig(raw,req.headers.get("x-team-import-signature")||"",env.TEAM_IMPORT_SECRET)))return reply(req,env,{error:"unauthorized"},401);
   const body=JSON.parse(raw) as {batch_id?:string;expected_voter_count?:number;expected_tps_count?:number;records?:Array<{tps_id?:string;tps_number?:number;tps_label?:string}>};
   const expectedVoters=Number(body.expected_voter_count),expectedTps=Number(body.expected_tps_count);
   if(!body.batch_id||body.batch_id.length>100||!Number.isSafeInteger(expectedVoters)||expectedVoters<1||expectedVoters>100000||!Number.isSafeInteger(expectedTps)||expectedTps<1||expectedTps>100||!Array.isArray(body.records)||body.records.length!==expectedTps)return reply(req,env,{error:"invalid_tps_batch_or_expected_counts"},400);
   const records=body.records.map(item=>({id:String(item.tps_id||"").trim(),number:Number(item.tps_number),label:String(item.tps_label||"").trim()}));
   const ids=new Set<string>(),numbers=new Set<number>();
   for(const item of records){if(!item.id||item.id.length>300||!Number.isInteger(item.number)||item.number<1||!item.label||item.label.length>80||ids.has(item.id)||numbers.has(item.number))return reply(req,env,{error:"invalid_or_duplicate_tps_record"},400);ids.add(item.id);numbers.add(item.number);}
   const acquired=await env.DB.prepare("UPDATE import_lock SET batch_id=?,lease_until=unixepoch()+900 WHERE dataset_key=? AND (lease_until<unixepoch() OR batch_id=?)").bind(body.batch_id,"dpt_aktif",body.batch_id).run() as {meta?:{changes?:number}};
   if(Number(acquired.meta?.changes||0)!==1)return reply(req,env,{error:"import_already_in_progress"},409);
   const statements:Statement[]=[
    env.DB.prepare("DELETE FROM voter_import_staging WHERE batch_id=?").bind(body.batch_id),
    env.DB.prepare("DELETE FROM tps_import_staging WHERE batch_id=?").bind(body.batch_id),
    env.DB.prepare("INSERT INTO import_batches(batch_id,received_count,completed,received_at,expected_count,expected_tps_count) VALUES(?,0,0,unixepoch(),?,?) ON CONFLICT(batch_id) DO UPDATE SET received_count=0,completed=0,received_at=unixepoch(),expected_count=excluded.expected_count,expected_tps_count=excluded.expected_tps_count").bind(body.batch_id,expectedVoters,expectedTps)
   ];
   for(const item of records)statements.push(env.DB.prepare("INSERT INTO tps_import_staging(batch_id,tps_id,tps_number,tps_label) VALUES(?,?,?,?)").bind(body.batch_id,item.id,item.number,item.label));
   await env.DB.batch(statements);
   return reply(req,env,{success:true,received:records.length,expected_voter_count:expectedVoters,expected_tps_count:expectedTps});
  }
  if(path==="/internal/import/voters"){
   const raw=await req.text();if(!(await validSig(raw,req.headers.get("x-team-import-signature")||"",env.TEAM_IMPORT_SECRET)))return reply(req,env,{error:"unauthorized"},401);
   const body=JSON.parse(raw) as {batch_id?:string;expected_count?:number;records?:Array<{record_key?:string;data?:Record<string,unknown>}>;complete?:boolean};
   const expectedCount=Number(body.expected_count);
   if(!body.batch_id||!Number.isSafeInteger(expectedCount)||expectedCount<1||expectedCount>100000||!Array.isArray(body.records)||body.records.length<1||body.records.length>250)return reply(req,env,{error:"invalid_import_batch"},400);
   const renewed=await env.DB.prepare("UPDATE import_lock SET lease_until=unixepoch()+900 WHERE dataset_key=? AND batch_id=? AND lease_until>=unixepoch()").bind("dpt_aktif",body.batch_id).run() as {meta?:{changes?:number}};
   if(Number(renewed.meta?.changes||0)!==1)return reply(req,env,{error:"import_lock_expired_or_owned_by_another_batch"},409);
   const batchMeta=await env.DB.prepare("SELECT expected_count,expected_tps_count,received_count FROM import_batches WHERE batch_id=?").bind(body.batch_id).first<{expected_count:number;expected_tps_count:number;received_count:number}>();
   if(!batchMeta||Number(batchMeta.expected_count)!==expectedCount)return reply(req,env,{error:"import_expected_count_mismatch"},409);
   const tpsRows=await env.DB.prepare("SELECT tps_id,tps_number FROM tps_import_staging WHERE batch_id=?").bind(body.batch_id).all<{tps_id:string;tps_number:number}>();
   if(tpsRows.results.length!==Number(batchMeta.expected_tps_count))return reply(req,env,{error:"staged_tps_reference_count_mismatch"},409);
   const knownTps=new Map(tpsRows.results.map(x=>[x.tps_id,Number(x.tps_number)]));
   const statements:Statement[]=[];let count=0;const seenKeys=new Set<string>();
   for(const item of body.records){const key=String(item.record_key||"").trim();if(!key||key.length>300||!item.data||seenKeys.has(key))return reply(req,env,{error:"invalid_or_duplicate_voter_record"},400);seenKeys.add(key);const data=safeVoter(item.data);if(knownTps.get(data.tpsId)!==data.tpsNumber)throw new Error("unknown_tps_reference");statements.push(env.DB.prepare("INSERT INTO voter_import_staging(batch_id,record_key,data_json,tps_id) VALUES(?,?,?,?)").bind(body.batch_id,key,JSON.stringify(data),data.tpsId));count++;}
   const receipt=env.DB.prepare("UPDATE import_batches SET received_count=received_count+?,completed=max(completed,?) WHERE batch_id=?").bind(count,body.complete?1:0,body.batch_id);
   for(let i=0;i<statements.length;i+=50)await env.DB.batch(statements.slice(i,i+50));
   await receipt.run();
   const staged=await env.DB.prepare("SELECT count(*) total FROM voter_import_staging WHERE batch_id=?").bind(body.batch_id).first<{total:number}>();
   const stagedTps=await env.DB.prepare("SELECT count(*) total FROM tps_import_staging WHERE batch_id=?").bind(body.batch_id).first<{total:number}>();
   const receiptAfter=await env.DB.prepare("SELECT received_count FROM import_batches WHERE batch_id=?").bind(body.batch_id).first<{received_count:number}>();
   const stagedCount=Number(staged?.total||0),stagedTpsCount=Number(stagedTps?.total||0),receivedCount=Number(receiptAfter?.received_count||0);
   if(stagedCount>expectedCount||receivedCount>expectedCount)return reply(req,env,{error:"import_received_more_than_expected",expected_count:expectedCount,received_count:receivedCount,staged_count:stagedCount},409);
   if(body.complete){
    const issue=validateSnapshotCounts({expectedVoters:expectedCount,receivedVoters:receivedCount,stagedVoters:stagedCount,expectedTps:Number(batchMeta.expected_tps_count),stagedTps:stagedTpsCount});
    if(issue){
     await env.DB.batch([
      env.DB.prepare("DELETE FROM voter_import_staging WHERE batch_id=?").bind(body.batch_id),
      env.DB.prepare("DELETE FROM tps_import_staging WHERE batch_id=?").bind(body.batch_id),
      env.DB.prepare("DELETE FROM import_batches WHERE batch_id=?").bind(body.batch_id),
      env.DB.prepare("UPDATE import_lock SET batch_id='',lease_until=0 WHERE dataset_key=? AND batch_id=?").bind("dpt_aktif",body.batch_id)
     ]);
     return reply(req,env,{error:"snapshot_preflight_rejected",reason:issue,expected_count:expectedCount,received_count:receivedCount,staged_count:stagedCount},409);
    }
    const swap:Statement[]=[
     env.DB.prepare("DELETE FROM team_choices WHERE record_key NOT IN (SELECT record_key FROM voter_import_staging WHERE batch_id=?)").bind(body.batch_id),
     env.DB.prepare("INSERT INTO voters(record_key,data_json,tps_id,import_batch_id,updated_at) SELECT record_key,data_json,tps_id,?,unixepoch() FROM voter_import_staging WHERE batch_id=? ON CONFLICT(record_key) DO UPDATE SET data_json=excluded.data_json,tps_id=excluded.tps_id,import_batch_id=excluded.import_batch_id,updated_at=unixepoch()").bind(body.batch_id,body.batch_id),
     env.DB.prepare("DELETE FROM voters WHERE record_key NOT IN (SELECT record_key FROM voter_import_staging WHERE batch_id=?)").bind(body.batch_id),
     env.DB.prepare("DELETE FROM tps_reference"),
     env.DB.prepare("INSERT INTO tps_reference(tps_id,tps_number,tps_label) SELECT tps_id,tps_number,tps_label FROM tps_import_staging WHERE batch_id=?").bind(body.batch_id),
     env.DB.prepare("UPDATE team_choices SET tps_id=(SELECT voters.tps_id FROM voters WHERE voters.record_key=team_choices.record_key) WHERE EXISTS (SELECT 1 FROM voters WHERE voters.record_key=team_choices.record_key)"),
     env.DB.prepare("INSERT INTO dataset_state(dataset_key,ready,updated_at) VALUES('dpt_aktif',1,unixepoch()) ON CONFLICT(dataset_key) DO UPDATE SET ready=1,updated_at=unixepoch()"),
     env.DB.prepare("DELETE FROM voter_import_staging WHERE batch_id=?").bind(body.batch_id),
     env.DB.prepare("DELETE FROM tps_import_staging WHERE batch_id=?").bind(body.batch_id),
     env.DB.prepare("DELETE FROM import_batches WHERE batch_id=?").bind(body.batch_id),
     env.DB.prepare("UPDATE import_lock SET batch_id='',lease_until=0 WHERE dataset_key=? AND batch_id=?").bind("dpt_aktif",body.batch_id)
    ];
    await env.DB.batch(swap);
    await publishSnapshot(env);
   }
   return reply(req,env,{success:true,received:count,complete:!!body.complete,expected_count:expectedCount,staged_count:stagedCount});
  }
  if(path==="/internal/import/voter-gender"){
   const raw=await req.text();if(!(await validSig(raw,req.headers.get("x-team-import-signature")||"",env.TEAM_IMPORT_SECRET)))return reply(req,env,{error:"unauthorized"},401);
   const body=JSON.parse(raw) as {records?:Array<{record_key?:string;jenisKelamin?:string}>;complete?:boolean};
   if(!Array.isArray(body.records)||body.records.length<1||body.records.length>250)return reply(req,env,{error:"invalid_gender_batch"},400);
   const seen=new Set<string>();
   const records=body.records.map(item=>{const key=String(item.record_key||"").trim();const gender=String(item.jenisKelamin||"").trim().toUpperCase();if(!key||key.length>300||seen.has(key)||!["L","P",""].includes(gender))throw new Error("invalid_or_duplicate_gender_record");seen.add(key);return {key,gender};});
   const matched=new Set<string>();
   for(let i=0;i<records.length;i+=50){
    const page=records.slice(i,i+50);
    const placeholders=page.map(()=>"?").join(",");
    const found=await env.DB.prepare("SELECT record_key FROM voters WHERE record_key IN ("+placeholders+")").bind(...page.map(x=>x.key)).all<{record_key:string}>();
    for(const row of found.results)matched.add(row.record_key);
   }
   if(matched.size!==records.length)return reply(req,env,{error:"gender_refresh_record_mismatch",expected:records.length,matched:matched.size},409);
   const statements=records.map(x=>env.DB.prepare("UPDATE voters SET data_json=json_set(data_json,'$.jenisKelamin',?),updated_at=unixepoch() WHERE record_key=?").bind(x.gender,x.key));
   for(let i=0;i<statements.length;i+=50)await env.DB.batch(statements.slice(i,i+50));
   if(body.complete)await publishSnapshot(env);
   return reply(req,env,{success:true,updated:records.length,complete:!!body.complete});
  }
  if(path==="/internal/monitor/summary"){
   const raw=await req.text();if(!(await validSig(raw,req.headers.get("x-monitor-signature")||"",env.MONITOR_EVENT_SECRET)))return reply(req,env,{error:"unauthorized"},401);
   const body=JSON.parse(raw) as {candidate?:string};
   const candidate=String(body.candidate||"semua");
   if(!["semua","01","02","03","04","05"].includes(candidate))return reply(req,env,{error:"invalid_candidate_filter"},400);
   const staffWhere=candidate==="semua"?"":" WHERE owner_candidate=?";
   // Count current saved assignments, not the append-only activity log. A record belongs
   // to the latest team_choices.actor_id, matching the Team Pemenangan app's saved dataset.
   const staffQuery=env.DB.prepare("SELECT actor_id id,owner_candidate candidate,count(DISTINCT record_key) sudah_didata,count(*) jumlah_perubahan,max(updated_at) terakhir_aktivitas FROM team_choices"+staffWhere+" GROUP BY actor_id,candidate ORDER BY terakhir_aktivitas DESC LIMIT 100");
   const staffRows=await (candidate==="semua"?staffQuery.bind():staffQuery.bind(candidate)).all<Record<string,unknown>>();
   const petugas=staffRows.results.map(x=>({...x,terakhir_aktivitas:new Date(Number(x.terakhir_aktivitas||0)*1000).toISOString()}));
   const state=await env.DB.prepare("SELECT ready FROM dataset_state WHERE dataset_key=?").bind("dpt_aktif").first<{ready:number}>();
   if(Number(state?.ready||0)!==1)return reply(req,env,{error:"dataset_not_ready"},503);
   const voters=await env.DB.prepare("SELECT record_key,tps_id,data_json FROM voters ORDER BY record_key").all<{record_key:string;tps_id:string;data_json:string}>();
   const choices=await env.DB.prepare("SELECT record_key,candidate,tps_id FROM team_choices"+(candidate==="semua"?"":" WHERE owner_candidate=?")).bind(...(candidate==="semua"?[]:[candidate])).all<{record_key:string;candidate:string;tps_id:string}>();
   const tpsRows=await env.DB.prepare("SELECT tps_id,tps_number,tps_label FROM tps_reference ORDER BY tps_number").all<{tps_id:string;tps_number:number;tps_label:string}>();
   const choicesByKey=new Map<string,Array<{candidate:string;tps_id:string}>>();
   for(const choice of choices.results){const list=choicesByKey.get(choice.record_key)||[];list.push(choice);choicesByKey.set(choice.record_key,list);}
   const totals:Record<string,number>={"01":0,"02":0,"03":0,"04":0,"05":0};
   const tps=tpsRows.results.map(t=>{
    const pool=voters.results.filter(v=>v.tps_id===t.tps_id);
    const counts:Record<string,number>={"01":0,"02":0,"03":0,"04":0,"05":0};
    let terdataL=0,terdataP=0;
    for(const v of pool){const ownedChoices=choicesByKey.get(v.record_key)||[];if(!ownedChoices.length)continue;const g=String(JSON.parse(v.data_json).jenisKelamin||"").toUpperCase();if(g==="L")terdataL++;if(g==="P")terdataP++;for(const c of ownedChoices){counts[c.candidate]=(counts[c.candidate]||0)+1;totals[c.candidate]=(totals[c.candidate]||0)+1;}}
    const unique=pool.filter(v=>choicesByKey.has(v.record_key)).length;
    const l=pool.filter(v=>String(JSON.parse(v.data_json).jenisKelamin||"").toUpperCase()==="L").length;
    const p=pool.filter(v=>String(JSON.parse(v.data_json).jenisKelamin||"").toUpperCase()==="P").length;
    return {id:t.tps_id,label:t.tps_label,total_pemilih:pool.length,sudah_didata:unique,belum_didata:Math.max(0,pool.length-unique),progres:pool.length?Number((unique*100/pool.length).toFixed(1)):0,pemilih_l:l,pemilih_p:p,terdata_l:terdataL,terdata_p:terdataP,calon_counts:counts};
   });
   const total=voters.results.length,done=choicesByKey.size;
   const allL=voters.results.filter(v=>String(JSON.parse(v.data_json).jenisKelamin||"").toUpperCase()==="L").length;
   const allP=voters.results.filter(v=>String(JSON.parse(v.data_json).jenisKelamin||"").toUpperCase()==="P").length;
   const doneKeys=new Set(choicesByKey.keys());
   const terdataL=voters.results.filter(v=>doneKeys.has(v.record_key)&&String(JSON.parse(v.data_json).jenisKelamin||"").toUpperCase()==="L").length;
   const terdataP=voters.results.filter(v=>doneKeys.has(v.record_key)&&String(JSON.parse(v.data_json).jenisKelamin||"").toUpperCase()==="P").length;
   const selectionTotal=choices.results.length;
   return reply(req,env,{candidate,total_pemilih:total,sudah_didata:done,belum_didata:Math.max(0,total-done),progres:total?Number((done*100/total).toFixed(1)):0,total_laki:allL,total_perempuan:allP,terdata_laki:terdataL,terdata_perempuan:terdataP,tps_terdata:tps.filter(x=>x.sudah_didata>0).length,tps_selesai:tps.filter(x=>x.progres===100).length,jumlah_tps:tps.length,tps,calon:Object.keys(totals).map(c=>({calon:c,jumlah:totals[c],persentase:selectionTotal?Number((totals[c]*100/selectionTotal).toFixed(1)):0})),petugas});
  }
  if(path==="/internal/monitor/candidate-voters"){
   const raw=await req.text();if(!(await validSig(raw,req.headers.get("x-monitor-signature")||"",env.MONITOR_EVENT_SECRET)))return reply(req,env,{error:"unauthorized"},401);
   const body=JSON.parse(raw) as {candidate?:string;limit?:number;offset?:number};
   const candidate=String(body.candidate||"semua"),limit=Math.max(1,Math.min(200,Number(body.limit)||100)),offset=Math.max(0,Math.min(100000,Number(body.offset)||0));
   if(!["semua","01","02","03","04","05"].includes(candidate))return reply(req,env,{error:"invalid_candidate_filter"},400);
   const where=candidate==="semua"?"":" WHERE c.owner_candidate=?";
   const countQuery=env.DB.prepare("SELECT count(*) total FROM team_choices c JOIN voters v ON v.record_key=c.record_key"+where);
   const count=await (candidate==="semua"?countQuery.bind():countQuery.bind(candidate)).first<{total:number}>();
   const rowsQuery=env.DB.prepare("SELECT c.candidate,v.data_json,c.updated_at,r.tps_label FROM team_choices c JOIN voters v ON v.record_key=c.record_key LEFT JOIN tps_reference r ON r.tps_id=c.tps_id"+where+" ORDER BY c.updated_at DESC,v.record_key LIMIT ? OFFSET ?");
   const rows=await (candidate==="semua"?rowsQuery.bind(limit,offset):rowsQuery.bind(candidate,limit,offset)).all<{candidate:string;data_json:string;updated_at:number;tps_label:string|null}>();
   return reply(req,env,{candidate,total:Number(count?.total||0),limit,offset,records:rows.results.map((row,index)=>({nomor_urut:offset+index+1,candidate:row.candidate,tps:row.tps_label||"",data:JSON.parse(row.data_json),changed_at:new Date(Number(row.updated_at)*1000).toISOString()}))});
  }
  if(path==="/internal/monitor/team-voters"){
   const raw=await req.text();if(!(await validSig(raw,req.headers.get("x-monitor-signature")||"",env.MONITOR_EVENT_SECRET)))return reply(req,env,{error:"unauthorized"},401);
   const body=JSON.parse(raw) as {actor_id?:string;candidate?:string;limit?:number;offset?:number;search?:string;from_date?:string;to_date?:string};
   const actorId=String(body.actor_id||"").trim(),candidate=String(body.candidate||""),limit=Math.max(1,Math.min(200,Number(body.limit)||100)),offset=Math.max(0,Math.min(100000,Number(body.offset)||0));
   const search=String(body.search||"").trim().slice(0,80),fromDate=String(body.from_date||""),toDate=String(body.to_date||"");
   if(!actorId||actorId.length>300||!["semua","01","02","03","04","05"].includes(candidate)||!/^\d{4}-\d{2}-\d{2}$/.test(fromDate)||!/^\d{4}-\d{2}-\d{2}$/.test(toDate)||fromDate>toDate)return reply(req,env,{error:"invalid_team_or_date_filter"},400);
   const candidateSql=candidate==="semua"?"":" AND c.owner_candidate=?";
   const where=" FROM team_choices c JOIN voters v ON v.record_key=c.record_key WHERE c.actor_id=?"+candidateSql+" AND date(c.updated_at,'unixepoch','+7 hours') BETWEEN ? AND ?";
   const pattern=search?"%"+search.replace(/[%_]/g," ")+"%":"";
   const searchSql=search?" AND v.data_json LIKE ?":"";
   const countQuery=env.DB.prepare("SELECT count(*) total"+where+searchSql);
   const countArgs=candidate==="semua"?[actorId,fromDate,toDate]:[actorId,candidate,fromDate,toDate];
   const count=await (search?countQuery.bind(...countArgs,pattern):countQuery.bind(...countArgs)).first<{total:number}>();
   const rowsQuery=env.DB.prepare("SELECT c.updated_at,v.data_json FROM team_choices c JOIN voters v ON v.record_key=c.record_key WHERE c.actor_id=?"+candidateSql+" AND date(c.updated_at,'unixepoch','+7 hours') BETWEEN ? AND ?"+searchSql+" ORDER BY c.updated_at DESC,v.record_key LIMIT ? OFFSET ?");
   const rowsArgs=candidate==="semua"?[actorId,fromDate,toDate]:[actorId,candidate,fromDate,toDate];
   const rows=await (search?rowsQuery.bind(...rowsArgs,pattern,limit,offset):rowsQuery.bind(...rowsArgs,limit,offset)).all<{updated_at:number;data_json:string}>();
   return reply(req,env,{actor_id:actorId,candidate,total:Number(count?.total||0),limit,offset,records:rows.results.map((row,index)=>({nomor_urut:offset+index+1,data:JSON.parse(row.data_json),changed_at:new Date(Number(row.updated_at)*1000).toISOString()}))});
  }
  if(path==="/internal/monitor/voters"){
   const raw=await req.text();if(!(await validSig(raw,req.headers.get("x-monitor-signature")||"",env.MONITOR_EVENT_SECRET)))return reply(req,env,{error:"unauthorized"},401);
   const body=JSON.parse(raw) as {tps_id?:string;limit?:number;offset?:number;status?:string;search?:string};
   const tpsId=String(body.tps_id||"").trim(),limit=Math.max(1,Math.min(200,Number(body.limit)||100)),offset=Math.max(0,Math.min(100000,Number(body.offset)||0)),status=String(body.status||"semua"),search=String(body.search||"").trim().slice(0,80);
   if(!tpsId||tpsId.length>300||!["semua","terdata","belum_terdata"].includes(status))return reply(req,env,{error:"invalid_tps_or_status"},400);
   const state=await env.DB.prepare("SELECT ready FROM dataset_state WHERE dataset_key=?").bind("dpt_aktif").first<{ready:number}>();
   if(Number(state?.ready||0)!==1)return reply(req,env,{error:"dataset_not_ready"},503);
   const tps=await env.DB.prepare("SELECT tps_id,tps_number,tps_label FROM tps_reference WHERE tps_id=?").bind(tpsId).first<{tps_id:string;tps_number:number;tps_label:string}>();
   if(!tps)return reply(req,env,{error:"tps_not_found"},404);
   const filterSql=status==="terdata"?" AND c.record_key IS NOT NULL":status==="belum_terdata"?" AND c.record_key IS NULL":"";
   const searchPattern=search?"%"+search.replace(/[%_]/g," ")+"%":"";
   const searchCountSql=search?" AND v.data_json LIKE ?":"";
   const searchRowsSql=search?" AND ranked.data_json LIKE ?":"";
   const countQuery=env.DB.prepare("SELECT count(*) total FROM voters v LEFT JOIN (SELECT record_key FROM team_choices GROUP BY record_key) c ON c.record_key=v.record_key WHERE v.tps_id=?"+filterSql+searchCountSql);
   const count=await (search?countQuery.bind(tpsId,searchPattern):countQuery.bind(tpsId)).first<{total:number}>();
   const rowsQuery=env.DB.prepare("WITH ranked AS (SELECT record_key,data_json,row_number() OVER (ORDER BY record_key) nomor_urut FROM voters WHERE tps_id=?), owned AS (SELECT record_key FROM team_choices GROUP BY record_key) SELECT ranked.data_json,ranked.nomor_urut,CASE WHEN c.record_key IS NULL THEN 0 ELSE 1 END AS terdata FROM ranked LEFT JOIN owned c ON c.record_key=ranked.record_key WHERE 1=1"+filterSql+searchRowsSql+" ORDER BY ranked.nomor_urut LIMIT ? OFFSET ?");
   const rows=await (search?rowsQuery.bind(tpsId,searchPattern,limit,offset):rowsQuery.bind(tpsId,limit,offset)).all<{data_json:string;nomor_urut:number;terdata:number}>();
   const records=rows.results.map(row=>({nomor_urut:Number(row.nomor_urut),status:Number(row.terdata)===1?"terdata":"belum_terdata",data:JSON.parse(row.data_json)}));
   return reply(req,env,{tps:{id:tps.tps_id,nomor:tps.tps_number,label:tps.tps_label},status,total:Number(count?.total||0),limit,offset,records});
  }
  const session=await readSession(req,env);if(!session)return reply(req,env,{error:"unauthorized"},401);
  if(path==="/v1/team/list"){
   const body=await req.json() as {dataset?:string;limit?:number;offset?:number};
   const limit=Math.max(1,Math.min(200,Number(body.limit)||100)),offset=Math.max(0,Number(body.offset)||0);
   const assigned=await assignedTps(env,session);if(!assigned)return reply(req,env,{error:"TPS penugasan akun Team Pemenangan belum valid."},403);
   if(body.dataset==="dpt_aktif"){
    const state=await env.DB.prepare("SELECT ready FROM dataset_state WHERE dataset_key=?").bind("dpt_aktif").first<{ready:number}>();if(Number(state?.ready||0)!==1)return reply(req,env,{error:"dataset_not_ready"},503);
    const count=await env.DB.prepare("SELECT count(*) total FROM voters WHERE tps_id=?").bind(assigned.tps_id).first<{total:number}>();
    const rows=await env.DB.prepare("SELECT record_key,data_json,0 version FROM voters WHERE tps_id=? ORDER BY record_key LIMIT ? OFFSET ?").bind(assigned.tps_id,limit,offset).all<{record_key:string;data_json:string;version:number}>();
    return reply(req,env,{total:Number(count?.total||0),records:rows.results.map(x=>({record_key:x.record_key,data:JSON.parse(x.data_json),version:0}))});
   }
   if(body.dataset==="team_pemenangan_data"){
    const state=await env.DB.prepare("SELECT ready FROM dataset_state WHERE dataset_key=?").bind("dpt_aktif").first<{ready:number}>();if(Number(state?.ready||0)!==1)return reply(req,env,{error:"dataset_not_ready"},503);
    const count=await env.DB.prepare("SELECT count(*) total FROM team_choices WHERE tps_id=? AND owner_candidate=?").bind(assigned.tps_id,session.candidate_code).first<{total:number}>();
    const rows=await env.DB.prepare("SELECT record_key,candidate,tps_id,version FROM team_choices WHERE tps_id=? AND owner_candidate=? ORDER BY record_key LIMIT ? OFFSET ?").bind(assigned.tps_id,session.candidate_code,limit,offset).all<{record_key:string;candidate:string;tps_id:string;version:number}>();
    return reply(req,env,{total:Number(count?.total||0),records:rows.results.map(x=>({record_key:x.record_key,data:{calon:x.candidate,simulasi:true,tpsId:x.tps_id},version:x.version}))});
   }
   return reply(req,env,{error:"dataset_not_allowed"},400);
  }
  if(path==="/v1/team/upsert"){
   const state=await env.DB.prepare("SELECT ready FROM dataset_state WHERE dataset_key=?").bind("dpt_aktif").first<{ready:number}>();if(Number(state?.ready||0)!==1)return reply(req,env,{error:"dataset_not_ready"},503);
   const assigned=await assignedTps(env,session);if(!assigned)return reply(req,env,{error:"TPS penugasan akun Team Pemenangan belum valid."},403);
   const body=await req.json() as {records?:Array<{record_key:string;expected_version:number;data:{calon:string;simulasi:boolean;tpsId:string}}>};
   if(!Array.isArray(body.records)||body.records.length!==1)return reply(req,env,{error:"one_record_per_request_required"},400);
   const saved=[] as Array<Record<string,unknown>>,conflicts=[] as Array<Record<string,unknown>>;
   for(const item of body.records){
    const key=String(item.record_key||"").trim(),candidate=String(item.data?.calon||""),expected=Number(item.expected_version);
    if(!key||!/^0[1-5]$/.test(candidate)||item.data?.simulasi!==true||!Number.isSafeInteger(expected)||expected<0)return reply(req,env,{error:"simulation_choice_required"},400);
    if(!session.candidate_code||!/^0[1-5]$/.test(session.candidate_code))return reply(req,env,{error:"candidate_assignment_required"},403);
    const voter=await env.DB.prepare("SELECT tps_id,data_json FROM voters WHERE record_key=?").bind(key).first<{tps_id:string;data_json:string}>();
    if(!voter)return reply(req,env,{error:"voter_not_found"},404);if(voter.tps_id!==assigned.tps_id)return reply(req,env,{error:"voter_outside_assigned_tps"},403);
    const current=await env.DB.prepare("SELECT version,candidate,actor_id FROM team_choices WHERE record_key=? AND owner_candidate=?").bind(key,session.candidate_code).first<{version:number;candidate:string;actor_id:string}>();
    const version=Number(current?.version||0);
    
    if(version!==expected){conflicts.push({record_key:key,expected_version:expected,current_version:version,reason:"version_conflict"});continue;}
    const next=version+1;
    const write=await env.DB.prepare(`INSERT INTO team_choices(record_key,owner_candidate,candidate,tps_id,actor_id,actor_name,version,updated_at) VALUES(?,?,?,?,?,?,?,unixepoch())
    ON CONFLICT(record_key,owner_candidate) DO UPDATE SET candidate=excluded.candidate,tps_id=excluded.tps_id,actor_id=excluded.actor_id,actor_name=excluded.actor_name,version=excluded.version,updated_at=unixepoch() WHERE team_choices.version=?`).bind(key,session.candidate_code,candidate,voter.tps_id,session.id,session.nama,next,expected).run() as {meta?:{changes?:number}};
    if(Number(write.meta?.changes||0)===0){const actual=await env.DB.prepare("SELECT version FROM team_choices WHERE record_key=? AND owner_candidate=?").bind(key,session.candidate_code).first<{version:number}>();conflicts.push({record_key:key,expected_version:expected,current_version:Number(actual?.version||0),reason:"version_conflict"});continue;}
    const eventId=crypto.randomUUID();await env.DB.prepare("INSERT INTO team_activity(event_id,actor_id,actor_name,actor_username,actor_region,action,record_key,tps_id,candidate,changed_at) VALUES(?,?,?,?,?,?,?,?,?,unixepoch())").bind(eventId,session.id,session.nama,session.username,session.wilayah,"pilihan_simulasi_diperbarui",key,voter.tps_id,session.candidate_code).run();
    await queueMonitor(env,{type:"activity.append",activity:{event_id:eventId,actor_name:session.nama,actor_region:session.wilayah,candidate:session.candidate_code,action:"pilihan_simulasi_diperbarui",tps_id:voter.tps_id,changed_at:Math.floor(Date.now()/1000)}});
    let latest:Record<string,any>;
    try{latest=await updateCachedSummary(env,session,voter.tps_id,current?.candidate??null,candidate,!current,current?.actor_id??null,String((JSON.parse(voter.data_json||"{}") as Record<string,unknown>).jenisKelamin||""));}catch{latest=await makeSummary(env);await env.DB.prepare("INSERT INTO team_summary(snapshot_id,summary_json,updated_at) VALUES(1,?,unixepoch()) ON CONFLICT(snapshot_id) DO UPDATE SET summary_json=excluded.summary_json,updated_at=unixepoch()").bind(JSON.stringify(latest)).run();}
    await queueMonitor(env,{type:"summary.snapshot",summary:latest});
    saved.push({record_key:key,version:next,is_deleted:false});
   }
   if(saved.length)await flushMonitor(env);
   return reply(req,env,{saved,conflicts,saved_count:saved.length,conflict_count:conflicts.length});
  }
  return reply(req,env,{error:"not_found"},404);
 }catch(error){console.error("team-api",error);return reply(req,env,{error:error instanceof Error?error.message:"internal_error"},500);}
}};
