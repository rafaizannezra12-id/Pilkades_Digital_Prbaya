import { createClient } from "npm:@supabase/supabase-js@2";
import { verifyPetugasToken } from "../_shared/petugas-token.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-operation, x-object-path, x-file-name",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const roles = new Set(["admin pusat","admin"]);
const reply = (data: unknown, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" },
});
Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ error: "Metode tidak diizinkan." }, 405);
  try {
    const url = Deno.env.get("SUPABASE_URL"), key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!url || !key) return reply({ error: "Konfigurasi server belum lengkap." }, 500);
    const token = (req.headers.get("Authorization") || "").replace(/^Bearer\\s+/i,"").trim();
    const identity = await verifyPetugasToken(token, key);
    if (!identity) return reply({ error: "Token login tidak valid atau telah kedaluwarsa. Silakan login kembali." }, 401);
    const db = createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
    const {data:user,error:ue}=await db.from("petugas").select("id,peran,mode,status").eq("id",identity.sub).maybeSingle();
    if(ue || !user || String(user.status||"").toLowerCase()!=="aktif") return reply({error:"Akun tidak aktif."},401);
    const operation=req.headers.get("x-operation")||"";
    const path=(req.headers.get("x-object-path")||"").trim().replace(/^\/+|\/+$/g,"");
    const role=String(user.peran||"").trim().toLowerCase().replace(/\s+/g," ");
    const isAdmin=roles.has(role);
    const isCalon=String(user.mode||"").trim().toLowerCase()==="calon" || ["calon","calon kepala desa","calon kades"].includes(role);
    const isCalonPhotoRead=operation==="sign" && /^calon\/[^/]+\/foto-[^/]+\.(jpg|jpeg|png|webp)$/i.test(path);
    if(!isAdmin && !(isCalon && isCalonPhotoRead)) return reply({error:"Akses media hanya untuk Admin/Panitia; akun Calon hanya dapat membaca foto calon."},403);
    if(!path || path.length>500 || path.split("/").some(x=>!x || x==="." || x==="..")) return reply({error:"Lokasi file tidak valid."},400);
    const bucket=db.storage.from("pilkades-media");
    if(operation==="upload"){
      const mime=req.headers.get("Content-Type")||"application/octet-stream";
      const allowed=new Set(["image/jpeg","image/png","image/webp","application/pdf","application/vnd.openxmlformats-officedocument.wordprocessingml.document","application/vnd.openxmlformats-officedocument.presentationml.presentation"]);
      if(!allowed.has(mime)) return reply({error:"Format media tidak diizinkan."},415);
      const bytes=await req.arrayBuffer();
      if(bytes.byteLength<1 || bytes.byteLength>15728640) return reply({error:"Ukuran file harus 1 byte sampai 15 MB."},413);
      const {error}=await bucket.upload(path,bytes,{upsert:true,contentType:mime});
      if(error) return reply({error:"Gagal menyimpan media ke penyimpanan pusat."},500);
    } else if(operation==="delete"){
      const {error}=await bucket.remove([path]);
      if(error) return reply({error:"Gagal menghapus media pusat."},500);
    } else if(operation!=="sign"){
      return reply({error:"Operasi media tidak dikenal."},400);
    }
    if(operation==="delete") return reply({deleted:true});
    const {data:signed,error}=await bucket.createSignedUrl(path,600);
    if(error || !signed?.signedUrl) return reply({error:"Gagal membuat tautan media."},500);
    return reply({url:signed.signedUrl,path});
  } catch (e) {
    console.error("pilkades-media-storage:",e);
    return reply({error:"Terjadi kesalahan layanan media."},500);
  }
});
