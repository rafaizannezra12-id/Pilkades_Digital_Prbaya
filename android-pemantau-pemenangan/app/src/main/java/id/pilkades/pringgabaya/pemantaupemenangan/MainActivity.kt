package id.pilkades.pringgabaya.pemantaupemenangan

import android.app.Activity
import android.app.DatePickerDialog
import android.graphics.Color
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Typeface
import android.os.Bundle
import android.view.Gravity
import android.view.View
import android.widget.*
import org.json.JSONArray
import org.json.JSONObject
import java.net.URL
import java.net.InetAddress
import java.net.UnknownHostException
import java.util.concurrent.TimeUnit
import okhttp3.Dns
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.dnsoverhttps.DnsOverHttps
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.Executors

class MainActivity : Activity() {
    companion object {
        const val IDENTITY = BuildConfig.IDENTITY_API_URL
        const val DATA = BuildConfig.MONITOR_API_URL
        const val NAVY = 0xFF102C59.toInt(); const val BLUE = 0xFF3978E8.toInt()
        const val BG = 0xFFF2F5FA.toInt(); const val INK = 0xFF24364B.toInt()
        const val MUTED = 0xFF718096.toInt(); const val GREEN = 0xFF16845D.toInt()
        const val RED = 0xFFD9535D.toInt()
    }
    private val io = Executors.newSingleThreadExecutor()
    // Resolve API hosts through encrypted DNS, bypassing incorrect DNS answers from some Wi-Fi routers.
    private val secureDns: Dns by lazy {
        val cloudflareBootstrap = object : Dns {
            override fun lookup(hostname: String): List<InetAddress> =
                if (hostname.equals("cloudflare-dns.com", ignoreCase = true))
                    listOf(InetAddress.getByName("1.1.1.1"), InetAddress.getByName("1.0.0.1"))
                else throw UnknownHostException(hostname)
        }
        val cloudflareClient = OkHttpClient.Builder()
            .dns(cloudflareBootstrap)
            .build()
        val cloudflareDns = DnsOverHttps.Builder()
            .client(cloudflareClient)
            .url("https://cloudflare-dns.com/dns-query".toHttpUrl())
            .includeIPv6(false)
            .build()

        val googleBootstrap = object : Dns {
            override fun lookup(hostname: String): List<InetAddress> =
                if (hostname.equals("dns.google", ignoreCase = true))
                    listOf(InetAddress.getByName("8.8.8.8"), InetAddress.getByName("8.8.4.4"))
                else throw UnknownHostException(hostname)
        }
        val googleClient = OkHttpClient.Builder()
            .dns(googleBootstrap)
            .build()
        val googleDns = DnsOverHttps.Builder()
            .client(googleClient)
            .url("https://dns.google/dns-query".toHttpUrl())
            .includeIPv6(false)
            .build()

        object : Dns {
            override fun lookup(hostname: String): List<InetAddress> {
                try {
                    return cloudflareDns.lookup(hostname)
                } catch (_: Exception) {
                    try {
                        return googleDns.lookup(hostname)
                    } catch (second: Exception) {
                        throw UnknownHostException("DNS aman gagal menemukan alamat server: " + hostname).apply {
                            initCause(second)
                        }
                    }
                }
            }
        }
    }
    private val httpClient: OkHttpClient by lazy {
        OkHttpClient.Builder()
            .dns(secureDns)
            .connectTimeout(20, TimeUnit.SECONDS)
            .readTimeout(30, TimeUnit.SECONDS)
            .callTimeout(45, TimeUnit.SECONDS)
            .build()
    }
    private var token = ""; private var user = JSONObject(); private var tab = "home"
    private val candidatePhotoCache = mutableMapOf<String,Bitmap>()
    private var summary = JSONObject(); private var activityRows = JSONArray(); private var activityLoadError = ""; private var activityDate = ""
    private var selectedTps = JSONObject(); private var selectedPetugas = JSONObject(); private var teamVoterRows = JSONArray(); private var teamVoterTotal = 0; private var teamVoterOffset = 0; private var teamSearch = ""; private var teamSearchDraft = ""; private var teamFromDate = ""; private var teamToDate = ""; private var teamLoading = false; private var teamError = ""; private var voterRows = JSONArray(); private var voterOffset = 0; private var voterTotal = 0; private var voterFilter = "semua"; private var voterSearch = ""; private var voterSearchDraft = ""; private var voterLoading = false; private var voterError = ""
    private var reviewRows = JSONArray(); private var reviewTotal = 0; private var reviewOffset = 0; private var reviewCandidate = "semua"; private var reviewLoading = false; private var reviewError = ""
    private lateinit var body: LinearLayout

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.statusBarColor = NAVY; window.navigationBarColor = NAVY
        token = getSharedPreferences("pemantau_pemenangan", MODE_PRIVATE).getString("token", "") ?: ""
        if (token.isBlank()) login() else verify()
    }
    private fun dp(n:Int)=(n*resources.displayMetrics.density).toInt()
    private fun label(s:String,size:Float=14f,color:Int=INK,bold:Boolean=false)=TextView(this).apply { text=s; textSize=size; setTextColor(color); if(bold)setTypeface(typeface,Typeface.BOLD); setPadding(0,dp(3),0,dp(3)) }
    private fun bg(color:Int,r:Int=14)=android.graphics.drawable.GradientDrawable().apply { setColor(color); cornerRadius=dp(r).toFloat() }
    private fun button(s:String,color:Int=BLUE,action:()->Unit)=Button(this).apply { text=s; isAllCaps=false; textSize=12f; setTextColor(Color.WHITE); background=bg(color,10); setOnClickListener{action()} }
    private fun post(url:String,payload:JSONObject,bearer:String):JSONObject {
        val parsed=try{URL(url.trim().trimEnd('/'))}catch(_:Exception){throw Exception("Alamat layanan tidak valid.")}
        if(parsed.protocol!="https" || parsed.host.isBlank()) throw Exception("Alamat layanan harus menggunakan HTTPS dan host yang valid.")
        val mediaType="application/json; charset=utf-8".toMediaType()
        val request=Request.Builder()
            .url(parsed)
            .post(payload.toString().toRequestBody(mediaType))
            .header("User-Agent","Pilkades-Pemantau-Pemenangan-Android/1.0")
            .header("Accept","application/json")
            .apply { if(BuildConfig.SUPABASE_ANON_KEY.isNotBlank()) header("apikey",BuildConfig.SUPABASE_ANON_KEY) }
            .apply { if(bearer.isNotBlank()) header("Authorization","Bearer $bearer") }
            .build()
        httpClient.newCall(request).execute().use { response ->
            val raw=response.body?.string()?.trim().orEmpty()
            if(!response.isSuccessful) {
                if(response.code==429) {
                    val retry=response.header("Retry-After")?.toLongOrNull()
                    val wait=retry?.let { if(it>=60) " sekitar "+((it+59)/60)+" menit" else " "+it+" detik" } ?: ""
                    throw Exception("Terlalu banyak percobaan login. Coba lagi"+wait+".")
                }
                val detail=try{JSONObject(raw).optString("error").ifBlank{raw.take(180)}}catch(_:Exception){raw.take(180)}
                throw Exception("Layanan menolak permintaan (HTTP " + response.code + "): " + detail.ifBlank{"tanpa keterangan"})
            }
            if(raw.isBlank()) throw Exception("Layanan mengirim jawaban kosong (HTTP " + response.code + ").")
            val result=try{JSONObject(raw)}catch(_:Exception){throw Exception("Jawaban layanan bukan JSON yang valid (HTTP " + response.code + ").")}
            if(result.has("error")) throw Exception(result.optString("error"))
            return result
        }
    }
    private fun networkMessage(e:Exception):String {
        return when(e) {
            is java.net.UnknownHostException -> "DNS tidak dapat menemukan alamat Cloudflare. Periksa DNS/jaringan Wi-Fi, lalu coba lagi."
            is java.net.SocketTimeoutException -> "Koneksi ke Cloudflare melewati batas waktu. Coba lagi saat jaringan Wi-Fi stabil."
            is java.net.ConnectException -> "Tidak berhasil membuka koneksi HTTPS ke Cloudflare. Periksa akses jaringan Wi-Fi."
            is javax.net.ssl.SSLException -> "Koneksi aman HTTPS ke Cloudflare gagal: ${e.message ?: "SSL"}"
            is java.io.IOException -> "Koneksi ke server gagal: ${e.message ?: "periksa jaringan Wi-Fi"}"
            else -> e.message ?: "Terjadi kesalahan komunikasi dengan layanan."
        }
    }
    private fun login(message:String="") {
        val page=LinearLayout(this).apply { orientation=1; gravity=Gravity.CENTER; setPadding(dp(26),dp(24),dp(26),dp(24)); setBackgroundColor(BG) }
        page.addView(label("PILKADES DIGITAL",12f,BLUE,true)); page.addView(label("PEMANTAU PEMENANGAN",23f,NAVY,true))
        page.addView(label("Login Admin Pusat, Calon Kepala Desa, Pemantau Calon, atau Koordinator",12f,MUTED))
        val u=EditText(this).apply{hint="Username";setSingleLine();background=bg(Color.WHITE);setPadding(dp(14),dp(10),dp(14),dp(10))}
        val p=EditText(this).apply{
            hint="Password"
            inputType=129
            setSingleLine()
            background=null
            setPadding(dp(8),dp(10),dp(8),dp(10))
            contentDescription="Password"
        }
        val passwordRow=LinearLayout(this).apply{
            orientation=LinearLayout.HORIZONTAL
            gravity=Gravity.CENTER_VERTICAL
            background=bg(Color.WHITE)
            setPadding(dp(10),0,dp(12),0)
            addView(p,LinearLayout.LayoutParams(0,-1,1f))
        }
        val passwordToggle=TextView(this).apply{
            text="Lihat"
            textSize=12f
            setTextColor(BLUE)
            gravity=Gravity.CENTER
            contentDescription="Tampilkan password"
            setPadding(dp(10),dp(10),dp(4),dp(10))
            setOnClickListener{
                val show=p.transformationMethod !is android.text.method.HideReturnsTransformationMethod
                p.transformationMethod=if(show) android.text.method.HideReturnsTransformationMethod.getInstance()
                    else android.text.method.PasswordTransformationMethod.getInstance()
                text=if(show) "Tutup" else "Lihat"
                contentDescription=if(show) "Sembunyikan password" else "Tampilkan password"
                p.setSelection(p.text.length)
            }
        }
        passwordRow.addView(passwordToggle,LinearLayout.LayoutParams(-2,-1))
        val info=label(message,12f,RED); page.addView(u,LinearLayout.LayoutParams(-1,dp(52)))
        page.addView(passwordRow,LinearLayout.LayoutParams(-1,dp(52)).apply{topMargin=dp(9)}); page.addView(info)
        lateinit var loginButton: Button
        fun attemptLogin(takeover:Boolean){
            if(u.text.isBlank()||p.text.isBlank()){info.text="Username dan password wajib diisi.";return}
            loginButton.isEnabled=false
            info.text=if(takeover) "Memulihkan sesi perangkat lama..." else "Memverifikasi akun..."
            val username=u.text.toString().trim()
            val password=p.text.toString()
            io.execute{try{
                val payload=JSONObject().put("username",username).put("password",password).put("app","monitor").put("takeover",takeover)
                val res=post(IDENTITY.trimEnd('/')+"/v1/login",payload,"")
                token=res.getString("token")
                val candidate=res.getJSONObject("account")
                requireMonitorRole(candidate);user=candidate
                getSharedPreferences("pemantau_pemenangan",MODE_PRIVATE).edit().putString("token",token).apply()
                runOnUiThread{loadData()}
            }catch(e:Exception){runOnUiThread{
                loginButton.isEnabled=true
                if(!takeover && (e.message ?: "").contains("account_active_on_another_device")){
                    android.app.AlertDialog.Builder(this)
                        .setTitle("Pulihkan sesi akun?")
                        .setMessage("Server masih menyimpan sesi perangkat lama. Jika perangkat lama memang sudah tidak digunakan, pilih LANJUTKAN. Sesi lama akan dicabut dan akun dipindahkan ke perangkat ini.")
                        .setNegativeButton("Batal",null)
                        .setPositiveButton("Lanjutkan"){_,_->attemptLogin(true)}
                        .show()
                }else{
                    info.text=networkMessage(e)
                }
            }}}
        }
        loginButton = button("Masuk",NAVY){attemptLogin(false)}
        page.addView(loginButton,LinearLayout.LayoutParams(-1,dp(50)).apply{topMargin=dp(12)})
        setContentView(page)
    }
    private fun requireMonitorRole(p:JSONObject) {
        val role=p.optString("peran").trim().lowercase(Locale.ROOT)
        val mode=p.optString("mode").trim().lowercase(Locale.ROOT)
        if(!(role=="admin pusat" || role=="calon kepala desa" || (role=="koordinator team pemenangan" || role=="koordinator team pemantau") || role=="pemantau calon" || role=="pemantau" || role=="pemantau pemenangan" || mode=="pemantau-pemenangan"))
            throw Exception("Aplikasi ini khusus akun Pemantau Pemenangan.")
    }
    private fun verify(){io.execute{try{user=post(IDENTITY.trimEnd('/')+"/v1/session/check",JSONObject().put("app","monitor"),token).getJSONObject("account");requireMonitorRole(user);runOnUiThread{loadData()}}catch(e:Exception){clearSession();runOnUiThread{login("Sesi berakhir atau akun tidak memiliki akses pemantau.")}}}}
    private fun clearSession(){val oldToken=token;if(oldToken.isNotBlank())io.execute{try{post(IDENTITY.trimEnd('/')+"/v1/logout",JSONObject(),oldToken)}catch(_:Exception){}};token="";getSharedPreferences("pemantau_pemenangan",MODE_PRIVATE).edit().clear().apply()}
    // User-initiated logout must be confirmed by the identity server before the app
    // returns to the login screen. This prevents a discarded local token leaving the
    // server-side single-device session active when the app is immediately closed.
    private fun logoutAndLogin(){
        val oldToken=token
        if(oldToken.isBlank()){
            clearSession(); user=JSONObject(); summary=JSONObject(); activityRows=JSONArray()
            login("Anda telah keluar."); return
        }
        io.execute {
            try {
                post(IDENTITY.trimEnd('/')+"/v1/logout",JSONObject(),oldToken)
                runOnUiThread {
                    token=""
                    getSharedPreferences("pemantau_pemenangan",MODE_PRIVATE).edit().clear().apply()
                    user=JSONObject(); summary=JSONObject(); activityRows=JSONArray()
                    login("Anda telah keluar.")
                }
            } catch(e:Exception) {
                runOnUiThread {
                    Toast.makeText(this,"Logout ke server belum berhasil: "+(e.message ?: "koneksi gagal")+". Token tetap disimpan; coba lagi.",Toast.LENGTH_LONG).show()
                }
            }
        }
    }
    private fun loadData(){
        message("Memuat ringkasan pemantauan...")
        io.execute{
            try{
                // Ringkasan adalah data utama dashboard. Tampilkan segera setelah berhasil,
                // jangan sembunyikan hanya karena endpoint riwayat sedang bermasalah.
                summary=post(DATA,JSONObject().put("action","monitor_summary").put("candidate","semua"),token)
                activityLoadError=""
                runOnUiThread{showApp()}
                try{
                    val response=post(DATA,JSONObject().put("action","monitor_activity").put("limit",100).put("offset",0),token)
                    activityRows=response.optJSONArray("records")?:JSONArray()
                }catch(activityError:Exception){
                    activityLoadError=networkMessage(activityError)
                }
                runOnUiThread{if(tab=="riwayat")render()}
            }catch(e:Exception){
                runOnUiThread{message("Gagal memuat ringkasan: ${networkMessage(e)}",true)}
            }
        }
    }
    private fun message(s:String,error:Boolean=false){val l=LinearLayout(this).apply{orientation=1;gravity=Gravity.CENTER;setPadding(dp(24),dp(24),dp(24),dp(24));setBackgroundColor(BG)};l.addView(label("APLIKASI PEMANTAU PEMENANGAN",19f,NAVY,true));l.addView(ProgressBar(this));l.addView(label(s,13f,if(error)RED else MUTED));if(error)l.addView(button("Coba lagi"){loadData()});setContentView(l)}
    private fun showApp(){
        val root=LinearLayout(this).apply{orientation=1;setBackgroundColor(BG)}
        val header=LinearLayout(this).apply{orientation=1;setPadding(dp(17),dp(13),dp(17),dp(13));setBackgroundColor(NAVY)}
        header.addView(label("PILKADES DIGITAL",10f,0xFFB9D2FF.toInt(),true));header.addView(label("PEMANTAU PEMENANGAN",18f,Color.WHITE,true))
        header.addView(label("${user.optString("nama")} • ${user.optString("peran")}",11f,0xFFE0E9F8.toInt()))
        header.addView(label("CAKUPAN: ${user.optString("candidate_code").let { if(it=="semua"||it.isBlank()) "SELURUH CALON" else "CALON "+it }} • SELURUH TPS  |  READ-ONLY",10f,0xFFB9D2FF.toInt(),true))
        val headerActions=LinearLayout(this).apply{orientation=0;gravity=Gravity.CENTER_VERTICAL}
        val reload=button("Muat Ulang Data"){loadData()};headerActions.addView(reload,LinearLayout.LayoutParams(0,dp(34),1f).apply{rightMargin=dp(6)})
        val logout=button("Keluar",RED){logoutAndLogin()};logout.textSize=10f;logout.setPadding(dp(7),0,dp(7),0);headerActions.addView(logout,LinearLayout.LayoutParams(-2,dp(34)))
        header.addView(headerActions)
        root.addView(header)
        val scroll=ScrollView(this);scroll.isFillViewport=true;body=LinearLayout(this).apply{orientation=1;setPadding(if(tab=="riwayat")dp(5) else dp(13),if(tab=="riwayat")dp(5) else dp(13),if(tab=="riwayat")dp(5) else dp(13),if(tab=="riwayat")dp(5) else dp(13))};scroll.addView(body)
        root.addView(scroll,LinearLayout.LayoutParams(-1,0,1f))
        val nav=LinearLayout(this).apply{setBackgroundColor(Color.WHITE);gravity=Gravity.CENTER}
        listOf("home" to "Beranda","tps" to "TPS","petugas" to "Petugas","riwayat" to "Rekap Hasil","hasil" to "Hasil").forEach{(k,t)->
            nav.addView(TextView(this).apply{text=t;gravity=Gravity.CENTER;textSize=10f;setTextColor(if(tab==k)Color.WHITE else MUTED);setBackgroundColor(if(tab==k)BLUE else Color.TRANSPARENT);setPadding(dp(2),dp(10),dp(2),dp(10));setOnClickListener{tab=k;if(k=="petugas")loadData() else render()}},LinearLayout.LayoutParams(0,dp(52),1f))
        }
        root.addView(nav);setContentView(root);render()
    }
    private fun card()=LinearLayout(this).apply{orientation=1;setPadding(dp(13),dp(11),dp(13),dp(11));background=bg(Color.WHITE);elevation=dp(1).toFloat()}
    private fun addCard(title:String,value:String,sub:String=""){val c=card();c.addView(label(title,10f,MUTED,true));c.addView(label(value,25f,NAVY,true));if(sub.isNotBlank())c.addView(label(sub,10f,MUTED));body.addView(c,LinearLayout.LayoutParams(-1,-2).apply{bottomMargin=dp(8)})}
    private fun render(){body.removeAllViews();when(tab){"home"->home();"tps"->tps();"tps_detail"->tpsDetail();"petugas"->petugas();"team_detail"->teamDetail();"riwayat"->riwayat();"review"->review();else->hasil()}}
    private fun home(){
        body.addView(label("Beranda Pemantauan",21f,NAVY,true));body.addView(label("Ringkasan pekerjaan Team Pemenangan • seluruh TPS",11f,MUTED))
        addCard("TOTAL PEMILIH",summary.optInt("total_pemilih").toString(),"L: ${summary.optInt("total_laki")} • P: ${summary.optInt("total_perempuan")}")
        addCard("PEMILIH LAKI-LAKI",summary.optInt("total_laki").toString())
        addCard("PEMILIH PEREMPUAN",summary.optInt("total_perempuan").toString())
        addCard("HASIL PENDATAAN","Terdata: ${summary.optInt("sudah_didata")} • Belum: ${summary.optInt("belum_didata")}","L: ${summary.optInt("terdata_laki")} • P: ${summary.optInt("terdata_perempuan")}")
        addCard("PROGRES KESELURUHAN","%.1f%%".format(Locale.ROOT,summary.optDouble("progres")))
        addCard("TPS TERDATA","${summary.optInt("tps_terdata")} / ${summary.optInt("jumlah_tps")}","TPS yang sudah memiliki minimal satu hasil pendataan")
        body.addView(button("Buka Hasil Pendataan"){tab="hasil";render()})
    }
    private fun tps(){
        body.addView(label("Pemantauan TPS",21f,NAVY,true))
        body.addView(label("Pilih TPS melalui dropdown atau ketuk kartu TPS.",11f,MUTED))
        val a=summary.optJSONArray("tps")?:JSONArray()
        val tpsOptions=mutableListOf("Pilih TPS...")
        for(i in 0 until a.length())tpsOptions.add(a.optJSONObject(i)?.optString("label")?:"")
        val tpsPicker=Spinner(this)
        tpsPicker.adapter=ArrayAdapter(this,android.R.layout.simple_spinner_dropdown_item,tpsOptions)
        tpsPicker.onItemSelectedListener=object:AdapterView.OnItemSelectedListener{
            override fun onNothingSelected(parent:AdapterView<*>?){}
            override fun onItemSelected(parent:AdapterView<*>?,view:View?,position:Int,id:Long){if(position>0&&position<=a.length())openTps(a.optJSONObject(position-1)?:return)}
        }
        body.addView(tpsPicker,LinearLayout.LayoutParams(-1,dp(48)).apply{bottomMargin=dp(8)})
        for(i in 0 until a.length()){
            val x=a.optJSONObject(i)?:continue
            val c=card()
            c.addView(label(x.optString("label"),15f,NAVY,true))
            c.addView(label("${x.optInt("sudah_didata")} dari ${x.optInt("total_pemilih")} pemilih • ${x.optInt("belum_didata")} belum terdata",11f,MUTED))
            c.addView(label("%.1f%% selesai".format(Locale.ROOT,x.optDouble("progres")),13f,GREEN,true))
            c.addView(label("Ketuk untuk membuka daftar pemilih →",10f,BLUE,true))
            c.setOnClickListener{openTps(x)}
            body.addView(c,LinearLayout.LayoutParams(-1,-2).apply{bottomMargin=dp(8)})
        }
    }
    private fun openTps(tps:JSONObject){
        selectedTps=tps;voterRows=JSONArray();voterOffset=0;voterTotal=0;voterFilter="semua";voterSearch="";voterSearchDraft="";voterError="";tab="tps_detail";render();loadTpsVoters(true)
    }
    private fun loadTpsVoters(reset:Boolean){
        if(voterLoading)return
        voterLoading=true;voterError=""
        val offset=if(reset)0 else voterOffset
        if(reset){voterRows=JSONArray();voterOffset=0}
        render()
        io.execute{
            try{
                val response=post(DATA,JSONObject().put("action","monitor_tps_voters").put("tps_id",selectedTps.optString("id")).put("limit",100).put("offset",offset).put("status",voterFilter).put("search",voterSearch),token)
                val incoming=response.optJSONArray("records")?:JSONArray()
                runOnUiThread{
                    if(tab=="tps_detail" && selectedTps.optString("id")==response.optJSONObject("tps")?.optString("id")){
                        if(reset)voterRows=JSONArray()
                        for(i in 0 until incoming.length())voterRows.put(incoming.optJSONObject(i))
                        voterTotal=response.optInt("total");voterOffset=offset+incoming.length()
                    }
                    voterLoading=false;render()
                }
            }catch(e:Exception){runOnUiThread{voterLoading=false;voterError=networkMessage(e);render()}}
        }
    }
    private fun tpsDetail(){
        body.addView(button("← Kembali ke daftar TPS",NAVY){tab="tps";render()})
        body.addView(label(selectedTps.optString("label","Detail TPS"),21f,NAVY,true))
        body.addView(label("Nomor urut dimulai kembali dari 001 pada setiap TPS. NIK disamarkan.",11f,MUTED))
        val all=selectedTps.optInt("total_pemilih")
        val done=selectedTps.optInt("sudah_didata")
        val pending=selectedTps.optInt("belum_didata")
        body.addView(label("Semua: $all  •  Sudah terdata: $done  •  Belum terdata: $pending",12f,INK,true))
        body.addView(label("Filter status pemilih",11f,MUTED,true))
        val statusPicker=Spinner(this)
        statusPicker.adapter=ArrayAdapter(this,android.R.layout.simple_spinner_dropdown_item,listOf("Semua Pemilih","Sudah Terdata","Belum Terdata"))
        statusPicker.setSelection(when(voterFilter){"terdata"->1;"belum_terdata"->2;else->0},false)
        statusPicker.onItemSelectedListener=object:AdapterView.OnItemSelectedListener{
            override fun onNothingSelected(parent:AdapterView<*>?){}
            override fun onItemSelected(parent:AdapterView<*>?,view:View?,position:Int,id:Long){
                val next=listOf("semua","terdata","belum_terdata").getOrElse(position){"semua"}
                if(next!=voterFilter){voterFilter=next;loadTpsVoters(true)}
            }
        }
        body.addView(statusPicker,LinearLayout.LayoutParams(-1,dp(48)).apply{bottomMargin=dp(8)})
        body.addView(label("Cari nama atau NIK",11f,MUTED,true))
        val searchInput=EditText(this).apply{hint="Masukkan nama atau NIK";setSingleLine(true);textSize=14f;setText(voterSearchDraft);background=bg(Color.WHITE);setPadding(dp(12),dp(8),dp(12),dp(8))}
        body.addView(searchInput,LinearLayout.LayoutParams(-1,dp(48)).apply{bottomMargin=dp(6)})
        body.addView(button("Cari pemilih"){voterSearchDraft=searchInput.text.toString().trim();voterSearch=voterSearchDraft;loadTpsVoters(true)},LinearLayout.LayoutParams(-1,dp(44)).apply{bottomMargin=dp(8)})
        if(voterSearch.isNotBlank())body.addView(button("Hapus pencarian",MUTED){voterSearch="";voterSearchDraft="";loadTpsVoters(true)},LinearLayout.LayoutParams(-1,dp(40)).apply{bottomMargin=dp(8)})
        if(voterError.isNotBlank())body.addView(label("Gagal memuat daftar: $voterError",11f,RED))
        var shown=0
        for(i in 0 until voterRows.length()){
            val x=voterRows.optJSONObject(i)?:continue
            val status=x.optString("status")
            if(voterFilter!="semua"&&status!=voterFilter)continue
            shown++
            val d=x.optJSONObject("data")?:JSONObject()
            val c=card()
            c.addView(label(x.optInt("nomor_urut").toString().padStart(3,'0')+". "+d.optString("nama","Tanpa nama"),14f,NAVY,true))
            c.addView(label("NIK: ${d.optString("nik","—")}",10f,MUTED))
            c.addView(label(listOf(d.optString("dusun"),d.optString("alamat")).filter{it.isNotBlank()}.joinToString(" • "),10f,INK))
            c.addView(label(if(status=="terdata")"SUDAH TERDATA" else "BELUM TERDATA",10f,if(status=="terdata")GREEN else RED,true))
            body.addView(c,LinearLayout.LayoutParams(-1,-2).apply{bottomMargin=dp(7)})
        }
        if(shown==0&&!voterLoading&&voterError.isBlank())body.addView(label(if(voterRows.length()==0)"Memuat data pemilih..." else "Tidak ada pemilih pada kategori ini di halaman yang dimuat.",11f,MUTED))
        if(voterLoading)body.addView(ProgressBar(this))
        if(voterOffset<voterTotal&&!voterLoading)body.addView(button("Muat pemilih berikutnya (${voterOffset+1}–${minOf(voterOffset+100,voterTotal)})"){loadTpsVoters(false)})
        if(voterRows.length()>0)body.addView(label("Menampilkan ${voterRows.length()} dari $voterTotal pemilih.",10f,MUTED))
    }
    private fun petugas(){
        body.addView(label("Team Pemenangan",21f,NAVY,true))
        body.addView(label("Pilih panel team untuk melihat daftar pemilih hasil pendataannya.",11f,MUTED))
        val a=summary.optJSONArray("petugas")?:JSONArray()
        if(a.length()==0)body.addView(label("Belum ada akun Team Pemenangan aktif dengan penugasan calon dan TPS yang sesuai.",11f,MUTED))
        for(i in 0 until a.length()){
            val x=a.optJSONObject(i)?:continue
            val c=card()
            c.addView(label("AKUN TEAM: @"+x.optString("username","—"),14f,NAVY,true))
            c.addView(label("Nama petugas: "+x.optString("nama","Nama akun tidak tersedia"),11f,INK,true))
            c.addView(label("Penugasan: "+x.optString("wilayah","TPS belum tercantum")+" • Calon "+x.optString("candidate","—"),10f,MUTED))
            c.addView(label("${x.optInt("sudah_didata")} pemilih terdata",12f,GREEN,true))
            c.addView(label("Ketuk untuk membuka hasil pendataan akun ini →",10f,BLUE,true))
            c.setOnClickListener{openTeam(x)}
            body.addView(c,LinearLayout.LayoutParams(-1,-2).apply{bottomMargin=dp(8)})
        }
    }
    private fun openTeam(team:JSONObject){
        selectedPetugas=team;teamVoterRows=JSONArray();teamVoterTotal=0;teamVoterOffset=0;teamSearch="";teamSearchDraft="";teamFromDate="2000-01-01";teamToDate=SimpleDateFormat("yyyy-MM-dd",Locale.ROOT).format(Date());teamError="";tab="team_detail";render();loadTeamVoters(true)
    }
    private fun loadTeamVoters(reset:Boolean){
        if(teamLoading)return
        teamLoading=true;teamError=""
        val offset=if(reset)0 else teamVoterOffset
        if(reset){teamVoterRows=JSONArray();teamVoterOffset=0}
        render()
        io.execute{
            try{
                val response=post(DATA,JSONObject().put("action","monitor_team_voters").put("actor_id",selectedPetugas.optString("id")).put("candidate",selectedPetugas.optString("candidate").ifBlank{"semua"}).put("limit",100).put("offset",offset).put("search",teamSearch).put("from_date",teamFromDate).put("to_date",teamToDate),token)
                val incoming=response.optJSONArray("records")?:JSONArray()
                runOnUiThread{
                    if(tab=="team_detail"&&selectedPetugas.optString("id")==response.optString("actor_id")){
                        if(reset)teamVoterRows=JSONArray()
                        for(i in 0 until incoming.length())teamVoterRows.put(incoming.optJSONObject(i))
                        teamVoterTotal=response.optInt("total");teamVoterOffset=offset+incoming.length()
                    }
                    teamLoading=false;render()
                }
            }catch(e:Exception){runOnUiThread{teamLoading=false;teamError=networkMessage(e);render()}}
        }
    }
    private fun teamDetail(){
        body.addView(button("← Kembali ke daftar Team",NAVY){tab="petugas";render()})
        body.addView(label("Hasil Pendataan — TEAM",21f,NAVY,true))
        body.addView(label("${selectedPetugas.optString("nama")} • ${selectedPetugas.optString("wilayah")}",11f,MUTED))
        val count=card()
        count.addView(label("SUDAH TERDATA",10f,MUTED,true))
        count.addView(label(teamVoterTotal.toString(),23f,GREEN,true))
        count.addView(label("Pemilih hasil pendataan team ini sesuai filter",10f,MUTED))
        body.addView(count,LinearLayout.LayoutParams(-1,-2).apply{bottomMargin=dp(9)})
        body.addView(label("Cari nama atau NIK pemilih",11f,NAVY,true))
        val searchInput=EditText(this).apply{hint="Masukkan nama atau NIK";setSingleLine(true);textSize=14f;setText(teamSearchDraft);background=bg(Color.WHITE);setPadding(dp(12),dp(8),dp(12),dp(8))}
        body.addView(searchInput,LinearLayout.LayoutParams(-1,dp(48)).apply{bottomMargin=dp(6)})
        body.addView(button("Cari pemilih"){teamSearchDraft=searchInput.text.toString().trim();teamSearch=teamSearchDraft;loadTeamVoters(true)},LinearLayout.LayoutParams(-1,dp(42)).apply{bottomMargin=dp(8)})
        if(teamSearch.isNotBlank())body.addView(button("Hapus pencarian",MUTED){teamSearch="";teamSearchDraft="";loadTeamVoters(true)},LinearLayout.LayoutParams(-1,dp(38)).apply{bottomMargin=dp(8)})
        body.addView(label("Filter rentang tanggal pendataan",11f,NAVY,true))
        val dateRow=LinearLayout(this).apply{orientation=0}
        fun dateButton(caption:String,value:String,onPick:(String)->Unit):Button{
            return button(if(value.isBlank())caption else "$caption: $value",NAVY){
                val initial=try{SimpleDateFormat("yyyy-MM-dd",Locale.ROOT).parse(value)}catch(_:Exception){Date()}
                val cal=java.util.Calendar.getInstance().apply{time=initial?:Date()}
                DatePickerDialog(this,{_,year,month,day->onPick(String.format(Locale.ROOT,"%04d-%02d-%02d",year,month+1,day))},cal.get(java.util.Calendar.YEAR),cal.get(java.util.Calendar.MONTH),cal.get(java.util.Calendar.DAY_OF_MONTH)).show()
            }
        }
        dateRow.addView(dateButton("Dari",teamFromDate){teamFromDate=it;if(teamToDate<it)teamToDate=it;loadTeamVoters(true)},LinearLayout.LayoutParams(0,dp(44),1f).apply{rightMargin=dp(4)})
        dateRow.addView(dateButton("Sampai",teamToDate){teamToDate=it;if(teamFromDate>it)teamFromDate=it;loadTeamVoters(true)},LinearLayout.LayoutParams(0,dp(44),1f).apply{leftMargin=dp(4)})
        body.addView(dateRow)
        body.addView(button("Terapkan Filter Tanggal"){loadTeamVoters(true)},LinearLayout.LayoutParams(-1,dp(40)).apply{topMargin=dp(6);bottomMargin=dp(8)})
        if(teamError.isNotBlank())body.addView(label("Gagal memuat hasil pendataan: $teamError",11f,RED))
        for(i in 0 until teamVoterRows.length()){
            val x=teamVoterRows.optJSONObject(i)?:continue
            val d=x.optJSONObject("data")?:JSONObject()
            val c=card()
            c.addView(label("${x.optInt("nomor_urut").toString().padStart(3,'0')}. ${d.optString("nama","Tanpa nama")}",14f,NAVY,true))
            c.addView(label("NIK: ${d.optString("nik","—")}",10f,MUTED))
            c.addView(label("Tanggal dan waktu pendataan: ${formatDate(x.optString("changed_at"))}",10f,INK))
            body.addView(c,LinearLayout.LayoutParams(-1,-2).apply{bottomMargin=dp(7)})
        }
        if(teamVoterRows.length()==0&&!teamLoading&&teamError.isBlank())body.addView(label("Tidak ada hasil pendataan team pada filter yang dipilih.",11f,MUTED))
        if(teamLoading)body.addView(ProgressBar(this))
        if(teamVoterOffset<teamVoterTotal&&!teamLoading)body.addView(button("Muat data berikutnya"){loadTeamVoters(false)})
        body.addView(label("Menampilkan ${teamVoterRows.length()} dari $teamVoterTotal pemilih.",10f,MUTED))
    }
    private fun canReviewAllCandidates():Boolean {
        val role=user.optString("peran").trim().lowercase(Locale.ROOT)
        val candidate=user.optString("candidate_code").trim()
        return candidate.isBlank()||candidate=="semua"||role in setOf("admin pusat","pemantau","pemantau pemenangan","koordinator team pemenangan","koordinator team pemantau")
    }
    private fun riwayat(){
        body.addView(label("Rekap Hasil Pendataan",18f,NAVY,true))
        body.addView(label("Rekap seluruh TPS • tanpa gulir halaman.",9f,MUTED))
        val table=LinearLayout(this).apply{
            orientation=1
            setPadding(dp(3),dp(4),dp(3),dp(4))
            background=bg(Color.WHITE,10)
        }
        fun cell(value:String,weight:Float,bold:Boolean=false,color:Int=if(bold) NAVY else INK):TextView =
            TextView(this).apply{
                text=value
                textSize=8f
                setTextColor(color)
                if(bold)setTypeface(typeface,Typeface.BOLD)
                gravity=Gravity.CENTER
                setPadding(dp(1),dp(3),dp(1),dp(3))
                includeFontPadding=false
                layoutParams=LinearLayout.LayoutParams(0,-2,weight)
            }
        fun groupedHeader(){
            val line=LinearLayout(this).apply{orientation=0;gravity=Gravity.CENTER_VERTICAL}
            line.addView(cell("NO TPS",1.15f,true))
            line.addView(cell("DPS/DPT",3f,true))
            line.addView(cell("HASIL PENDATAAN",3f,true))
            line.addView(cell("%",1f,true))
            table.addView(line)
            val sub=LinearLayout(this).apply{orientation=0;gravity=Gravity.CENTER_VERTICAL}
            sub.addView(cell("",1.15f,true))
            listOf("L","P","Tot","L","P","Tot").forEach{sub.addView(cell(it,1f,true))}
            sub.addView(cell("",1f,true))
            table.addView(sub)
            val divider=View(this).apply{setBackgroundColor(0xFFDCE4EF.toInt())}
            table.addView(divider,LinearLayout.LayoutParams(-1,dp(1)))
        }
        fun dataRow(values:List<String>,bold:Boolean=false){
            val line=LinearLayout(this).apply{orientation=0;gravity=Gravity.CENTER_VERTICAL}
            val weights=listOf(1.15f,1f,1f,1f,1f,1f,1f,1f)
            values.forEachIndexed{index,value->line.addView(cell(value,weights[index],bold))}
            table.addView(line,LinearLayout.LayoutParams(-1,-2))
        }
        groupedHeader()
        val tps=summary.optJSONArray("tps")?:JSONArray()
        var allL=0;var allP=0;var doneL=0;var doneP=0
        for(i in 0 until tps.length()){
            val x=tps.optJSONObject(i)?:continue
            val l=x.optInt("pemilih_l")
            val p=x.optInt("pemilih_p")
            val dl=x.optInt("terdata_l")
            val dpDone=x.optInt("terdata_p")
            allL+=l;allP+=p;doneL+=dl;doneP+=dpDone
            val hasResult=(dl+dpDone)>0
            val totalVoters=l+p
            val percent=if(hasResult&&totalVoters>0) "%.1f%%".format(Locale.ROOT,(dl+dpDone)*100.0/totalVoters) else ""
            dataRow(
                if(hasResult) listOf(x.optString("label"),l.toString(),p.toString(),totalVoters.toString(),dl.toString(),dpDone.toString(),(dl+dpDone).toString(),percent)
                else listOf(x.optString("label"),"","","","","","","")
            )
        }
        val separator=View(this).apply{setBackgroundColor(0xFFDCE4EF.toInt())}
        table.addView(separator,LinearLayout.LayoutParams(-1,dp(1)))
        val totalPercent=if(allL+allP>0) "%.1f%%".format(Locale.ROOT,(doneL+doneP)*100.0/(allL+allP)) else ""
        dataRow(listOf("TOTAL",allL.toString(),allP.toString(),(allL+allP).toString(),doneL.toString(),doneP.toString(),(doneL+doneP).toString(),totalPercent),true)
        body.addView(table,LinearLayout.LayoutParams(-1,-2))
        body.addView(button("REVIEW"){reviewCandidate=if(canReviewAllCandidates())"semua" else user.optString("candidate_code").ifBlank{"semua"};reviewRows=JSONArray();reviewTotal=0;reviewOffset=0;reviewError="";tab="review";render();loadCandidateReview(true)},LinearLayout.LayoutParams(-1,dp(44)).apply{topMargin=dp(9)})
    }
    private fun loadCandidateReview(reset:Boolean){
        if(reviewLoading)return
        reviewLoading=true;reviewError=""
        val offset=if(reset)0 else reviewOffset
        if(reset){reviewRows=JSONArray();reviewOffset=0}
        render()
        io.execute{
            try{
                val response=post(DATA,JSONObject().put("action","monitor_candidate_voters").put("candidate",reviewCandidate).put("limit",100).put("offset",offset),token)
                val incoming=response.optJSONArray("records")?:JSONArray()
                runOnUiThread{
                    if(tab=="review"&&reviewCandidate==response.optString("candidate","semua")){
                        if(reset)reviewRows=JSONArray()
                        for(i in 0 until incoming.length())reviewRows.put(incoming.optJSONObject(i))
                        reviewTotal=response.optInt("total");reviewOffset=offset+incoming.length()
                    }
                    reviewLoading=false;render()
                }
            }catch(e:Exception){runOnUiThread{reviewLoading=false;reviewError=networkMessage(e);render()}}
        }
    }
    private fun review(){
        body.addView(button("← Kembali ke Rekap Hasil",NAVY){tab="riwayat";render()})
        body.addView(label("Hasil Pendataan",21f,NAVY,true))
        body.addView(label("Daftar pemilih berdasarkan calon yang dipilih.",11f,MUTED))
        val reviewCount=card()
        reviewCount.addView(label("TOTAL HASIL PENDATAAN",10f,MUTED,true))
        reviewCount.addView(label(reviewTotal.toString(),25f,GREEN,true))
        reviewCount.addView(label("Jumlah record sesuai filter calon yang dipilih",10f,MUTED))
        body.addView(reviewCount,LinearLayout.LayoutParams(-1,-2).apply{bottomMargin=dp(9)})
        body.addView(label("Filter Calon",11f,NAVY,true))
        val allOptions=listOf("Semua Calon","01 — MUSTAKIM","02 — SUTIMAN, SH","03 — GUPRAN, A.Md.Kep","04 — LL HERMAN SUGANDI, ST.SH","05 — LALU SUDI, S.Pd")
        val allValues=listOf("semua","01","02","03","04","05")
        val assignedCode=user.optString("candidate_code")
        val role=user.optString("peran").trim().lowercase(Locale.ROOT)
        val isGlobalScope=assignedCode.isBlank()||assignedCode=="semua"||role in setOf("admin pusat","pemantau","pemantau pemenangan","koordinator team pemenangan","koordinator team pemantau")
        val options=if(isGlobalScope)allOptions else allOptions.filterIndexed{index,_->index==allValues.indexOf(assignedCode)}
        val values=if(isGlobalScope)allValues else listOf(assignedCode)
        if(!isGlobalScope&&reviewCandidate!=assignedCode)reviewCandidate=assignedCode
        val picker=Spinner(this)
        picker.adapter=ArrayAdapter(this,android.R.layout.simple_spinner_dropdown_item,options)
        picker.setSelection(values.indexOf(reviewCandidate).coerceAtLeast(0),false)
        picker.onItemSelectedListener=object:AdapterView.OnItemSelectedListener{
            override fun onNothingSelected(parent:AdapterView<*>?){}
            override fun onItemSelected(parent:AdapterView<*>?,view:View?,position:Int,id:Long){
                val next=values.getOrElse(position){"semua"}
                if(next!=reviewCandidate){reviewCandidate=next;loadCandidateReview(true)}
            }
        }
        body.addView(picker,LinearLayout.LayoutParams(-1,dp(48)).apply{bottomMargin=dp(8)})
        if(reviewError.isNotBlank())body.addView(label("Gagal memuat hasil pendataan: "+reviewError,11f,RED))
        for(i in 0 until reviewRows.length()){
            val x=reviewRows.optJSONObject(i)?:continue
            val d=x.optJSONObject("data")?:JSONObject()
            val c=card()
            c.addView(label(x.optInt("nomor_urut").toString().padStart(3,'0')+". "+d.optString("nama","Tanpa nama"),14f,NAVY,true))
            c.addView(label("NIK: "+d.optString("nik","—"),10f,MUTED))
            c.addView(label(x.optString("tps",""),10f,INK))
            c.addView(label("Tanggal dan waktu pendataan: "+formatDate(x.optString("changed_at")),10f,INK))
            body.addView(c,LinearLayout.LayoutParams(-1,-2).apply{bottomMargin=dp(7)})
        }
        if(reviewRows.length()==0&&!reviewLoading&&reviewError.isBlank())body.addView(label("Belum ada hasil pendataan untuk filter calon ini.",11f,MUTED))
        if(reviewLoading)body.addView(ProgressBar(this))
        if(reviewOffset<reviewTotal&&!reviewLoading)body.addView(button("Muat data berikutnya"){loadCandidateReview(false)})
        body.addView(label("Menampilkan "+reviewRows.length()+" dari "+reviewTotal+" pemilih.",10f,MUTED))
    }
    private fun candidatePhoto(url:String,view:ImageView){
        view.tag=url
        candidatePhotoCache[url]?.let{view.setImageBitmap(it);return}
        view.setImageResource(android.R.drawable.ic_menu_gallery)
        io.execute{
            val bitmap=try{
                val request=Request.Builder().url(url).get().build()
                httpClient.newCall(request).execute().use{response->
                    if(response.isSuccessful)response.body?.byteStream()?.use{BitmapFactory.decodeStream(it)} else null
                }
            }catch(_:Exception){null}
            if(bitmap!=null)runOnUiThread{
                candidatePhotoCache[url]=bitmap
                if(view.tag==url)view.setImageBitmap(bitmap)
            }
        }
    }
    private fun hasil(){
        body.addView(label("Hasil Perolehan Dukungan",18f,NAVY,true))
        body.addView(label("Perolehan setiap calon berdasarkan seluruh TPS.",9f,MUTED))
        val allCandidates=listOf(
            Triple("01","MUSTAKIM","https://raw.githubusercontent.com/rafaizannezra12-id/Pilkades_Digital_Prbaya/main/calon-1.jpg"),
            Triple("02","SUTIMAN, SH","https://raw.githubusercontent.com/rafaizannezra12-id/Pilkades_Digital_Prbaya/main/calon-2.jpg"),
            Triple("03","GUPRAN, A.Md.Kep","https://raw.githubusercontent.com/rafaizannezra12-id/Pilkades_Digital_Prbaya/main/calon-3.jpg"),
            Triple("04","LL HERMAN SUGANDI, ST.SH","https://raw.githubusercontent.com/rafaizannezra12-id/Pilkades_Digital_Prbaya/main/calon-4.jpg"),
            Triple("05","LALU SUDI, S.Pd","https://raw.githubusercontent.com/rafaizannezra12-id/Pilkades_Digital_Prbaya/main/calon-5.jpg")
        )
        val assignedCode=user.optString("candidate_code")
        val candidates=allCandidates
        val table=LinearLayout(this).apply{orientation=LinearLayout.VERTICAL;background=bg(Color.WHITE,8);setPadding(dp(2),dp(3),dp(2),dp(3))}
        val header=LinearLayout(this).apply{orientation=LinearLayout.HORIZONTAL;gravity=Gravity.CENTER_VERTICAL}
        header.addView(TextView(this).apply{text="TPS";textSize=9f;setTypeface(typeface,Typeface.BOLD);setTextColor(NAVY);gravity=Gravity.CENTER},LinearLayout.LayoutParams(0,dp(76),1.05f))
        candidates.forEach{(code,name,photo)->
            val column=LinearLayout(this).apply{orientation=LinearLayout.VERTICAL;gravity=Gravity.CENTER;setPadding(dp(1),0,dp(1),0)}
            column.addView(TextView(this).apply{text=code;textSize=9f;setTypeface(typeface,Typeface.BOLD);setTextColor(NAVY);gravity=Gravity.CENTER})
            val image=ImageView(this).apply{scaleType=ImageView.ScaleType.CENTER_CROP;background=bg(BG,6)}
            column.addView(image,LinearLayout.LayoutParams(dp(34),dp(34)).apply{topMargin=dp(2);bottomMargin=dp(2)})
            candidatePhoto(photo,image)
            column.addView(TextView(this).apply{text=name;textSize=7.5f;setTextColor(INK);gravity=Gravity.CENTER;maxLines=2;ellipsize=android.text.TextUtils.TruncateAt.END;setTypeface(typeface,Typeface.BOLD)},LinearLayout.LayoutParams(-1,dp(24)))
            header.addView(column,LinearLayout.LayoutParams(0,dp(76),1f))
        }
        table.addView(header)
        table.addView(View(this).apply{setBackgroundColor(0xFFE3E9F2.toInt())},LinearLayout.LayoutParams(-1,dp(1)))
        val tps=summary.optJSONArray("tps")?:JSONArray()
        val totals=summary.optJSONArray("calon")?:JSONArray()
        fun addDataRow(labelText:String,values:List<String>,total:Boolean=false){
            val row=LinearLayout(this).apply{orientation=LinearLayout.HORIZONTAL;gravity=Gravity.CENTER_VERTICAL;setBackgroundColor(if(total)0xFFEAF0FA.toInt() else Color.WHITE);minimumHeight=dp(21)}
            row.addView(TextView(this).apply{text=labelText;textSize=8.5f;setTextColor(if(total)NAVY else INK);setTypeface(typeface,if(total)Typeface.BOLD else Typeface.NORMAL);gravity=Gravity.CENTER;setPadding(dp(1),dp(1),dp(1),dp(1));maxLines=1},LinearLayout.LayoutParams(0,-2,1.05f))
            values.forEach{value->row.addView(TextView(this).apply{text=value;textSize=9f;setTextColor(if(total)NAVY else INK);setTypeface(typeface,if(total)Typeface.BOLD else Typeface.NORMAL);gravity=Gravity.CENTER;setPadding(0,dp(1),0,dp(1));maxLines=1},LinearLayout.LayoutParams(0,-2,1f))}
            table.addView(row)
            table.addView(View(this).apply{setBackgroundColor(0xFFE9EDF4.toInt())},LinearLayout.LayoutParams(-1,dp(1)))
        }
        for(i in 0 until tps.length()){
            val tpsRow=tps.optJSONObject(i)?:continue
            val counts=tpsRow.optJSONObject("calon_counts")?:JSONObject()
            val values=candidates.map{(code,_,_)->counts.optInt(code).takeIf{it>0}?.toString()?:""}
            addDataRow(tpsRow.optString("label","TPS "+(i+1)),values)
        }
        val totalValues=candidates.map{(code,_,_)->
            var found=0
            for(i in 0 until totals.length()){val item=totals.optJSONObject(i)?:continue;if(item.optString("calon")==code){found=item.optInt("jumlah");break}}
            found.takeIf{it>0}?.toString()?:""
        }
        addDataRow("TOTAL",totalValues,true)
        val allSelections=totals.let{rows->(0 until rows.length()).sumOf{index->rows.optJSONObject(index)?.optInt("jumlah")?:0}}
        val grandTotalRow=LinearLayout(this).apply{orientation=LinearLayout.HORIZONTAL;gravity=Gravity.CENTER_VERTICAL;setBackgroundColor(0xFFE1EAF7.toInt());minimumHeight=dp(25)}
        grandTotalRow.addView(TextView(this).apply{text="TOTAL SELURUH HASIL PENDATAAN";textSize=8f;setTextColor(NAVY);setTypeface(typeface,Typeface.BOLD);gravity=Gravity.CENTER;setPadding(dp(2),dp(3),dp(2),dp(3))},LinearLayout.LayoutParams(0,-2,4.05f))
        grandTotalRow.addView(TextView(this).apply{text=allSelections.toString();textSize=10f;setTextColor(NAVY);setTypeface(typeface,Typeface.BOLD);gravity=Gravity.CENTER;setPadding(dp(1),dp(3),dp(1),dp(3))},LinearLayout.LayoutParams(0,-2,1f))
        table.addView(grandTotalRow)
        body.addView(table,LinearLayout.LayoutParams(-1,-2))
        if(tps.length()==0)body.addView(label("Data TPS belum tersedia.",10f,MUTED))
    }
    private fun formatDate(raw:String):String{if(raw.isBlank())return "Belum ada";return try{val d=raw.replace("Z","+0000");SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSSZ",Locale.ROOT).parse(d)?.let{SimpleDateFormat("dd/MM/yyyy HH:mm:ss",Locale("id","ID")).format(it)}?:raw}catch(_:Exception){raw}}
}
