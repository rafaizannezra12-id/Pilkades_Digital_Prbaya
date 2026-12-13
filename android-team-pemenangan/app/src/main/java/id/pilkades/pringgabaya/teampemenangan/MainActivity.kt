package id.pilkades.pringgabaya.teampemenangan

import android.app.Activity
import android.graphics.Color
import android.graphics.Typeface
import android.os.Bundle
import android.view.Gravity
import android.view.View
import android.widget.*
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.Locale
import java.util.concurrent.Executors

class MainActivity : Activity() {
    companion object {
        const val IDENTITY = BuildConfig.IDENTITY_API_URL
        const val DATA = BuildConfig.TEAM_API_URL
        const val NAVY = 0xFF102C59.toInt()
        const val BLUE = 0xFF3978E8.toInt()
        const val BG = 0xFFF2F5FA.toInt()
        const val INK = 0xFF24364B.toInt()
        const val MUTED = 0xFF718096.toInt()
        const val GREEN = 0xFF16845D.toInt()
        const val RED = 0xFFD9535D.toInt()
        val CANDIDATE_COLORS = intArrayOf(0xFF2878D0.toInt(),0xFF16845D.toInt(),0xFF9A62C7.toInt(),0xFFE08B27.toInt(),0xFFC64D62.toInt())
    }
    private val io = Executors.newSingleThreadExecutor()
    private var token = ""
    private var user = JSONObject()
    private val voters = mutableListOf<JSONObject>()
    private val choices = mutableMapOf<String,String>()
    private val versions = mutableMapOf<String,Long>()
    private var filter = "Semua Calon"
    private var query = ""
    private var page = 0
    private var tab = "home"
    private lateinit var body: LinearLayout
    private lateinit var header: LinearLayout

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.statusBarColor = NAVY
        window.navigationBarColor = NAVY
        token = getSharedPreferences("team_pemenangan", MODE_PRIVATE).getString("token","") ?: ""
        if (token.isBlank()) login() else verify()
    }
    private fun dp(n:Int)= (n*resources.displayMetrics.density).toInt()
    private fun label(s:String,size:Float=14f,color:Int=INK,bold:Boolean=false)=TextView(this).apply {
        text=s; textSize=size; setTextColor(color); if(bold)setTypeface(typeface,Typeface.BOLD)
    }
    private fun bg(color:Int,r:Int=14)=android.graphics.drawable.GradientDrawable().apply { setColor(color); cornerRadius=dp(r).toFloat() }
    private fun btn(s:String,color:Int=BLUE,action:()->Unit)=Button(this).apply {
        text=s; isAllCaps=false; textSize=12f; setTextColor(Color.WHITE); background=bg(color,10); setOnClickListener{action()}
    }
    private fun params(h:Int=-2)=LinearLayout.LayoutParams(-1,if(h==-2)-2 else dp(h))
    private fun post(url:String,payload:JSONObject,bearer:String):JSONObject {
        val c=URL(url).openConnection() as HttpURLConnection
        c.requestMethod="POST"; c.connectTimeout=20000; c.readTimeout=30000; c.doOutput=true
        c.setRequestProperty("Content-Type","application/json")
        if(bearer.isNotBlank()) c.setRequestProperty("Authorization","Bearer $bearer")
        c.outputStream.use{it.write(payload.toString().toByteArray(Charsets.UTF_8))}
        val stream=if(c.responseCode in 200..299)c.inputStream else c.errorStream
        val raw=stream.bufferedReader().use{it.readText()}; c.disconnect()
        val result=JSONObject(raw)
        if(result.has("error")) throw Exception(result.optString("error"))
        return result
    }
    private fun login(message:String="") {
        val page=LinearLayout(this).apply { orientation=1; gravity=Gravity.CENTER; setPadding(dp(26),dp(24),dp(26),dp(24)); setBackgroundColor(BG) }
        page.addView(label("PILKADES DIGITAL",12f,BLUE,true))
        page.addView(label("TEAM PEMENANGAN",24f,NAVY,true))
        page.addView(label("Masuk menggunakan akun Tim Pemenangan",13f,MUTED))
        val u=EditText(this).apply{hint="Username";setSingleLine();background=bg(Color.WHITE);setPadding(dp(14),dp(10),dp(14),dp(10))}
        val p=EditText(this).apply{hint="Password";inputType=129;setSingleLine();background=bg(Color.WHITE);setPadding(dp(14),dp(10),dp(14),dp(10))}
        val info=label(message,12f,RED)
        page.addView(u,params(54)); page.addView(p,LinearLayout.LayoutParams(-1,dp(54)).apply{topMargin=dp(10)})
        page.addView(info); page.addView(btn("Masuk",NAVY){
            if(u.text.isBlank()||p.text.isBlank()){info.text="Username dan password wajib diisi.";return@btn}
            info.text="Memverifikasi akun..."
            io.execute{try{
                val res=post(IDENTITY+"/v1/login",JSONObject().put("app","team").put("username",u.text.toString().trim()).put("password",p.text.toString()),"")
                token=res.getString("token");user=res.getJSONObject("account")
                if(user.optString("peran").lowercase(Locale.ROOT)!="tim pemenangan") throw Exception("Aplikasi ini khusus akun Tim Pemenangan.")
                getSharedPreferences("team_pemenangan",MODE_PRIVATE).edit().putString("token",token).apply()
                runOnUiThread{loadData()}
            }catch(e:Exception){runOnUiThread{info.text=e.message?: "Login gagal."}}}
        },LinearLayout.LayoutParams(-1,dp(50)).apply{topMargin=dp(14)})
        setContentView(page)
    }
    private fun verify(){io.execute{try{user=post(IDENTITY+"/v1/session/check",JSONObject().put("app","team"),token).getJSONObject("account");runOnUiThread{loadData()}}catch(e:Exception){token="";getSharedPreferences("team_pemenangan",MODE_PRIVATE).edit().clear().apply();runOnUiThread{login("Sesi berakhir. Silakan login kembali.")}}}}
    private fun loadData(){
        screenMessage("Memuat DPT simulasi...")
        io.execute{try{
            val all=mutableListOf<JSONObject>(); var offset=0; var total=0
            do{
                val p=post(DATA+"/v1/team/list",JSONObject().put("dataset","dpt_aktif").put("limit",500).put("offset",offset),token)
                val a=p.optJSONArray("records")?:JSONArray(); total=p.optInt("total",total)
                for(i in 0 until a.length()) all.add(a.getJSONObject(i))
                offset+=a.length()
                if(a.length()==0)break
            }while(offset<total)
            val saved=mutableMapOf<String,String>();val vers=mutableMapOf<String,Long>()
            var o=0;var t=0
            do{
                val p=post(DATA+"/v1/team/list",JSONObject().put("dataset","team_pemenangan_data").put("limit",500).put("offset",o),token)
                val a=p.optJSONArray("records")?:JSONArray();t=p.optInt("total",t)
                for(i in 0 until a.length()){val x=a.getJSONObject(i);saved[x.optString("record_key")]=x.optJSONObject("data")?.optString("calon","")?:"";vers[x.optString("record_key")]=x.optLong("version",1)}
                o+=a.length();if(a.length()==0)break
            }while(o<t)
            voters.clear();voters.addAll(all);choices.clear();choices.putAll(saved);versions.clear();versions.putAll(vers)
            runOnUiThread{showApp()}
        }catch(e:Exception){runOnUiThread{screenMessage("Gagal memuat data: ${e.message}",true)}}}
    }
    private fun screenMessage(s:String,error:Boolean=false){val l=LinearLayout(this).apply{orientation=1;gravity=Gravity.CENTER;setPadding(dp(24),dp(24),dp(24),dp(24));setBackgroundColor(BG)};l.addView(label("APLIKASI TEAM PEMENANGAN",20f,NAVY,true));l.addView(ProgressBar(this));l.addView(label(s,13f,if(error)RED else MUTED));if(error)l.addView(btn("Coba lagi"){loadData()});setContentView(l)}
    private fun showApp(){
        val root=LinearLayout(this).apply{orientation=1;setBackgroundColor(BG)}
        header=LinearLayout(this).apply{orientation=1;setPadding(dp(18),dp(14),dp(18),dp(14));setBackgroundColor(NAVY)}
        header.addView(label("PILKADES DIGITAL",10f,0xFFB9D2FF.toInt(),true))
        header.addView(label("APLIKASI TEAM PEMENANGAN",18f,Color.WHITE,true))
        header.addView(label(user.optString("nama","Tim Pemenangan"),12f,0xFFE0E9F8.toInt()))
        header.addView(label("PENUGASAN: ${user.optString("wilayah","Belum ditetapkan")}",11f,0xFFB9D2FF.toInt(),true))
        val actions=LinearLayout(this).apply{orientation=0}
        actions.addView(btn("Tutup aplikasi",0xFF52647D.toInt()){finishAffinity()},LinearLayout.LayoutParams(0,dp(42),1f))
        actions.addView(btn("Keluar",RED){logout()},LinearLayout.LayoutParams(0,dp(42),1f).apply{leftMargin=dp(8)})
        header.addView(actions,LinearLayout.LayoutParams(-1,-2).apply{topMargin=dp(10)})
        root.addView(header)
        val scroll=ScrollView(this);body=LinearLayout(this).apply{orientation=1;setPadding(dp(14),dp(14),dp(14),dp(14))}
        scroll.addView(body);root.addView(scroll,LinearLayout.LayoutParams(-1,0,1f))
        val nav=LinearLayout(this).apply{setBackgroundColor(Color.WHITE);gravity=Gravity.CENTER}
        listOf("home" to "Beranda","pendataan" to "Pendataan","hasil" to "Hasil Pendataan").forEach{(k,t)->
            nav.addView(TextView(this).apply{text=t;gravity=Gravity.CENTER;textSize=12f;setTextColor(if(tab==k)BLUE else MUTED);setPadding(dp(4),dp(14),dp(4),dp(14));setOnClickListener{tab=k;render()}},LinearLayout.LayoutParams(0,dp(54),1f))
        }
        root.addView(nav);setContentView(root);render()
    }
    private fun logout(){
        val oldToken=token
        if(oldToken.isNotBlank())io.execute{try{post(IDENTITY+"/v1/logout",JSONObject(),oldToken)}catch(_:Exception){}}
        getSharedPreferences("team_pemenangan",MODE_PRIVATE).edit().clear().apply()
        token=""
        user=JSONObject()
        voters.clear();choices.clear();versions.clear()
        filter="Semua Calon";query="";tab="home"
        login("Anda telah keluar. Silakan login kembali.")
    }
    private fun render(){body.removeAllViews();when(tab){"home"->home(); "pendataan"->pendataan();else->hasil()}}
    private fun home(){
        body.addView(label("Beranda",22f,NAVY,true))
        body.addView(label("Ringkasan pendataan simulasi",13f,MUTED))
        val total=voters.size;val selected=choices.values.count{it.isNotBlank()}
        summary("TOTAL DATA DPT",total.toString());summary("SUDAH DIPILIH",selected.toString());summary("BELUM MEMILIH",(total-selected).toString())
        body.addView(btn("Buka Pendataan"){tab="pendataan";render()})
    }
    private fun summary(title:String,value:String){val c=card();c.addView(label(title,10f,MUTED,true));c.addView(label(value,28f,NAVY,true));body.addView(c,LinearLayout.LayoutParams(-1,-2).apply{topMargin=dp(9)})}
    private fun card()=LinearLayout(this).apply{orientation=1;setPadding(dp(14),dp(12),dp(14),dp(12));background=bg(Color.WHITE);elevation=dp(2).toFloat()}
    private fun pendataan(){
        body.addView(label("Pendataan Pemilih",22f,NAVY,true))
        body.addView(label("${voters.size} data pemilih dari DPT pusat (simulasi)",12f,MUTED))
        val search=EditText(this).apply{hint="Cari nama atau NIK";setSingleLine();setText(query);background=bg(Color.WHITE);setPadding(dp(12),dp(8),dp(12),dp(8))}
        search.addTextChangedListener(object:android.text.TextWatcher{override fun beforeTextChanged(s:CharSequence?,st:Int,c:Int,a:Int){};override fun onTextChanged(s:CharSequence?,st:Int,b:Int,c:Int){query=s?.toString().orEmpty();page=0;renderRows()};override fun afterTextChanged(e:android.text.Editable?) {}})
        body.addView(search,LinearLayout.LayoutParams(-1,dp(48)).apply{topMargin=dp(10)})
        val spinner=Spinner(this)
        val opts=listOf("Semua Calon","Calon 01","Calon 02","Calon 03","Calon 04","Calon 05","Belum memilih")
        spinner.adapter=ArrayAdapter(this,android.R.layout.simple_spinner_dropdown_item,opts.map{f->if(f=="Semua Calon")f else if(f=="Belum memilih")"$f (${choices.values.count{it.isBlank()}})" else "$f (${choices.values.count{it==f.takeLast(2)}})"})
        spinner.setSelection(opts.indexOf(filter).coerceAtLeast(0));spinner.onItemSelectedListener=object:AdapterView.OnItemSelectedListener{override fun onNothingSelected(p:AdapterView<*>?){};override fun onItemSelected(p:AdapterView<*>?,v:View?,pos:Int,id:Long){if(filter!=opts[pos]){filter=opts[pos];page=0;renderRows()}}}
        body.addView(spinner,LinearLayout.LayoutParams(-1,dp(48)).apply{topMargin=dp(8)})
        val count=label("",14f,NAVY,true);count.tag="count";body.addView(count)
        val rows=LinearLayout(this).apply{orientation=1;tag="voterRows"};body.addView(rows)
        renderRows()
    }
    private fun renderRows(){
        val rows=body.findViewWithTag<LinearLayout>("voterRows")?:return;rows.removeAllViews()
        val q=query.trim().lowercase(Locale.ROOT);val digits=q.filter{it.isDigit()}
        val shown=voters.filter{r->val d=r.optJSONObject("data")?:JSONObject();val name=d.optString("nama").lowercase(Locale.ROOT);val nik=d.optString("nik").filter{it.isDigit()};val ch=choices[r.optString("record_key")].orEmpty();(q.isBlank()||name.contains(q)||(digits.isNotBlank()&&nik.contains(digits)))&&(filter=="Semua Calon"||(filter=="Belum memilih"&&ch.isBlank())||(filter.startsWith("Calon")&&ch==filter.takeLast(2)))}
        val visibleCount=minOf(shown.size,(page+1)*50)
        (body.findViewWithTag<TextView>("count"))?.text="Menampilkan ${visibleCount} dari ${shown.size} pemilih"
        if(shown.isEmpty()){rows.addView(label("Data tidak ditemukan.",13f,MUTED));return}
        shown.take(visibleCount).forEach{row->
            val d=row.optJSONObject("data")?:JSONObject();val key=row.optString("record_key")
            val serial=(voters.indexOf(row)+1).coerceAtLeast(1)
            val item=card();item.addView(label("${String.format(Locale.ROOT,"%03d",serial)} • ${d.optString("nama","Tanpa nama")}",15f,NAVY,true))
            item.addView(label("${mask(d.optString("nik"))} • ${d.optString("dusun",d.optString("alamat",""))}",11f,MUTED))
            val line=LinearLayout(this).apply{orientation=0;gravity=Gravity.CENTER}
            for(i in 1..5){val code=String.format(Locale.ROOT,"%02d",i);val selected=choices[key]==code
                val b=btn(code,if(selected)CANDIDATE_COLORS[i-1] else 0xFFE6EBF2.toInt()){saveChoice(row,code)}
                if(!selected)b.setTextColor(INK)
                line.addView(b,LinearLayout.LayoutParams(0,dp(42),1f).apply{if(i>1)leftMargin=dp(4)})
            }
            item.addView(line,LinearLayout.LayoutParams(-1,-2).apply{topMargin=dp(10)})
            rows.addView(item,LinearLayout.LayoutParams(-1,-2).apply{bottomMargin=dp(9)})
        }
        if(visibleCount<shown.size)rows.addView(btn("Muat 50 data berikutnya",NAVY){page++;renderRows()})
    }
    private fun saveChoice(row:JSONObject,candidate:String){
        val key=row.optString("record_key");if(key.isBlank())return
        val old=choices[key];val version=versions[key]?:0L
        val tpsId=(row.optJSONObject("data")?:JSONObject()).optString("tpsId","").trim()
        if(tpsId.isBlank()){Toast.makeText(this,"Data pemilih belum memiliki penugasan TPS yang valid.",Toast.LENGTH_LONG).show();return}
        val data=JSONObject().put("calon",candidate).put("simulasi",true).put("tpsId",tpsId)
        Toast.makeText(this,"Menyimpan pilihan...",Toast.LENGTH_SHORT).show()
        io.execute{try{
            val result=post(DATA+"/v1/team/upsert",JSONObject().put("records",JSONArray().put(JSONObject().put("record_key",key).put("expected_version",version).put("data",data))),token)
            if(result.optInt("conflict_count")>0)throw Exception("Data berubah di perangkat lain. Muat ulang.")
            val saved=result.optJSONArray("saved")?.optJSONObject(0)?:throw Exception("Penyimpanan belum terverifikasi.")
            choices[key]=candidate;versions[key]=saved.optLong("version",version+1)
            runOnUiThread{render();Toast.makeText(this,"Pilihan Calon $candidate tersimpan.",Toast.LENGTH_SHORT).show()}
        }catch(e:Exception){runOnUiThread{Toast.makeText(this,e.message?: "Gagal menyimpan.",Toast.LENGTH_LONG).show();loadData()}}}
    }
    private fun hasil(){
        body.setPadding(dp(10),dp(9),dp(10),dp(8))
        body.addView(label("Hasil Pendataan",19f,NAVY,true))
        body.addView(label(user.optString("wilayah","Penugasan TPS"),10f,MUTED))
        val total=voters.size
        val counts=(1..5).map{i->choices.values.count{it==String.format(Locale.ROOT,"%02d",i)}}
        val picked=counts.sum()
        val summaryRow=LinearLayout(this).apply{orientation=0;gravity=Gravity.CENTER;weightSum=3f}
        listOf("TOTAL" to total,"DIPILIH" to picked,"BELUM" to (total-picked)).forEach{(title,value)->
            val c=LinearLayout(this).apply{orientation=1;gravity=Gravity.CENTER;setPadding(dp(5),dp(7),dp(5),dp(7));background=bg(Color.WHITE,10)}
            c.addView(label(title,9f,MUTED,true))
            c.addView(label(value.toString(),20f,NAVY,true))
            summaryRow.addView(c,LinearLayout.LayoutParams(0,dp(55),1f).apply{leftMargin=dp(3);rightMargin=dp(3)})
        }
        body.addView(summaryRow,params(61))
        counts.forEachIndexed{i,n->
            val pct=if(total>0)n*100/total else 0
            val row=LinearLayout(this).apply{orientation=0;gravity=Gravity.CENTER_VERTICAL;setPadding(dp(10),dp(5),dp(10),dp(5));background=bg(Color.WHITE,9)}
            row.addView(label(String.format(Locale.ROOT,"%02d",i+1),12f,CANDIDATE_COLORS[i],true),LinearLayout.LayoutParams(dp(38),-2))
            val middle=LinearLayout(this).apply{orientation=1}
            middle.addView(label("$n pemilih",11f,NAVY,true))
            val bar=ProgressBar(this,null,android.R.attr.progressBarStyleHorizontal).apply{max=100;progress=pct}
            middle.addView(bar,LinearLayout.LayoutParams(-1,dp(7)).apply{topMargin=dp(3)})
            row.addView(middle,LinearLayout.LayoutParams(0,-2,1f))
            row.addView(label("$pct%",11f,MUTED,true),LinearLayout.LayoutParams(dp(44),-2))
            body.addView(row,LinearLayout.LayoutParams(-1,dp(48)).apply{topMargin=dp(5)})
        }
    }
    private fun mask(raw:String):String{if(raw.contains("*"))return raw;val d=raw.filter{it.isDigit()};return if(d.length<8)d else d.take(4)+"*".repeat((d.length-8).coerceAtLeast(1))+d.takeLast(4)}
}
