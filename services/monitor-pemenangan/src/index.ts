interface Statement { bind(...values:unknown[]):Statement; first<T=Record<string,unknown>>():Promise<T|null>; all<T=Record<string,unknown>>():Promise<{results:T[]}>; run():Promise<unknown>; }
interface D1 { prepare(sql:string):Statement; }
interface Env { DB:D1; IDENTITY_WORKER_URL:string; MONITOR_EVENT_SECRET:string; ALLOWED_ORIGINS?:string; }
type Session={petugas_id:string;nama:string;username:string;peran:string;mode:string|null;wilayah:string|null};
const enc=new TextEncoder();
async function validSig(raw:string,sig:string,secret:string){if(!secret||!/^[a-f0-9]{64}$/i.test(sig))return false;const k=await crypto.subtle.importKey("raw",enc.encode(secret),{name:"HMAC",hash:"SHA-256"},false,["verify"]);return crypto.subtle.verify("HMAC",k,Uint8Array.from(sig.match(/../g)!,x=>parseInt(x,16)),enc.encode(raw));}
function cors(req:Request,env:Env){const origin=req.headers.get("Origin")||"";const allowed=(env.ALLOWED_ORIGINS||"").split(",").map(x=>x.trim()).filter(Boolean);const h=new Headers({"Vary":"Origin","Access-Control-Allow-Headers":"authorization,content-type,x-monitor-signature","Access-Control-Allow-Methods":"POST,OPTIONS"});if(allowed.includes(origin))h.set("Access-Control-Allow-Origin",origin);return h;}
function reply(req:Request,env:Env,data:unknown,status=200){const h=cors(req,env);h.set("content-type","application/json; charset=utf-8");h.set("cache-control","no-store");return new Response(JSON.stringify(data),{status,headers:h});}
async function readSession(req:Request,env:Env):Promise<Session|null>{const token=(req.headers.get("authorization")||"").replace(/^Bearer\s+/i,"").trim();if(!token)return null;const r=await fetch(env.IDENTITY_WORKER_URL.replace(/\/$/,"")+"/v1/session/check",{method:"POST",headers:{"content-type":"application/json",authorization:"Bearer "+token},body:JSON.stringify({app:"monitor"})});if(!r.ok)return null;const j=await r.json() as {valid?:boolean;account?:Session};return j.valid&&j.account?j.account:null;}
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
    const a=event.activity;await env.DB.prepare("INSERT OR IGNORE INTO monitor_activity(event_id,actor_name,actor_region,action,tps_id,changed_at) VALUES(?,?,?,?,?,?)").bind(event.event_id,String(a.actor_name||"Petugas"),String(a.actor_region||""),String(a.action||""),String(a.tps_id||""),Number(a.changed_at)||Math.floor(Date.now()/1000)).run();
   }else return reply(req,env,{error:"unsupported_event"},400);
   return reply(req,env,{success:true});
  }
  const session=await readSession(req,env);if(!session)return reply(req,env,{error:"unauthorized"},401);
  const body=await req.json() as {action?:string;limit?:number;offset?:number};
  if(body.action==="monitor_summary"){
   const row=await env.DB.prepare("SELECT summary_json,updated_at FROM monitor_snapshots WHERE snapshot_id=1").first<{summary_json:string;updated_at:number}>();
   return reply(req,env,row?JSON.parse(row.summary_json):{total_pemilih:0,sudah_didata:0,belum_didata:0,progres:0,tps_selesai:0,jumlah_tps:0,tps:[],calon:[],belum_memilih:0,petugas:[]});
  }
  if(body.action==="monitor_activity"){
   const limit=Math.max(1,Math.min(100,Number(body.limit)||50)),offset=Math.max(0,Number(body.offset)||0);
   const count=await env.DB.prepare("SELECT count(*) total FROM monitor_activity").first<{total:number}>();
   const rows=await env.DB.prepare("SELECT event_id,actor_name,actor_region,action,tps_id,changed_at FROM monitor_activity ORDER BY changed_at DESC LIMIT ? OFFSET ?").bind(limit,offset).all<Record<string,unknown>>();
   return reply(req,env,{total:Number(count?.total||0),records:rows.results.map(x=>({event_id:x.event_id,actor:{nama:x.actor_name,wilayah:x.actor_region},action:x.action,tps_id:x.tps_id,changed_at:new Date(Number(x.changed_at)*1000).toISOString(),jumlah_data:1}))});
  }
  return reply(req,env,{error:"read_only_action_not_allowed"},403);
 }catch(error){console.error("monitor-api",error);return reply(req,env,{error:"internal_error"},500);}
}};
