import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};
const reply = (data: unknown, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" },
});
async function digest(value: string) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes)).map((b) => b.toString(16).padStart(2,"0")).join("");
}
Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "GET" && req.method !== "POST") return reply({ error: "Metode tidak diizinkan." },405);
  try {
    const url=Deno.env.get("SUPABASE_URL"), key=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if(!url||!key)return reply({error:"Konfigurasi server belum lengkap."},500);
    const db=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
    if(req.method==="POST"){
      const body=await req.json().catch(()=>null);
      const candidateId=String(body?.candidateId||"").trim();
      if(!candidateId||candidateId.length>128)return reply({error:"Pilihan calon tidak valid."},400);
      const {data:candidates,error:ce}=await db.from("pilkades_operational_data")
        .select("record_key,data").eq("dataset_key","data_calon").eq("is_deleted",false)
        .order("record_key",{ascending:true});
      if(ce)return reply({error:"Gagal memverifikasi daftar calon."},500);
      const targetNo=Number(candidateId.replace(/^calon-/i,""));
      const candidate=(candidates||[]).find((row,index)=>{
        const value=row.data&&typeof row.data==="object"?row.data:{};
        const number=Number(value.no||value.nomor||value.nomor_urut||index+1);
        return Number.isFinite(targetNo)&&number===targetNo;
      });
      if(!candidate)return reply({error:"Calon tidak ditemukan pada data pusat."},404);
      const forwarded=req.headers.get("x-forwarded-for")||"";
      const ip=forwarded.split(",")[0].trim()||"unknown";
      const ua=req.headers.get("user-agent")||"";
      const day=new Date().toISOString().slice(0,10);
      const secret=Deno.env.get("PILKADES_PUBLIC_VOTE_SALT")||key;
      const voterKey=await digest(secret+"|"+day+"|"+ip+"|"+ua);
      const {error}=await db.from("pilkades_public_poll_votes").insert({
        candidate_id:candidateId,vote_day:day,voter_key:voterKey
      });
      if(error?.code==="23505")return reply({error:"Pilihan dari perangkat/jaringan ini sudah tercatat hari ini."},409);
      if(error)return reply({error:"Suara belum berhasil disimpan ke pusat."},500);
    }
    const day=new Date().toISOString().slice(0,10);
    const {data:rows,error}=await db.from("pilkades_public_poll_votes")
      .select("candidate_id").eq("vote_day",day);
    if(error)return reply({error:"Gagal membaca rekap polling."},500);
    const counts:Record<string,number>={};
    for(const row of rows||[])counts[row.candidate_id]=(counts[row.candidate_id]||0)+1;
    return reply({ok:true,counts,day});
  }catch(e){
    console.error("pilkades-public-vote:",e);
    return reply({error:"Layanan polling publik sedang mengalami gangguan."},500);
  }
});
