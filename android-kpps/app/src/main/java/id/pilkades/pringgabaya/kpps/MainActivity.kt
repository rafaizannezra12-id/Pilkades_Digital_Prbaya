package id.pilkades.pringgabaya.kpps

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.text.input.KeyboardType
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

private const val BASE = "https://ynvxmbxkxqsrwtnrdyhp.supabase.co"
private const val KEY = "sb_publishable_08YHRSUcnnksORSL-mluzw_MfAtrxJE"
private const val LOGIN = "$BASE/functions/v1/login-username"
private const val SYNC = "$BASE/functions/v1/pilkades-data-sync"
private val Navy = Color(0xFF10243A)
private val Blue = Color(0xFF2463EB)
private val Pale = Color(0xFFF3F6FA)
private val Ink = Color(0xFF172337)
private val Muted = Color(0xFF718096)
private val Green = Color(0xFF15966A)
private val Orange = Color(0xFFF59E0B)

private data class Session(val token:String,val name:String,val role:String,val tps:String,val tpsId:String,val dusun:String)
private data class Voter(val key:String,val dataset:String,val version:Int,val data:JSONObject) {
    val name get() = data.optString("nama",data.optString("namaPemilih","Tanpa nama"))
    val nik get() = data.optString("nik",data.optString("NIK",""))
    val hadir get() = data.optString("absensi") == "Hadir"
}
private object Api {
    private suspend fun post(url:String, body:JSONObject, token:String?=null):JSONObject = withContext(Dispatchers.IO) {
        val c=URL(url).openConnection() as HttpURLConnection
        try {
            c.requestMethod="POST"; c.connectTimeout=20000; c.readTimeout=30000; c.doOutput=true
            c.setRequestProperty("Content-Type","application/json"); c.setRequestProperty("apikey",KEY)
            if(token!=null)c.setRequestProperty("Authorization","Bearer "+token)
            c.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
            val stream=if(c.responseCode in 200..299)c.inputStream else c.errorStream
            val raw=stream?.bufferedReader()?.use{it.readText()}.orEmpty()
            val json=if(raw.isBlank())JSONObject() else JSONObject(raw)
            if(c.responseCode !in 200..299 || json.has("error")) throw IllegalStateException(json.optString("error","Koneksi ke server gagal."))
            json
        } finally { c.disconnect() }
    }
    suspend fun login(user:String,pass:String):Session {
        val r=post(LOGIN,JSONObject().put("action","login").put("username",user).put("password",pass))
        val token=r.optString("token"); val p=r.optJSONObject("petugas") ?: error("Data akun tidak diterima.")
        if(p.optString("mode").lowercase()!="kpps" && !p.optString("peran").lowercase().contains("kpps")) {
            post(LOGIN,JSONObject().put("action","logout"),token); error("Akun ini bukan akun KPPS.")
        }
        val a=post(SYNC,JSONObject().put("action","assignment"),token).optJSONObject("assignment") ?: error("Penugasan TPS tidak tersedia.")
        val t=a.optJSONObject("tps") ?: error("TPS penugasan tidak valid.")
        return Session(token,p.optString("nama","Petugas KPPS"),p.optString("peran"),t.optString("label",t.optString("nomor","TPS")),t.optString("id"),t.optString("dusun",t.optString("namaDusun","Wilayah TPS")))
    }
    suspend fun voters(s:Session):List<Voter> {
        val out=mutableListOf<Voter>()
        for(ds in listOf("dpt_aktif","dptb")) {
            var offset=0; var total=0
            do {
                val r=post(SYNC,JSONObject().put("action","list").put("dataset",ds).put("limit",500).put("offset",offset),s.token)
                val arr=r.optJSONArray("records") ?: JSONArray(); total=r.optInt("total",arr.length())
                for(i in 0 until arr.length()) {
                    val row=arr.optJSONObject(i) ?: continue; val d=row.optJSONObject("data") ?: JSONObject()
                    if(d.optString("tpsId")==s.tpsId) out.add(Voter(row.optString("record_key"),ds,row.optInt("version"),JSONObject(d.toString())))
                }
                offset+=arr.length()
            } while(offset<total && offset>0)
        }
        return out.sortedBy{it.name.lowercase()}
    }
    suspend fun mark(s:Session,v:Voter,hadir:Boolean) {
        val next=JSONObject(v.data.toString()).put("absensi",if(hadir)"Hadir" else "")
        val records=JSONArray().put(JSONObject().put("record_key",v.key).put("expected_version",v.version).put("data",next))
        val r=post(SYNC,JSONObject().put("action","upsert").put("dataset",v.dataset).put("records",records),s.token)
        if(r.optInt("conflict_count")>0) error("Data berubah di perangkat lain. Muat ulang data.")
    }
    suspend fun logout(s:Session){post(LOGIN,JSONObject().put("action","logout"),s.token)}
}

