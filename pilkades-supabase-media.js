(function(w){
  "use strict";
  if(w.PilkadesSupabaseMedia)return;
  const endpoint="https://ynvxmbxkxqsrwtnrdyhp.supabase.co/functions/v1/pilkades-media-storage";
  const key="sb_publishable_08YHRSUcnnksORSL-mluzw_MfAtrxJE";
  async function request(operation,path,body,mime){
    const token=sessionStorage.getItem("pilkades_session_token")||"";
    if(!token)throw new Error("Sesi petugas tidak tersedia.");
    const headers={"apikey":key,"Authorization":"Bearer "+token,"x-operation":operation,"x-object-path":path};
    if(mime)headers["Content-Type"]=mime;
    const response=await fetch(endpoint,{method:"POST",headers,body:body||undefined,cache:"no-store"});
    const result=await response.json().catch(()=>({}));
    if(!response.ok||result.error)throw new Error(result.error||"Operasi media pusat gagal.");
    return result;
  }
  async function upload(path,file){
    if(!(file instanceof Blob))throw new Error("File media tidak valid.");
    return request("upload",path,file,file.type||"application/octet-stream");
  }
  async function signedUrl(path){return (await request("sign",path)).url;}
  async function download(path){
    const url=await signedUrl(path);
    const r=await fetch(url,{cache:"no-store"});
    if(!r.ok)throw new Error("Media tidak dapat diunduh dari penyimpanan pusat.");
    return r.blob();
  }
  async function remove(path){return request("delete",path);}
  w.PilkadesSupabaseMedia=Object.freeze({upload:upload,signedUrl:signedUrl,download:download,remove:remove});
})(window);
