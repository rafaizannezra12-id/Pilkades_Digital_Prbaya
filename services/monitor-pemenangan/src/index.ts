// Shared-secret deployment: this Worker is deployed together with Team Worker so both use the same MONITOR_EVENT_SECRET.
interface Statement { bind(...values:unknown[]):Statement; first<T=Record<string,unknown>>():Promise<T|null>; all<T=Record<string,unknown>>():Promise<{results:T[]}>; run():Promise<unknown>; }
interface D1 { prepare(sql:string):Statement; }
interface ServiceBinding { fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>; }
interface Env { DB:D1; IDENTITY:ServiceBinding; TEAM:ServiceBinding; MONITOR_EVENT_SECRET:string; ALLOWED_ORIGINS?:string; }
type Session={petugas_id:string;nama:string;username:string;peran:string;mode:string|null;wilayah:string|null;candidate_code:string|null};
class ApiFailure extends Error { constructor(readonly code:string,readonly status:number){super(code);} }
const enc=new TextEncoder();
const hex=(a:ArrayBuffer)=>[...new Uint8Array(a)].map(x=>x.toString(16).padStart(2,"0")).join("");
async function sign(raw:string,secret:string){const k=await crypto.subtle.importKey("raw",enc.encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);return hex(await crypto.subtle.sign("HMAC",k,enc.encode(raw)));}
async function validSig(raw:string,sig:string,secret:string){if(!secret||!/^[a-f0-9]{64}$/i.test(sig))return false;const k=await crypto.subtle.importKey("raw",enc.encode(secret),{name:"HMAC",hash:"SHA-256"},false,["verify"]);return crypto.subtle.verify("HMAC",k,Uint8Array.from(sig.match(/../g)!,x=>parseInt(x,16)),enc.encode(raw));}
function cors(req:Request,env:Env){const origin=req.headers.get("Origin")||"";const allowed=(env.ALLOWED_ORIGINS||"").split(",").map(x=>x.trim()).filter(Boolean);const h=new Headers({"Vary":"Origin","Access-Control-Allow-Headers":"authorization,content-type,x-monitor-signature","Access-Control-Allow-Methods":"POST,OPTIONS"});if(allowed.includes(origin))h.set("Access-Control-Allow-Origin",origin);return h;}
function reply(req:Request,env:Env,data:unknown,status=200){const h=cors(req,env);h.set("content-type","application/json; charset=utf-8");h.set("cache-control","no-store");const ray=req.headers.get("cf-ray");if(ray)h.set("x-cloudflare-ray",ray);return new Response(JSON.stringify(data),{status,headers:h});}
function candidateAllowed(session:Session,candidate:string){const assigned=String(session.candidate_code||"");return assigned==="semua"||assigned===candidate;}
function canReviewAllCandidates(session:Session){const role=String(session.peran||"").trim().toLowerCase();return role==="admin pusat"||role==="pemantau"||role==="pemantau pemenangan"||role==="koordinator team pemenangan"||role==="koordinator team pemantau";}
async function readSession(req:Request,env:Env):Promise<Session|null>{
 const token=(req.headers.get("authorization")||"").replace(/^Bearer\s+/i,"").trim();if(!token)return null;
 let r:Response;
 try{r=await env.IDENTITY.fetch("https://identity.internal/v1/session/check",{method:"POST",headers:{"content-type":"application/json",authorization:"Bearer "+token},body:JSON.stringify({app:"monitor"})});}
 catch(error){console.error("monitor-identity-fetch-failed",error);throw new ApiFailure("identity_service_unreachable",502);}
 if(r.status===401||r.status===403)return null;
 if(!r.ok){
  let diagnosticBody="";
  try{diagnosticBody=(await r.clone().text()).slice(0,400);}catch{}
  console.error("monitor-identity-upstream-response",{status:r.status,statusText:r.statusText,upstream:"service-binding:pilkades-pemenangan-identity",path:"/v1/session/check",body:diagnosticBody});
  throw new ApiFailure("identity_service_rejected_request",502);
 }
 let j:{valid?:boolean;account?:Session};
 try{j=await r.json() as {valid?:boolean;account?:Session};}catch(error){console.error("monitor-identity-invalid-response",error);throw new ApiFailure("identity_service_invalid_response",502);}
 return j.valid&&j.account?j.account:null;
}
export default {async fetch(req:Request,env:Env):Promise<Response>{
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers:cors(req,env)});
 if(req.method!=="POST")return reply(req,env,{error:"method_not_allowed"},405);
 const path=new URL(req.url).pathname;
 try{
  if(path==="/internal/replicate"){
   const raw=await req.text();if(!(await validSig(raw,req.headers.get("x-monitor-signature")||"",env.MONITOR_EVENT_SECRET)))return reply(req,env,{error:"unauthorized"},401);
   const event=JSON.parse(raw) as {event_id?:string;type?:string;summary?:unknown;activity?:Record<string,unknown>};
   if(!event.event_id||!event.type)return reply(req,env,{error:"invalid_event"},400);
   if(event.type==="summary.snapshot"&&event.summary&&typeof event.summary==="object"){
    await env.DB.prepare("INSERT INTO monitor_snapshots(snapshot_id,summary_json,updated_at) VALUES(1,?,unixepoch()) ON CONFLICT(snapshot_id) DO UPDATE SET summary_json=excluded.summary_json,updated_at=unixepoch()").bind(JSON.stringify(event.summary)).run();
   }else if(event.type==="activity.append"&&event.activity){
    const a=event.activity;await env.DB.prepare("INSERT OR IGNORE INTO monitor_activity(event_id,actor_name,actor_region,action,tps_id,candidate_code,changed_at) VALUES(?,?,?,?,?,?,?)").bind(event.event_id,String(a.actor_name||"Petugas"),String(a.actor_region||""),String(a.action||""),String(a.tps_id||""),String(a.candidate||""),Number(a.changed_at)||Math.floor(Date.now()/1000)).run();
   }else return reply(req,env,{error:"unsupported_event"},400);
   return reply(req,env,{success:true});
  }
  const session=await readSession(req,env);if(!session)return reply(req,env,{error:"unauthorized"},401);
  const body=await req.json() as {action?:string;limit?:number;offset?:number;tps_id?:string;status?:string;search?:string;candidate?:string};
  if(body.action==="monitor_tps_voters"){
   const tpsId=String(body.tps_id||"").trim(),limit=Math.max(1,Math.min(200,Number(body.limit)||100)),offset=Math.max(0,Math.min(100000,Number(body.offset)||0)),status=String(body.status||"semua");
   if(!tpsId||tpsId.length>300||!["semua","terdata","belum_terdata"].includes(status))return reply(req,env,{error:"invalid_tps_or_status"},400);
   const search=String(body.search||"").trim().slice(0,80);const internalBody=JSON.stringify({tps_id:tpsId,limit,offset,status,search});
   const signature=await sign(internalBody,env.MONITOR_EVENT_SECRET);
   let upstream:Response;
   try{upstream=await env.TEAM.fetch("https://team.internal/internal/monitor/voters",{method:"POST",headers:{"content-type":"application/json","x-monitor-signature":signature},body:internalBody});}
   catch(error){console.error("monitor-team-voters-fetch-failed",error);throw new ApiFailure("team_service_unreachable",502);}
   const raw=await upstream.text();
   if(!upstream.ok){console.error("monitor-team-voters-rejected",{status:upstream.status,body:raw.slice(0,300)});return reply(req,env,{error:"team_voter_data_unavailable",upstream_status:upstream.status},upstream.status>=500?503:upstream.status);}
   try{return reply(req,env,JSON.parse(raw));}catch(error){console.error("monitor-team-voters-invalid-json",error);throw new ApiFailure("team_service_invalid_response",502);}
  }
  if(body.action==="monitor_team_voters"){
   const actorId=String((body as any).actor_id||"").trim(),candidate=String(body.candidate||session.candidate_code||""),limit=Math.max(1,Math.min(200,Number(body.limit)||100)),offset=Math.max(0,Math.min(100000,Number(body.offset)||0));
   const search=String(body.search||"").trim().slice(0,80),fromDate=String((body as any).from_date||"").trim(),toDate=String((body as any).to_date||"").trim();
   if(!actorId||actorId.length>300||!["01","02","03","04","05"].includes(candidate)||(!candidateAllowed(session,candidate)&&!canReviewAllCandidates(session)))return reply(req,env,{error:"candidate_scope_forbidden"},403);
   if(!/^\\d{4}-\\d{2}-\\d{2}$/.test(fromDate)||!/^\\d{4}-\\d{2}-\\d{2}$/.test(toDate)||fromDate>toDate)return reply(req,env,{error:"invalid_team_or_date_filter"},400);
   const internalBody=JSON.stringify({actor_id:actorId,candidate,limit,offset,search,from_date:fromDate,to_date:toDate});
   const signature=await sign(internalBody,env.MONITOR_EVENT_SECRET);
   let upstream:Response;
   try{upstream=await env.TEAM.fetch("https://team.internal/internal/monitor/team-voters",{method:"POST",headers:{"content-type":"application/json","x-monitor-signature":signature},body:internalBody});}
   catch(error){console.error("monitor-team-voters-fetch-failed",error);throw new ApiFailure("team_service_unreachable",502);}
   const raw=await upstream.text();
   if(!upstream.ok){console.error("monitor-team-voters-rejected",{status:upstream.status,body:raw.slice(0,300)});return reply(req,env,{error:"team_voter_data_unavailable",upstream_status:upstream.status},upstream.status>=500?503:upstream.status);}
   try{return reply(req,env,JSON.parse(raw));}catch(error){console.error("monitor-team-voters-invalid-json",error);throw new ApiFailure("team_service_invalid_response",502);}
  }
  if(body.action==="monitor_candidate_voters"){
   const candidate=String(body.candidate||session.candidate_code||""),limit=Math.max(1,Math.min(200,Number(body.limit)||100)),offset=Math.max(0,Math.min(100000,Number(body.offset)||0));
   if(!["semua","01","02","03","04","05"].includes(candidate))return reply(req,env,{error:"invalid_candidate_filter"},400);
   if(!candidateAllowed(session,candidate)&&!canReviewAllCandidates(session))return reply(req,env,{error:"candidate_scope_forbidden"},403);
   const internalBody=JSON.stringify({candidate,limit,offset});
   const signature=await sign(internalBody,env.MONITOR_EVENT_SECRET);
   let upstream:Response;
   try{upstream=await env.TEAM.fetch("https://team.internal/internal/monitor/candidate-voters",{method:"POST",headers:{"content-type":"application/json","x-monitor-signature":signature},body:internalBody});}
   catch(error){console.error("monitor-candidate-voters-fetch-failed",error);throw new ApiFailure("team_service_unreachable",502);}
   const raw=await upstream.text();
   if(!upstream.ok){console.error("monitor-candidate-voters-rejected",{status:upstream.status,body:raw.slice(0,300)});return reply(req,env,{error:"candidate_voter_data_unavailable",upstream_status:upstream.status},upstream.status>=500?503:upstream.status);}
   try{return reply(req,env,JSON.parse(raw));}catch(error){console.error("monitor-candidate-voters-invalid-json",error);throw new ApiFailure("team_service_invalid_response",502);}
  }
  if(body.action==="monitor_summary"){
   const candidate=String(body.candidate||session.candidate_code||"");
   if(!["semua","01","02","03","04","05"].includes(candidate))return reply(req,env,{error:"invalid_candidate_filter"},400);
   // Aggregate candidate totals are read-only and may be shown across all candidates.
   // Team detail remains candidate-scoped; coordinators may review voter results for all five candidates.
   if(candidate!=="semua"&&!candidateAllowed(session,candidate))return reply(req,env,{error:"candidate_scope_forbidden"},403);
   const internalBody=JSON.stringify({candidate});
   const signature=await sign(internalBody,env.MONITOR_EVENT_SECRET);
   let upstream:Response;
   try{upstream=await env.TEAM.fetch("https://team.internal/internal/monitor/summary",{method:"POST",headers:{"content-type":"application/json","x-monitor-signature":signature},body:internalBody});}
   catch(error){console.error("monitor-live-summary-fetch-failed",error);throw new ApiFailure("team_service_unreachable",502);}
   const raw=await upstream.text();
   if(!upstream.ok){console.error("monitor-live-summary-rejected",{status:upstream.status,body:raw.slice(0,300)});throw new ApiFailure("team_summary_unavailable",upstream.status>=500?503:upstream.status);}
   let live:Record<string,unknown>;
   try{live=JSON.parse(raw) as Record<string,unknown>;}catch(error){console.error("monitor-live-summary-invalid-json",error);throw new ApiFailure("team_service_invalid_response",502);}
   const globalScope=String(session.candidate_code||"")==="semua"||["admin pusat","pemantau","pemantau pemenangan"].includes(String(session.peran||"").trim().toLowerCase());
   const accountCandidate=globalScope?"semua":String(session.candidate_code||"");
   const directoryBody=JSON.stringify({candidate:accountCandidate});
   const directorySignature=await sign(directoryBody,env.MONITOR_EVENT_SECRET);
   let directoryResponse:Response;
   try{directoryResponse=await env.IDENTITY.fetch("https://identity.internal/internal/monitor/team-accounts",{method:"POST",headers:{"content-type":"application/json","x-monitor-signature":directorySignature},body:directoryBody});}
   catch(error){console.error("monitor-team-account-directory-fetch-failed",error);throw new ApiFailure("team_account_directory_unavailable",503);}
   const directoryRaw=await directoryResponse.text();
   if(!directoryResponse.ok){console.error("monitor-team-account-directory-rejected",{status:directoryResponse.status,body:directoryRaw.slice(0,250)});throw new ApiFailure("team_account_directory_unavailable",503);}
   let directory:{petugas?:Array<Record<string,unknown>>};
   try{directory=JSON.parse(directoryRaw) as {petugas?:Array<Record<string,unknown>>};}catch(error){console.error("monitor-team-account-directory-invalid-json",error);throw new ApiFailure("team_account_directory_invalid_response",503);}
   const activityByAccount=new Map<string,Record<string,unknown>>();
   for(const item of Array.isArray(live.petugas)?live.petugas as Array<Record<string,unknown>>:[]){
    const key=String(item.id||"")+"|"+String(item.candidate||"");
    activityByAccount.set(key,item);
   }
   const petugas=(Array.isArray(directory.petugas)?directory.petugas:[]).map(account=>{
    const activity=activityByAccount.get(String(account.id||"")+"|"+String(account.candidate||""));
    return {...account,sudah_didata:Number(activity?.sudah_didata||0),jumlah_perubahan:Number(activity?.jumlah_perubahan||0),terakhir_aktivitas:activity?.terakhir_aktivitas??null};
   });
   return reply(req,env,{...live,petugas});
  }
  if(body.action==="monitor_activity"){
   const limit=Math.max(1,Math.min(100,Number(body.limit)||50)),offset=Math.max(0,Number(body.offset)||0);
   try{
    const scoped=session.candidate_code!=="semua",where=scoped?" WHERE candidate_code=?":"";
    const countQuery=env.DB.prepare("SELECT count(*) total FROM monitor_activity"+where);
    const count=await (scoped?countQuery.bind(session.candidate_code):countQuery.bind()).first<{total:number}>();
    const rowsQuery=env.DB.prepare("SELECT event_id,actor_name,actor_region,action,tps_id,changed_at FROM monitor_activity"+where+" ORDER BY changed_at DESC LIMIT ? OFFSET ?");
    const rows=await (scoped?rowsQuery.bind(session.candidate_code,limit,offset):rowsQuery.bind(limit,offset)).all<Record<string,unknown>>();
    return reply(req,env,{total:Number(count?.total||0),records:rows.results.map(x=>({event_id:x.event_id,actor:{nama:x.actor_name,wilayah:x.actor_region},action:x.action,tps_id:x.tps_id,changed_at:new Date(Number(x.changed_at)*1000).toISOString(),jumlah_data:1}))});
   }catch(error){console.error("monitor-activity-storage-read-failed",error);throw new ApiFailure("monitor_storage_unavailable",503);}
  }
  return reply(req,env,{error:"read_only_action_not_allowed"},403);
 }catch(error){
  const ray=req.headers.get("cf-ray")||undefined;
  if(error instanceof ApiFailure){console.error("monitor-api",error.code,"ray",ray||"unavailable");return reply(req,env,{error:error.code,request_id:ray},error.status);}
  console.error("monitor-api-unhandled",error,"ray",ray||"unavailable");
  return reply(req,env,{error:"monitor_internal_error",request_id:ray},500);
 }
}};