class MainActivity:ComponentActivity(){
    override fun onCreate(savedInstanceState:Bundle?){super.onCreate(savedInstanceState);window.statusBarColor=android.graphics.Color.rgb(16,36,58);window.navigationBarColor=android.graphics.Color.rgb(16,36,58);setContent{App()}}
}
@Composable private fun App(){
    var session by remember{mutableStateOf<Session?>(null)}
    var rows by remember{mutableStateOf<List<Voter>>(emptyList())}
    var busy by remember{mutableStateOf(false)}
    var message by remember{mutableStateOf("")}
    var tab by remember{mutableIntStateOf(0)}
    var search by remember{mutableStateOf("")}
    val scope= rememberCoroutineScope()
    MaterialTheme(colorScheme=lightColorScheme(primary=Blue,background=Pale,surface=Color.White,onSurface=Ink)){
        val s=session
        if(s==null) Login(busy,message){u,p->scope.launch{busy=true;message="";try{val x=Api.login(u.trim(),p);rows=Api.voters(x);session=x;tab=0}catch(e:Exception){message=e.message?:"Login gagal."};busy=false}}
        else {
            val hadir=rows.count{it.hadir}; val shown=rows.filter{search.isBlank()||it.name.contains(search,true)||it.nik.contains(search,true)}
            Scaffold(containerColor=Pale,bottomBar={NavigationBar(containerColor=Color.White){
                NavigationBarItem(tab==0,{tab=0},{Icon(Icons.Default.Home,null)},label={Text("Beranda")})
                NavigationBarItem(tab==1,{tab=1},{Icon(Icons.Default.People,null)},label={Text("Pemilih")})
                NavigationBarItem(tab==2,{tab=2},{Icon(Icons.Default.Assessment,null)},label={Text("Rekap")})
            }}){pad->Column(Modifier.fillMaxSize().padding(pad)){
                Row(Modifier.fillMaxWidth().background(Navy).padding(16.dp),verticalAlignment=Alignment.CenterVertically){
                    Column(Modifier.weight(1f)){Text("SI-PILKADES",color=Color.White,fontWeight=FontWeight.Bold,letterSpacing=1.sp);Text(s.tps+" • "+s.dusun,color=Color(0xFFC7D5E5),fontSize=12.sp,maxLines=1,overflow=TextOverflow.Ellipsis)}
                    IconButton(onClick={scope.launch{busy=true;try{Api.logout(s)}catch(_:Exception){};session=null;rows=emptyList();message="";busy=false}}){Icon(Icons.Default.Logout,"Keluar",tint=Color.White)}
                }
                when(tab){
                    0->Home(s,rows.size,hadir,busy,message,{tab=1},{scope.launch{refresh(s,{rows=it},{message=it},{busy=it})}})
                    1->Column(Modifier.fillMaxSize().padding(horizontal=15.dp)){
                        Spacer(Modifier.height(15.dp));Text("Daftar Hadir Pemilih",fontSize=22.sp,fontWeight=FontWeight.ExtraBold)
                        Text("Cari nama atau NIK, lalu tandai kehadiran.",fontSize=12.sp,color=Muted)
                        Spacer(Modifier.height(10.dp));OutlinedTextField(search,{search=it},modifier=Modifier.fillMaxWidth(),singleLine=true,leadingIcon={Icon(Icons.Default.Search,null)},placeholder={Text("Cari nama / NIK")},shape=RoundedCornerShape(14.dp))
                        if(message.isNotBlank())Text(message,color=Color.Red,fontSize=12.sp)
                        if(busy)LinearProgressIndicator(Modifier.fillMaxWidth())
                        Text(shown.size.toString()+" pemilih ditampilkan",fontSize=11.sp,color=Muted,modifier=Modifier.padding(vertical=8.dp))
                        LazyColumn(verticalArrangement=Arrangement.spacedBy(8.dp),contentPadding=PaddingValues(bottom=14.dp)){
                            items(shown,key={it.dataset+it.key}){v->Card(shape=RoundedCornerShape(15.dp),colors=CardDefaults.cardColors(containerColor=Color.White)){
                                Row(Modifier.fillMaxWidth().padding(12.dp),verticalAlignment=Alignment.CenterVertically){
                                    Icon(if(v.hadir)Icons.Default.CheckCircle else Icons.Default.Person,null,tint=if(v.hadir)Green else Muted,modifier=Modifier.size(28.dp))
                                    Spacer(Modifier.width(10.dp));Column(Modifier.weight(1f)){
                                        Text(v.name,fontWeight=FontWeight.Bold,fontSize=13.sp);Text(if(v.nik.isBlank())"NIK tidak tersedia" else v.nik,fontSize=10.sp,color=Muted)
                                        Text(if(v.hadir)"Sudah hadir" else "Belum hadir",fontSize=10.sp,color=if(v.hadir)Green else Orange)
                                    }
                                    Button(enabled=!busy,onClick={scope.launch{busy=true;message="";try{Api.mark(s,v,!v.hadir);rows=Api.voters(s)}catch(e:Exception){message=e.message?:"Gagal menyimpan."};busy=false}},shape=RoundedCornerShape(10.dp),contentPadding=PaddingValues(horizontal=10.dp)){Text(if(v.hadir)"Batal" else "Hadir",fontSize=11.sp)}
                                }
                            }}
                        }
                    }
                    else->Summary(s,rows.size,hadir,busy,message,{scope.launch{refresh(s,{rows=it},{message=it},{busy=it})}})
                }
            }}
        }
    }
}
private suspend fun refresh(s:Session,onRows:(List<Voter>)->Unit,onError:(String)->Unit,onBusy:(Boolean)->Unit){onBusy(true);try{onRows(Api.voters(s));onError("")}catch(e:Exception){onError(e.message?:"Gagal memuat data.")};onBusy(false)}
@Composable private fun Login(busy:Boolean,error:String,onLogin:(String,String)->Unit){
    var user by remember{mutableStateOf("")};var pass by remember{mutableStateOf("")}
    Box(Modifier.fillMaxSize().background(Navy),contentAlignment=Alignment.Center){Column(Modifier.fillMaxWidth().padding(24.dp),horizontalAlignment=Alignment.CenterHorizontally){
        Icon(Icons.Default.HowToVote,null,tint=Color.White,modifier=Modifier.size(58.dp));Spacer(Modifier.height(12.dp))
        Text("PILKADES",color=Color.White,fontSize=27.sp,fontWeight=FontWeight.ExtraBold,letterSpacing=2.sp);Text("PRINGGABAYA 2026–2027",color=Color(0xFFB9C9DD),fontSize=12.sp)
        Spacer(Modifier.height(26.dp));Card(shape=RoundedCornerShape(24.dp),colors=CardDefaults.cardColors(containerColor=Color.White)){
            Column(Modifier.padding(21.dp)){Text("Masuk Petugas KPPS",fontSize=21.sp,fontWeight=FontWeight.Bold);Text("Gunakan akun dari Panitia.",fontSize=12.sp,color=Muted);Spacer(Modifier.height(18.dp))
                OutlinedTextField(user,{user=it},modifier=Modifier.fillMaxWidth(),singleLine=true,label={Text("Username")})
                Spacer(Modifier.height(10.dp));OutlinedTextField(pass,{pass=it},modifier=Modifier.fillMaxWidth(),singleLine=true,label={Text("Password")},visualTransformation=PasswordVisualTransformation(),keyboardOptions=KeyboardOptions(keyboardType=KeyboardType.Password))
                if(error.isNotBlank())Text(error,color=Color(0xFFB42318),fontSize=12.sp,modifier=Modifier.padding(top=8.dp))
                Spacer(Modifier.height(18.dp));Button(onClick={onLogin(user,pass)},enabled=!busy&&user.isNotBlank()&&pass.isNotBlank(),modifier=Modifier.fillMaxWidth().height(50.dp),shape=RoundedCornerShape(13.dp)){if(busy)CircularProgressIndicator(Modifier.size(20.dp),color=Color.White)else Text("MASUK APLIKASI",fontWeight=FontWeight.Bold)}
            }
        };Spacer(Modifier.height(16.dp));Text("DATA TERSIMPAN TERPUSAT • SUPABASE",color=Color(0xFFB9C9DD),fontSize=10.sp,letterSpacing=1.sp)
    }}
}
@Composable private fun Home(s:Session,total:Int,present:Int,busy:Boolean,error:String,open:()->Unit,refresh:()->Unit){
    val pct=if(total==0)0 else present*100/total
    LazyColumn(contentPadding=PaddingValues(17.dp),verticalArrangement=Arrangement.spacedBy(13.dp)){
        item{Text("Selamat bertugas,",color=Muted,fontSize=13.sp);Text(s.name,fontSize=25.sp,fontWeight=FontWeight.ExtraBold);Text(s.role,color=Muted,fontSize=12.sp)}
        item{Card(shape=RoundedCornerShape(22.dp),colors=CardDefaults.cardColors(containerColor=Navy)){Column(Modifier.fillMaxWidth().padding(20.dp)){Text("LOKASI PENUGASAN",color=Color(0xFF9FB5CE),fontSize=10.sp,letterSpacing=1.4.sp);Text(s.tps,color=Color.White,fontSize=30.sp,fontWeight=FontWeight.ExtraBold);Text(s.dusun,color=Color(0xFFD2DCE8),fontSize=13.sp);Spacer(Modifier.height(10.dp));Text("✓ Penugasan diverifikasi dari server",color=Color(0xFFB9EBD5),fontSize=11.sp)}}}
        item{Row(horizontalArrangement=Arrangement.spacedBy(10.dp)){Metric("TOTAL PEMILIH",total.toString(),Icons.Default.Groups,Modifier.weight(1f));Metric("SUDAH HADIR",present.toString(),Icons.Default.HowToReg,Modifier.weight(1f),Green)}}
        item{Card(shape=RoundedCornerShape(18.dp),colors=CardDefaults.cardColors(containerColor=Color.White)){Column(Modifier.padding(17.dp)){Row(Modifier.fillMaxWidth(),horizontalArrangement=Arrangement.SpaceBetween){Text("Progres kehadiran",fontWeight=FontWeight.Bold);Text(pct.toString()+"%",color=Blue,fontWeight=FontWeight.Bold)};Spacer(Modifier.height(9.dp));LinearProgressIndicator(progress={if(total==0)0f else present.toFloat()/total},modifier=Modifier.fillMaxWidth().height(9.dp),color=Green);Spacer(Modifier.height(7.dp));Text((total-present).coerceAtLeast(0).toString()+" pemilih belum tercatat hadir",fontSize=12.sp,color=Muted)}}}
        item{Button(onClick=open,modifier=Modifier.fillMaxWidth().height(52.dp),shape=RoundedCornerShape(14.dp)){Icon(Icons.Default.FactCheck,null);Spacer(Modifier.width(8.dp));Text("BUKA DAFTAR HADIR",fontWeight=FontWeight.Bold)}}
        item{OutlinedButton(onClick=refresh,enabled=!busy,modifier=Modifier.fillMaxWidth()){Icon(Icons.Default.Refresh,null);Spacer(Modifier.width(6.dp));Text(if(busy)"Memuat..." else "Perbarui data dari server")};if(error.isNotBlank())Text(error,color=Color.Red,fontSize=12.sp)}
    }
}
@Composable private fun Metric(label:String,value:String,icon:androidx.compose.ui.graphics.vector.ImageVector,modifier:Modifier,tint:Color=Blue){
    Card(modifier,shape=RoundedCornerShape(17.dp),colors=CardDefaults.cardColors(containerColor=Color.White)){Column(Modifier.padding(14.dp)){Icon(icon,null,tint=tint,modifier=Modifier.size(22.dp));Spacer(Modifier.height(10.dp));Text(value,fontSize=27.sp,fontWeight=FontWeight.ExtraBold);Text(label,fontSize=9.sp,color=Muted,fontWeight=FontWeight.Bold)}}
}
@Composable private fun Summary(s:Session,total:Int,present:Int,busy:Boolean,error:String,refresh:()->Unit){
    val absent=(total-present).coerceAtLeast(0);val pct=if(total==0)0 else present*100/total
    LazyColumn(contentPadding=PaddingValues(18.dp),verticalArrangement=Arrangement.spacedBy(13.dp)){
        item{Text("Rekapitulasi TPS",fontSize=23.sp,fontWeight=FontWeight.ExtraBold);Text(s.tps+" • "+s.dusun,fontSize=12.sp,color=Muted)}
        item{Card(shape=RoundedCornerShape(22.dp),colors=CardDefaults.cardColors(containerColor=Navy)){Column(Modifier.fillMaxWidth().padding(21.dp)){Text("PERSENTASE KEHADIRAN",color=Color(0xFFB6C8DC),fontSize=10.sp);Text(pct.toString()+"%",color=Color.White,fontSize=42.sp,fontWeight=FontWeight.ExtraBold);LinearProgressIndicator(progress={if(total==0)0f else present.toFloat()/total},modifier=Modifier.fillMaxWidth().height(9.dp),color=Color(0xFF6EE7B7))}}}
        item{Row(horizontalArrangement=Arrangement.spacedBy(10.dp)){Metric("TOTAL DPT",total.toString(),Icons.Default.Groups,Modifier.weight(1f));Metric("HADIR",present.toString(),Icons.Default.HowToReg,Modifier.weight(1f),Green)}}
        item{Metric("BELUM HADIR",absent.toString(),Icons.Default.PendingActions,Modifier.fillMaxWidth(),Orange)}
        item{OutlinedButton(onClick=refresh,enabled=!busy,modifier=Modifier.fillMaxWidth()){Icon(Icons.Default.Refresh,null);Spacer(Modifier.width(7.dp));Text(if(busy)"Memuat..." else "Perbarui rekap")};if(error.isNotBlank())Text(error,color=Color.Red,fontSize=12.sp)}
        item{Text("Rekap dihitung dari DPT aktif dan DPTb pada TPS penugasan.",fontSize=11.sp,color=Muted)}
    }
}
