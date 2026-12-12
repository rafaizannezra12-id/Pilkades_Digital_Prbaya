package id.pilkades.pringgabaya.calon

import android.app.Activity
import android.graphics.Color
import android.graphics.Typeface
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.View
import android.widget.*
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.Executors
import kotlinx.coroutines.*
import kotlinx.serialization.json.JsonObject
import io.github.jan.supabase.createSupabaseClient
import io.github.jan.supabase.realtime.Realtime
import io.github.jan.supabase.realtime.realtime
import io.github.jan.supabase.realtime.channel
import io.github.jan.supabase.realtime.broadcastFlow

class MainActivity : Activity() {
    companion object {
        const val LOGIN = "https://ynvxmbxkxqsrwtnrdyhp.supabase.co/functions/v1/login-username"
        const val DATA = "https://ynvxmbxkxqsrwtnrdyhp.supabase.co/functions/v1/pilkades-data-sync"
        const val MEDIA = "https://ynvxmbxkxqsrwtnrdyhp.supabase.co/functions/v1/pilkades-media-storage"
        const val KEY = "sb_publishable_08YHRSUcnnksORSL-mluzw_MfAtrxJE"
        const val NAVY = 0xFF102C59.toInt()
        const val BLUE = 0xFF3978E8.toInt()
        const val BG = 0xFFF2F5FA.toInt()
        const val MUTED = 0xFF718096.toInt()
        const val GREEN = 0xFF16845D.toInt()
        const val RED = 0xFFD9535D.toInt()
        const val WHITE = Color.WHITE
    }
    private val io = Executors.newSingleThreadExecutor()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val dpt = mutableListOf<JSONObject>()
    private val dptb = mutableListOf<JSONObject>()
    private val tps = mutableListOf<JSONObject>()
    private val calon = mutableListOf<JSONObject>()
    private val calonPhotoCache = mutableMapOf<String, android.graphics.Bitmap>()
    private val calonPhotoRequests = mutableSetOf<String>()
    private val calonPhotoViews = mutableMapOf<String, MutableList<ImageView>>()
    private val quick = mutableListOf<JSONObject>()
    private var token = ""
    private var user = JSONObject()
    private var tab = "home"
    private var selectedTps = "Semua TPS"
    private var detailTpsId = ""
    private var detailTpsLabel = ""
    private var detailStatus = "Semua Pemilih"
    private var detailQuery = ""
    private var query = ""
    private var attendanceStatus = "Semua"
    private var attendancePage = 1
    private var recapFilter = "Semua TPS"
    private val attendanceSearchHandler = Handler(Looper.getMainLooper())
    private var attendanceSearchTask: Runnable? = null
    private val refreshHandler = Handler(Looper.getMainLooper())
    private var refreshTask: Runnable? = null
    private var realtimeJob: Job? = null
    private var activityVisible = false
    private var statusRealtime = "Menghubungkan..."
    private var busy = false
    private var lastLoad = 0L
    private var queued = false
    private var refreshJob: Job? = null
    private var root: LinearLayout? = null
    private var body: LinearLayout? = null
    private var scrollContainer: ScrollView? = null
    private var channel: io.github.jan.supabase.realtime.RealtimeChannel? = null
    private val supabase = createSupabaseClient(supabaseUrl = "https://ynvxmbxkxqsrwtnrdyhp.supabase.co", supabaseKey = KEY) {
        install(Realtime)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.statusBarColor = NAVY; window.navigationBarColor = NAVY
        token = getPreferences(0).getString("token", "") ?: ""
        if (token.isBlank()) loginScreen() else verify()
    }
    private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()
    private fun txt(s: String, size: Float, color: Int = 0xFF24364B.toInt(), bold: Boolean = false) =
        TextView(this).apply { text = s; textSize = size; setTextColor(color); if (bold) setTypeface(typeface, Typeface.BOLD) }
    private fun bg(color: Int, radius: Int) = android.graphics.drawable.GradientDrawable().apply { setColor(color); cornerRadius = dp(radius).toFloat() }
    private fun card() = LinearLayout(this).apply { orientation = 1; setPadding(dp(14), dp(13), dp(14), dp(13)); background = bg(WHITE, 14); elevation = dp(2).toFloat() }
    private fun gap(top: Int = 8, bottom: Int = 0) = LinearLayout.LayoutParams(-1, -2).apply { topMargin = dp(top); bottomMargin = dp(bottom) }
    private fun btn(s: String, click: () -> Unit) = Button(this).apply { text = s; isAllCaps = false; textSize = 13f; setTextColor(WHITE); background = bg(NAVY, 11); setOnClickListener { click() } }
    private fun candidate(u: JSONObject): Boolean {
        val r = u.optString("peran").trim().lowercase(Locale.ROOT)
        return u.optString("mode").equals("calon", true) || r in setOf("calon", "calon kepala desa", "calon kades")
    }

    private fun loginScreen(message: String = "") {
        val page = LinearLayout(this).apply { orientation = 1; gravity = Gravity.CENTER; setPadding(dp(26), dp(24), dp(26), dp(24)); setBackgroundColor(BG) }
        page.addView(txt("PILKADES DIGITAL", 12f, BLUE, true))
        page.addView(txt("PEMANTAUAN CALON", 24f, NAVY, true), gap(6, 8))
        page.addView(txt("Pilkades Pringgabaya 2026–2027", 14f, MUTED), gap(0, 25))
        val u = EditText(this).apply { hint = "Username"; setSingleLine(); background = bg(WHITE, 10); setPadding(dp(12), dp(12), dp(12), dp(12)) }
        val p = EditText(this).apply { hint = "Password"; inputType = 129; setSingleLine(); background = bg(WHITE, 10); setPadding(dp(12), dp(12), dp(12), dp(12)) }
        val info = txt(message, 13f, RED)
        page.addView(u, gap(0, 10).apply { height = dp(52) }); page.addView(p, gap(0, 10).apply { height = dp(52) })
        page.addView(info, gap(0, 10))
        page.addView(btn("Masuk ke Aplikasi") {
            if (u.text.isBlank() || p.text.isBlank()) { info.text = "Username dan password wajib diisi."; return@btn }
            info.text = "Memverifikasi akun..."
            io.execute {
                try {
                    val res = post(LOGIN, JSONObject().put("action", "login").put("username", u.text.toString().trim()).put("password", p.text.toString()), "")
                    val account = res.optJSONObject("petugas") ?: JSONObject()
                    if (!candidate(account)) throw Exception("Akun bukan akun Calon. Hubungi Administrator Panitia.")
                    token = res.getString("token"); user = account
                    getPreferences(0).edit().putString("token", token).apply()
                    runOnUiThread { load(true) }
                } catch (e: Exception) { runOnUiThread { info.text = e.message ?: "Login gagal." } }
            }
        }, gap(0, 12).apply { height = dp(52) })
        page.addView(txt("Akses hanya-baca • Data diperbarui otomatis", 12f, MUTED))
        setContentView(page)
    }
    private fun verify() {
        io.execute {
            try {
                val me = post(LOGIN, JSONObject().put("action", "me"), token)
                user = me.optJSONObject("petugas") ?: JSONObject()
                if (!candidate(user)) throw Exception("Akun tidak memiliki akses Calon.")
                runOnUiThread { load(true) }
            } catch (_: Exception) {
                token = ""; getPreferences(0).edit().remove("token").apply()
                runOnUiThread { loginScreen("Sesi berakhir. Silakan login kembali.") }
            }
        }
    }
    private fun post(endpoint: String, payload: JSONObject, bearer: String): JSONObject {
        val c = URL(endpoint).openConnection() as HttpURLConnection
        try {
            c.requestMethod = "POST"; c.connectTimeout = 12000; c.readTimeout = 30000; c.doOutput = true
            c.setRequestProperty("Content-Type", "application/json"); c.setRequestProperty("apikey", KEY)
            c.setRequestProperty("Authorization", "Bearer " + if (bearer.isBlank()) KEY else bearer)
            c.outputStream.use { it.write(payload.toString().toByteArray()) }
            val code = c.responseCode
            val raw = (if (code in 200..299) c.inputStream else c.errorStream).bufferedReader().use { it.readText() }
            val result = JSONObject(raw)
            if (code !in 200..299) throw Exception(result.optString("error", "Permintaan gagal ($code)"))
            return result
        } finally { c.disconnect() }
    }
    private fun dataset(name: String): List<JSONObject> {
        val rows = mutableListOf<JSONObject>(); var offset = 0; var total = 0
        do {
            val page = post(DATA, JSONObject().put("action", "list").put("dataset", name).put("limit", 500).put("offset", offset), token)
            val batch = page.optJSONArray("records") ?: JSONArray(); total = page.optInt("total", total)
            for (i in 0 until batch.length()) batch.optJSONObject(i)?.let { rows.add(it) }
            offset += batch.length(); if (batch.length() == 0) break
        } while (offset < total)
        return rows
    }
    private fun load(first: Boolean = false) {
        if (busy) { queued = true; return }; busy = true
        if (first) loading("Memuat data pusat...")
        io.execute {
            try {
                val a = dataset("daftar_tps"); val b = dataset("dpt_aktif"); val c = dataset("dptb")
                val d = dataset("data_calon").sortedBy { data(it).optLong("createdAt", 0) }
                val e = dataset("quick_count")
                synchronized(dpt) { tps.clear(); tps.addAll(a); dpt.clear(); dpt.addAll(b); dptb.clear(); dptb.addAll(c); calon.clear(); calon.addAll(d); quick.clear(); quick.addAll(e) }
                lastLoad = System.currentTimeMillis()
                runOnUiThread {
                    busy = false
                    if (first) { appScreen(); realtime() } else render()
                    if (queued) { queued = false; load() }
                }
            } catch (e: Exception) {
                runOnUiThread { busy = false; if (first) errorScreen(e.message ?: "Gagal memuat data.") else toast("Pembaruan gagal: " + (e.message ?: "")); if (queued) { queued = false; load() } }
            }
        }
    }
    private fun loading(s: String) {
        val v = LinearLayout(this).apply { orientation = 1; gravity = Gravity.CENTER; setPadding(dp(24), dp(24), dp(24), dp(24)); setBackgroundColor(BG) }
        v.addView(txt("PEMANTAUAN CALON", 22f, NAVY, true)); v.addView(ProgressBar(this), gap(18, 12)); v.addView(txt(s, 14f, MUTED)); setContentView(v)
    }
    private fun errorScreen(s: String) {
        val v = LinearLayout(this).apply { orientation = 1; gravity = Gravity.CENTER; setPadding(dp(24), dp(24), dp(24), dp(24)); setBackgroundColor(BG) }
        v.addView(txt("Data belum dapat dimuat", 21f, NAVY, true)); v.addView(txt(s, 13f, RED), gap(10, 14))
        v.addView(btn("Coba lagi") { load(true) }); v.addView(btn("Keluar") { logout() }, gap(10)); setContentView(v)
    }

    private fun realtime() {
        realtimeJob?.cancel()
        realtimeJob = scope.launch {
            try {
                channel?.let { try { supabase.realtime.removeChannel(it) } catch (_: Exception) {} }
                val ch = supabase.realtime.channel("pilkades:updates") { }; channel = ch
                val events = ch.broadcastFlow<JsonObject>(event = "dataset_changed")
                launch {
                    events.collect {
                        refreshJob?.cancel()
                        refreshJob = launch {
                            delay(350)
                            statusRealtime = "Perubahan diterima • memperbarui"
                            load()
                        }
                    }
                }
                ch.subscribe()
                statusRealtime = "Terhubung • realtime aktif"
                if (root != null) render()
            } catch (_: Exception) {
                statusRealtime = "Realtime terganggu • refresh otomatis aktif"
                if (root != null) render()
            }
        }
    }

    private fun scheduleSafetyRefresh() {
        refreshTask?.let { refreshHandler.removeCallbacks(it) }
        refreshTask = object : Runnable {
            override fun run() {
                if (!activityVisible || root == null) return
                if (!busy && System.currentTimeMillis() - lastLoad >= 28000L) load()
                refreshHandler.postDelayed(this, 30000L)
            }
        }
        refreshHandler.postDelayed(refreshTask!!, 30000L)
    }

    private fun refreshNow() {
        if (busy) {
            toast("Sedang memuat data terbaru...")
            return
        }
        statusRealtime = "Memeriksa data terbaru..."
        render()
        load()
    }

    private fun appScreen() {
        root = LinearLayout(this).apply { orientation = 1; setBackgroundColor(BG) }
        val header = LinearLayout(this).apply { orientation = 1; setPadding(dp(17), dp(13), dp(17), dp(13)); setBackgroundColor(NAVY) }
        header.addView(txt("PILKADES DIGITAL PRINGGABAYA", 10f, 0xFFB9D2FF.toInt(), true))
        header.addView(txt("PEMANTAUAN CALON", 19f, WHITE, true), gap(3))
        val headerTop = LinearLayout(this).apply { orientation = 0; gravity = Gravity.CENTER_VERTICAL }
        val heading = LinearLayout(this).apply { orientation = 1 }
        heading.addView(txt("PILKADES DIGITAL PRINGGABAYA", 10f, 0xFFB9D2FF.toInt(), true))
        heading.addView(txt("PEMANTAUAN CALON", 19f, WHITE, true), gap(3))
        heading.addView(txt(user.optString("nama", "Calon") + " • Akun Pemantauan", 12f, 0xFFE0E9F8.toInt()), gap(4))
        headerTop.addView(heading, LinearLayout.LayoutParams(0, -2, 1f))
        val refreshButton = Button(this).apply {
            text = "↻ Refresh"; isAllCaps = false; textSize = 12f
            setTextColor(NAVY); background = bg(WHITE, 9)
            setOnClickListener { refreshNow() }
        }
        headerTop.addView(refreshButton, LinearLayout.LayoutParams(-2, dp(40)))
        header.addView(headerTop)
        root!!.addView(header)
        body = LinearLayout(this).apply { orientation = 1; setPadding(dp(13), dp(13), dp(13), dp(10)) }
        val scroll = ScrollView(this); scrollContainer=scroll; scroll.addView(body); root!!.addView(scroll, LinearLayout.LayoutParams(-1, 0, 1f))
        val nav = LinearLayout(this).apply { gravity = Gravity.CENTER; setBackgroundColor(WHITE); elevation = dp(8).toFloat() }
        listOf(Triple("home","⌂","Beranda"), Triple("monitor","▦","Monitoring TPS"), Triple("hadir","✓","Daftar Hadir"), Triple("rekap","▤","Rekap TPS"), Triple("total","▥","Total Suara")).forEach { item ->
            nav.addView(TextView(this).apply {
                text = item.second + "\n" + item.third; textSize = 8f; gravity = Gravity.CENTER
                setTextColor(if (tab == item.first) BLUE else MUTED); setPadding(dp(1), dp(6), dp(1), dp(5))
                setOnClickListener { tab = item.first; render() }
            }, LinearLayout.LayoutParams(0, dp(60), 1f))
        }
        root!!.addView(nav); setContentView(root); render()
        activityVisible = true
        realtime()
        scheduleSafetyRefresh()
    }
    private fun data(o: JSONObject) = o.optJSONObject("data") ?: JSONObject()
    private fun sex(rows: List<JSONObject>): Pair<Int,Int> {
        var l=0; var p=0
        rows.forEach { val s=data(it).optString("jenisKelamin",data(it).optString("jk",data(it).optString("JK"))).uppercase(Locale.ROOT); if (s=="L" || s.startsWith("LAKI")) l++ else if (s=="P" || s.startsWith("PEREMPUAN")) p++ }
        return l to p
    }
    private fun percent(a:Int,b:Int) = if (b==0) "0%" else String.format(Locale.US,"%.1f%%",a*100.0/b)
    private fun title(s:String) = txt(s, 12f, NAVY, true).apply { letterSpacing=.04f }
    private fun stats(a:String,av:String,b:String,bv:String,c:String,cv:String) = LinearLayout(this).apply {
        orientation=0
        listOf(Triple(a,av,BLUE),Triple(b,bv,GREEN),Triple(c,cv,RED)).forEachIndexed { i,x ->
            val v=card(); v.addView(txt(x.first,9f,MUTED)); v.addView(txt(x.second,17f,x.third,true),gap(5))
            addView(v,LinearLayout.LayoutParams(0,dp(75),1f).apply { if(i>0) leftMargin=dp(5) })
        }
    }
    private fun status(target:LinearLayout) {
        val c=card(); c.addView(txt("●  "+statusRealtime,10f,if(statusRealtime.startsWith("Terhubung")) GREEN else MUTED,true)); target.addView(c,gap(0,10))
    }
    private fun render() {
        val v=body ?: return; v.removeAllViews()
        scrollContainer?.setOnTouchListener { _, _ -> tab == "total" }
        scrollContainer?.isVerticalScrollBarEnabled = tab != "total"
        when(tab) {
            "home" -> home(v)
            "monitor" -> monitoring(v)
            "detail" -> tpsDetail(v)
            "hadir" -> attendance(v)
            "rekap" -> recap(v)
            else -> totalVotes(v)
        }
        (root?.getChildAt(2) as? LinearLayout)?.let { nav ->
            val keys=listOf("home","monitor","hadir","rekap","total")
            for(i in 0 until nav.childCount) (nav.getChildAt(i) as TextView).setTextColor(if(keys[i]==tab) BLUE else MUTED)
        }
    }
    private fun home(v:LinearLayout) {
        status(v)
        v.addView(txt("Ringkasan Pemantauan",21f,NAVY,true)); v.addView(txt("Seluruh TPS • pembaruan otomatis",12f,MUTED),gap(3,12))
        val a=sex(dpt); val b=sex(dptb); val hadir=dpt.count{data(it).optString("absensi").equals("Hadir",true)}; val hadirB=dptb.count{data(it).optString("absensi").equals("Hadir",true)}
        v.addView(title("DAFTAR PEMILIH TETAP (DPT)")); v.addView(stats("Jumlah DPT",dpt.size.toString(),"Laki-laki",a.first.toString(),"Perempuan",a.second.toString()),gap(0,9))
        v.addView(stats("Sudah hadir",hadir.toString(),"Belum hadir",(dpt.size-hadir).toString(),"Kehadiran",percent(hadir,dpt.size)),gap(0,14))
        v.addView(title("DAFTAR PEMILIH TAMBAHAN (DPTb)")); v.addView(stats("Jumlah DPTb",dptb.size.toString(),"Laki-laki",b.first.toString(),"Perempuan",b.second.toString()),gap(0,9))
        v.addView(stats("Sudah hadir",hadirB.toString(),"Belum hadir",(dptb.size-hadirB).toString(),"Kehadiran",percent(hadirB,dptb.size)),gap(0,14))
        v.addView(title("INFORMASI PEMILIHAN")); v.addView(stats("Jumlah TPS",tps.size.toString(),"Jumlah calon",calon.size.toString(),"TPS ada hasil",quick.size.toString()),gap(0,12))
        v.addView(btn("Keluar dari aplikasi") { logout() },gap(4))
    }
    private fun number(d:JSONObject, fallback:String = ""):Int = listOf(d.optString("nomor"), d.optString("label"), d.optString("nama"), d.optString("id"), fallback).mapNotNull { it.filter { ch -> ch.isDigit() }.toIntOrNull() }.firstOrNull { it > 0 } ?: 9999
    private fun monitoring(v:LinearLayout) {
        status(v); v.addView(txt("Monitoring TPS",22f,NAVY,true)); v.addView(txt("Jumlah pemilih dan status per TPS",12f,MUTED),gap(3,12))
        // Master TPS memiliki beberapa format label; nomor resmi menjadi acuan tampilan dan urutan.
        tps.sortedBy { number(data(it), it.optString("record_key")) }.forEach { row ->
            val d = data(row)
            val id = d.optString("id").ifBlank { row.optString("record_key") }
            val n = dpt.count { data(it).optString("tpsId") == id }
            val nb = dptb.count { data(it).optString("tpsId") == id }
            val hadir = (dpt + dptb).count {
                data(it).optString("tpsId") == id && data(it).optString("absensi").equals("Hadir", true)
            }
            val q = quick.firstOrNull { data(it).optString("tpsId") == id || it.optString("record_key") == id }
            val nomor = number(d, row.optString("record_key"))
            val label = if (nomor != 9999) String.format(Locale.US, "TPS %03d", nomor)
                else d.optString("label").ifBlank { d.optString("nama", "TPS") }
            val c = card()
            c.addView(txt(label, 16f, NAVY, true))
            c.addView(txt("DPT $n • DPTb $nb • Hadir $hadir", 12f, MUTED), gap(4))
            c.addView(txt(if (q == null) "Hasil suara belum tersedia" else "Data perhitungan tersedia", 11f, if (q == null) MUTED else GREEN), gap(4))
            c.addView(txt("Ketuk untuk melihat seluruh daftar pemilih →", 11f, BLUE, true), gap(8))
            c.isClickable = true
            c.setOnClickListener {
                detailTpsId = id
                detailTpsLabel = label
                detailStatus = "Semua Pemilih"
                detailQuery = ""
                tab = "detail"
                render()
            }
            v.addView(c, gap(0, 8))
        }
    }
    private fun tpsDetail(v:LinearLayout) {
        status(v)
        val rows = (dpt + dptb).filter { data(it).optString("tpsId") == detailTpsId }
        val hadir = rows.count { data(it).optString("absensi").equals("Hadir", true) }
        val belum = rows.size - hadir
        v.addView(txt("Detail $detailTpsLabel", 21f, NAVY, true))
        v.addView(txt("Daftar seluruh pemilih pada TPS yang dipilih • hanya-baca", 12f, MUTED), gap(3, 12))
        v.addView(stats("Total pemilih", rows.size.toString(), "Sudah hadir", hadir.toString(), "Belum hadir", belum.toString()), gap(0, 12))
        val filters = LinearLayout(this).apply { orientation = 0; gravity = Gravity.CENTER }
        listOf("Semua Pemilih", "Sudah Hadir", "Belum Hadir").forEachIndexed { index, label ->
            val b = btn(label) { detailStatus = label; detailRows(v) }
            b.textSize = 10f
            filters.addView(b, LinearLayout.LayoutParams(0, dp(42), 1f).apply { if (index > 0) leftMargin = dp(4) })
        }
        v.addView(filters, gap(0, 8))
        val search = EditText(this).apply {
            hint = "Cari nama atau NIK pemilih"; setSingleLine(); setText(detailQuery)
            background = bg(WHITE, 10); setPadding(dp(12), dp(10), dp(12), dp(10))
            addTextChangedListener(object : android.text.TextWatcher {
                override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) {}
                override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) { detailQuery = s?.toString().orEmpty(); detailRows(v) }
                override fun afterTextChanged(s: android.text.Editable?) {}
            })
        }
        v.addView(search, gap(0, 8))
        v.addView(LinearLayout(this).apply { orientation = 1; tag = "detail_rows" }, gap())
        detailRows(v)
        v.addView(btn("← Kembali ke Monitoring TPS") { tab = "monitor"; render() }, gap(12))
    }

    private fun detailRows(v:LinearLayout) {
        val list = v.findViewWithTag<LinearLayout>("detail_rows") ?: return
        list.removeAllViews()
        val q = detailQuery.trim().lowercase(Locale.ROOT)
        val digits = q.filter { it.isDigit() }
        val filtered = (dpt + dptb).filter { row ->
            val d = data(row)
            val isHadir = d.optString("absensi").equals("Hadir", true)
            val statusMatch = when (detailStatus) { "Sudah Hadir" -> isHadir; "Belum Hadir" -> !isHadir; else -> true }
            val name = d.optString("nama").trim().lowercase(Locale.ROOT)
            val nik = d.optString("nik").filter { it.isDigit() }
            d.optString("tpsId") == detailTpsId && statusMatch &&
                (q.isBlank() || name.contains(q) || (digits.isNotBlank() && nik.contains(digits)))
        }.sortedBy { data(it).optString("nama").trim().lowercase(Locale("id", "ID")) }
        val countColor = when (detailStatus) { "Sudah Hadir" -> GREEN; "Belum Hadir" -> RED; else -> NAVY }
        list.addView(txt("${filtered.size} pemilih • ${detailStatus.lowercase(Locale("id", "ID"))}", 12f, countColor, true), gap(0, 8))
        filtered.take(500).forEach { row ->
            val d = data(row)
            val rawNik = d.optString("nik", "-")
            val maskedNik = if (rawNik.length > 8) rawNik.take(4) + "****" + rawNik.takeLast(4) else rawNik
            val isHadir = d.optString("absensi").equals("Hadir", true)
            val waktu = d.optLong("waktuPencoblosan", 0)
            val waktuText = if (isHadir && waktu > 0) SimpleDateFormat("dd-MM-yyyy HH:mm:ss", Locale("id", "ID")).format(Date(waktu)) else if (isHadir) "Waktu hadir tidak tercatat" else "Belum melakukan pencoblosan"
            val item = card()
            item.addView(txt(d.optString("nama", "Tanpa nama"), 14f, NAVY, true))
            item.addView(txt("NIK: $maskedNik • " + d.optString("dusun", d.optString("alamat", "-")), 11f, MUTED), gap(3))
            item.addView(txt(if (isHadir) "✓ SUDAH HADIR" else "○ BELUM HADIR", 11f, if (isHadir) GREEN else RED, true), gap(6))
            item.addView(txt(waktuText, 11f, MUTED), gap(3))
            list.addView(item, gap(0, 8))
        }
        if (filtered.isEmpty()) list.addView(txt("Tidak ada pemilih yang sesuai dengan filter atau pencarian.", 13f, MUTED))
        if (filtered.size > 500) list.addView(txt("Menampilkan 500 pemilih pertama. Gunakan pencarian untuk mempersempit hasil.", 11f, MUTED))
    }
    private fun attendanceTpsLabel(row: JSONObject): String {
        val d = data(row)
        val n = number(d, row.optString("record_key"))
        return if (n != 9999) String.format(Locale.US, "TPS %03d", n)
            else d.optString("label").ifBlank { d.optString("nama").ifBlank { "TPS" } }
    }

    private fun attendance(v:LinearLayout) {
        status(v)
        v.addView(txt("Daftar Hadir",21f,NAVY,true))
        v.addView(txt("Seluruh pemilih dari semua TPS • hanya-baca",12f,MUTED),gap(3,10))

        val options = listOf("Semua TPS") + tps.sortedBy { number(data(it), it.optString("record_key")) }
            .map { attendanceTpsLabel(it) }.distinct()
        val spinner = Spinner(this)
        spinner.adapter = ArrayAdapter(this, android.R.layout.simple_spinner_dropdown_item, options)
        spinner.setSelection(options.indexOf(selectedTps).coerceAtLeast(0))
        spinner.onItemSelectedListener = object : AdapterView.OnItemSelectedListener {
            override fun onNothingSelected(p:AdapterView<*>?) {}
            override fun onItemSelected(p:AdapterView<*>?, view:View?, pos:Int, id:Long) {
                if (selectedTps != options[pos]) {
                    selectedTps = options[pos]
                    attendancePage = 1
                    attendanceRows(v)
                }
            }
        }
        v.addView(spinner,gap(0,9))

        val tabs = LinearLayout(this).apply { orientation = 0; gravity = Gravity.CENTER }
        listOf("Semua", "Hadir", "Tidak Hadir").forEachIndexed { index, label ->
            val active = attendanceStatus == label
            val item = TextView(this).apply {
                text = label
                textSize = 12f
                gravity = Gravity.CENTER
                setTypeface(typeface, if (active) Typeface.BOLD else Typeface.NORMAL)
                setTextColor(if (active) WHITE else NAVY)
                background = bg(if (active) NAVY else WHITE, 10)
                setPadding(dp(5), dp(11), dp(5), dp(11))
                setOnClickListener {
                    attendanceStatus = label
                    attendancePage = 1
                    for (i in 0 until tabs.childCount) {
                        val child = tabs.getChildAt(i) as TextView
                        val chosen = child.text.toString() == attendanceStatus
                        child.setTextColor(if (chosen) WHITE else NAVY)
                        child.setTypeface(child.typeface, if (chosen) Typeface.BOLD else Typeface.NORMAL)
                        child.background = bg(if (chosen) NAVY else WHITE, 10)
                    }
                    attendanceRows(v)
                }
            }
            tabs.addView(item, LinearLayout.LayoutParams(0, dp(42), 1f).apply {
                if (index > 0) leftMargin = dp(5)
            })
        }
        v.addView(tabs,gap(0,9))

        val search = EditText(this).apply {
            hint = "Cari nama atau NIK pemilih"
            setSingleLine()
            setText(query)
            background = bg(WHITE,10)
            setPadding(dp(12),dp(10),dp(12),dp(10))
            addTextChangedListener(object:android.text.TextWatcher {
                override fun beforeTextChanged(s:CharSequence?,st:Int,c:Int,a:Int) {}
                override fun onTextChanged(s:CharSequence?,st:Int,b:Int,c:Int) {
                    query = s?.toString().orEmpty()
                    attendancePage = 1
                    attendanceSearchTask?.let { attendanceSearchHandler.removeCallbacks(it) }
                    val task = Runnable {
                        attendanceSearchTask = null
                        attendanceRows(v)
                    }
                    attendanceSearchTask = task
                    // Saat kolom dikosongkan, tampilkan kembali 25 data pertama seketika.
                    // Saat mengetik, tunggu jeda singkat agar tidak merender pada setiap karakter.
                    if (query.isBlank()) task.run() else attendanceSearchHandler.postDelayed(task, 120L)
                }
                override fun afterTextChanged(s:android.text.Editable?) {}
            })
        }
        v.addView(search,gap(0,9))
        v.addView(LinearLayout(this).apply { orientation=1; tag="attendance_rows" },gap())
        attendanceRows(v)
    }

    private fun attendanceRows(v:LinearLayout) {
        val list = v.findViewWithTag<LinearLayout>("attendance_rows") ?: return
        list.removeAllViews()
        val chosen = if (selectedTps == "Semua TPS") "" else
            tps.firstOrNull { attendanceTpsLabel(it) == selectedTps }
                ?.let { data(it).optString("id").ifBlank { it.optString("record_key") } } ?: ""
        val q = query.trim().lowercase(Locale.ROOT)
        val digits = q.filter { it.isDigit() }
        val rows = (dpt + dptb).filter { row ->
            val d = data(row)
            val isHadir = d.optString("absensi").equals("Hadir", true)
            val statusMatch = when (attendanceStatus) {
                "Hadir" -> isHadir
                "Tidak Hadir" -> !isHadir
                else -> true
            }
            val name = d.optString("nama").trim().lowercase(Locale.ROOT)
            val nik = d.optString("nik").filter { it.isDigit() }
            statusMatch &&
                (chosen.isBlank() || d.optString("tpsId") == chosen) &&
                (q.isBlank() || name.contains(q) || (digits.isNotBlank() && nik.contains(digits)))
        }.let { filtered ->
            if (attendanceStatus == "Hadir") filtered.sortedByDescending { data(it).optLong("waktuPencoblosan",0) }
            else filtered.sortedBy { data(it).optString("nama").trim().lowercase(Locale("id","ID")) }
        }

        val hadirCount = rows.count { data(it).optString("absensi").equals("Hadir",true) }
        val belumCount = rows.size - hadirCount
        val countLabel = when (attendanceStatus) {
            "Hadir" -> "${rows.size} pemilih sudah hadir"
            "Tidak Hadir" -> "${rows.size} pemilih belum hadir"
            else -> "${rows.size} pemilih • Hadir $hadirCount • Belum hadir $belumCount"
        }
        list.addView(txt(countLabel,12f,if (attendanceStatus=="Hadir") GREEN else if(attendanceStatus=="Tidak Hadir") RED else NAVY,true),gap(0,7))

        val pageSize = 25
        val visibleCount = minOf(rows.size, attendancePage * pageSize)
        rows.take(visibleCount).forEach { row ->
            val d = data(row)
            val tpsId = d.optString("tpsId")
            val tpsRow = tps.firstOrNull {
                data(it).optString("id").ifBlank { it.optString("record_key") } == tpsId
            }
            val label = tpsRow?.let { attendanceTpsLabel(it) } ?: tpsId.ifBlank { "TPS tidak diketahui" }
            val rawNik = d.optString("nik","")
            val maskedNik = if (rawNik.length >= 8) rawNik.take(4) + "********" + rawNik.takeLast(4) else rawNik.ifBlank { "-" }
            val millis = d.optLong("waktuPencoblosan",0)
            val isHadir = d.optString("absensi").equals("Hadir",true)
            val waktu = if (isHadir && millis > 0)
                SimpleDateFormat("dd-MM-yyyy HH:mm:ss",Locale("id","ID")).format(Date(millis))
                else if (isHadir) "Waktu hadir tidak tercatat" else "Belum melakukan pencoblosan"

            val c = card().apply { setPadding(dp(10), dp(8), dp(10), dp(8)); elevation = 0f }
            val header = LinearLayout(this).apply { orientation = 0; gravity = Gravity.CENTER_VERTICAL }
            header.addView(txt(d.optString("nama","Tanpa nama"),13f,NAVY,true), LinearLayout.LayoutParams(0,-2,1f))
            header.addView(txt(if (isHadir) "HADIR" else "TIDAK HADIR",10f,if(isHadir) GREEN else RED,true))
            c.addView(header)
            c.addView(txt("NIK: $maskedNik • $label",10f,MUTED),gap(2))
            c.addView(txt(if (isHadir) "Waktu: $waktu" else "Belum melakukan pencoblosan",10f,MUTED),gap(2))
            list.addView(c,gap(0,5))
        }
        if (rows.isEmpty()) {
            list.addView(txt("Tidak ada data pemilih yang sesuai dengan pilihan TPS, TAB, atau pencarian.",13f,MUTED))
        } else if (visibleCount < rows.size) {
            list.addView(btn("Tampilkan 25 berikutnya") {
                attendancePage += 1
                attendanceRows(v)
            },gap(8,8))
            list.addView(txt("Menampilkan $visibleCount dari ${rows.size} pemilih",10f,MUTED))
        } else {
            list.addView(txt("Menampilkan ${rows.size} pemilih",10f,MUTED))
        }
    }
    private fun recap(v:LinearLayout) {
        status(v)
        v.addView(txt("Rekap Perhitungan Suara",21f,NAVY,true))
        v.addView(txt("Rincian hasil masing-masing TPS",12f,MUTED),gap(3,12))

        data class RecapItem(
            val source: JSONObject,
            val id: String,
            val label: String,
            val hasil: JSONObject,
            val hadir: Int,
            val total: Int,
            val selisih: Int
        )

        val items = tps.sortedBy { number(data(it), it.optString("record_key")) }.map { r ->
            val d = data(r)
            val id = d.optString("id").ifBlank { r.optString("record_key") }
            val row = quick.firstOrNull {
                data(it).optString("tpsId") == id || it.optString("record_key") == id
            }
            val h = data(row ?: JSONObject()).optJSONObject("hasil") ?: JSONObject()
            val hadir = (dpt + dptb).count {
                data(it).optString("tpsId") == id &&
                    data(it).optString("absensi").equals("Hadir", true)
            }
            val total = calon.indices.sumOf {
                h.optInt(String.format(Locale.US, "%02d", it + 1), 0)
            } + h.optInt("TIDAK_SAH", 0)
            val nomor = number(d, r.optString("record_key"))
            val label = if (nomor != 9999) String.format(Locale.US, "TPS %03d", nomor)
                else d.optString("label").ifBlank { d.optString("nama", "TPS") }
            RecapItem(d, id, label, h, hadir, total, total - hadir)
        }

        val totalTercatat = items.sumOf { it.total }
        val totalHadir = items.sumOf { it.hadir }
        val selisihTotal = totalTercatat - totalHadir
        fun selisihText(value: Int): String = when {
            value > 0 -> "+$value"
            value < 0 -> value.toString()
            else -> "0"
        }
        val summaryCard = card()
        fun summaryRow(label: String, value: String, color: Int = NAVY, bold: Boolean = false) {
            val line = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
            }
            line.addView(txt(label, 12f, color, bold), LinearLayout.LayoutParams(0, -2, 1f))
            line.addView(txt(":", 12f, color, bold), LinearLayout.LayoutParams(dp(12), -2))
            line.addView(txt(value, 12f, color, bold), LinearLayout.LayoutParams(-2, -2))
            summaryCard.addView(line, gap(4))
        }

        summaryRow("Total Suara Tercatat", "$totalTercatat suara", BLUE, true)
        summaryRow("Total Pemilih Hadir", "$totalHadir orang", GREEN, true)

        val filterRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        filterRow.addView(txt("Selisih", 12f, NAVY, true), LinearLayout.LayoutParams(0, -2, 1f))
        filterRow.addView(txt(":", 12f, NAVY, true), LinearLayout.LayoutParams(dp(12), -2))
        filterRow.addView(txt(selisihText(selisihTotal), 14f,
            if (selisihTotal > 0) RED else NAVY, true), LinearLayout.LayoutParams(-2, -2))
        val filter = Spinner(this).apply {
            adapter = ArrayAdapter(
                this@MainActivity,
                android.R.layout.simple_spinner_item,
                listOf("Semua TPS", "0 / −", "+")
            ).also { it.setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item) }
            setSelection(listOf("Semua TPS", "0 / −", "+").indexOf(recapFilter).coerceAtLeast(0))
            layoutParams = LinearLayout.LayoutParams(dp(132), dp(42)).apply {
                leftMargin = dp(8)
            }
        }
        filterRow.addView(filter)
        summaryCard.addView(filterRow, gap(5))
        v.addView(summaryCard, gap(0, 10))

        filter.onItemSelectedListener = object : android.widget.AdapterView.OnItemSelectedListener {
            override fun onNothingSelected(parent: android.widget.AdapterView<*>?) = Unit
            override fun onItemSelected(
                parent: android.widget.AdapterView<*>?,
                view: View?,
                position: Int,
                id: Long
            ) {
                val selected = listOf("Semua TPS", "0 / −", "+")[position]
                if (selected != recapFilter) {
                    recapFilter = selected
                    v.removeAllViews()
                    recap(v)
                }
            }
        }

        val visibleItems = when (recapFilter) {
            "0 / −" -> items.filter { it.selisih <= 0 }
            "+" -> items.filter { it.selisih > 0 }
            else -> items
        }
        if (visibleItems.isEmpty()) {
            v.addView(txt("Tidak ada TPS yang sesuai dengan filter selisih ini.", 12f, MUTED),
                gap(8, 8))
        }
        visibleItems.forEach { item ->
            val c = card()
            c.addView(txt(item.label,16f,NAVY,true))

            fun recapRow(labelText:String, valueText:String, color:Int = NAVY, bold:Boolean = false) {
                val line = LinearLayout(this).apply {
                    orientation = LinearLayout.HORIZONTAL
                    gravity = Gravity.CENTER_VERTICAL
                }
                line.addView(txt(labelText,12f,color,bold), LinearLayout.LayoutParams(dp(126),-2))
                line.addView(txt(":",12f,color,bold), LinearLayout.LayoutParams(dp(12),-2))
                line.addView(txt(valueText,12f,color,bold), LinearLayout.LayoutParams(0,-2,1f))
                c.addView(line,gap(4))
            }
            calon.forEachIndexed { i, ca ->
                val key = String.format(Locale.US,"%02d",i+1)
                recapRow(key + " • " + data(ca).optString("nama","Calon"),
                    item.hasil.optInt(key,0).toString() + " suara")
            }
            recapRow("Tidak Sah",item.hasil.optInt("TIDAK_SAH",0).toString() + " suara",MUTED)
            c.addView(View(this).apply { setBackgroundColor(0xFFE2E8F0.toInt()) },
                LinearLayout.LayoutParams(-1,dp(1)).apply { topMargin=dp(9); bottomMargin=dp(5) })
            recapRow("Pemilih Hadir",item.hadir.toString() + " orang",GREEN,true)
            c.addView(View(this).apply { setBackgroundColor(0xFFE2E8F0.toInt()) },
                LinearLayout.LayoutParams(-1,dp(1)).apply { topMargin=dp(9); bottomMargin=dp(5) })
            recapRow("Total Suara Tercatat",item.total.toString() + " suara",BLUE,true)
            recapRow("Selisih",selisihText(item.selisih),
                if (item.selisih > 0) RED else NAVY,true)
            v.addView(c,gap(0,9))
        }
    }
    private fun fetchCalonPhoto(path:String):android.graphics.Bitmap? {
        var conn:HttpURLConnection?=null
        try {
            conn=URL(MEDIA).openConnection() as HttpURLConnection
            conn.requestMethod="POST";conn.connectTimeout=12000;conn.readTimeout=30000;conn.doOutput=true
            conn.setRequestProperty("apikey",KEY);conn.setRequestProperty("Authorization","Bearer $token")
            conn.setRequestProperty("x-operation","sign");conn.setRequestProperty("x-object-path",path)
            conn.outputStream.use { }
            val code=conn.responseCode
            val raw=(if(code in 200..299)conn.inputStream else conn.errorStream).bufferedReader().use{it.readText()}
            if(code !in 200..299)return null
            val signed=JSONObject(raw).optString("url")
            if(signed.isBlank())return null
            val imageConn=URL(signed).openConnection() as HttpURLConnection
            try {
                imageConn.connectTimeout=12000;imageConn.readTimeout=30000
                return imageConn.inputStream.use{android.graphics.BitmapFactory.decodeStream(it)}
            } finally { imageConn.disconnect() }
        } catch(_:Exception) { return null }
        finally { conn?.disconnect() }
    }
    private fun bindCalonPhoto(view:ImageView,path:String) {
        calonPhotoCache[path]?.let { view.setImageBitmap(it);return }
        calonPhotoViews.getOrPut(path){mutableListOf()}.add(view)
        if(calonPhotoRequests.add(path))io.execute {
            val bitmap=fetchCalonPhoto(path)
            runOnUiThread {
                if(bitmap!=null) {
                    calonPhotoCache[path]=bitmap
                    calonPhotoViews[path]?.forEach { it.setImageBitmap(bitmap) }
                }
                calonPhotoRequests.remove(path)
            }
        }
    }
    private fun totalVotes(v:LinearLayout) {
        calonPhotoViews.clear()
        v.addView(txt("Total Perolehan Suara",21f,NAVY,true))
        val sums=IntArray(calon.size);var invalid=0
        quick.forEach{val h=data(it).optJSONObject("hasil")?:JSONObject();calon.indices.forEach{i->sums[i]+=h.optInt(String.format(Locale.US,"%02d",i+1),0)};invalid+=h.optInt("TIDAK_SAH",0)}
        val total=sums.sum()+invalid
        val summary=LinearLayout(this).apply {
            orientation=0;gravity=Gravity.CENTER_VERTICAL;setPadding(dp(12),dp(8),dp(12),dp(8));background=bg(WHITE,12);elevation=dp(1).toFloat()
        }
        summary.addView(txt("TOTAL SUARA TERCATAT",10f,MUTED,true),LinearLayout.LayoutParams(0,-2,1f))
        summary.addView(txt(String.format(Locale.US,"%,d",total),25f,NAVY,true))
        v.addView(summary,gap(5,7))
        val ordered=calon.indices.sortedWith(compareByDescending<Int>{sums[it]}.thenBy{it})
        ordered.forEach { i ->
            val ca=data(calon[i]);val n=sums[i]
            val item=LinearLayout(this).apply {
                orientation=1;setPadding(dp(8),dp(6),dp(8),dp(6));background=bg(WHITE,11);elevation=dp(1).toFloat()
            }
            val row=LinearLayout(this).apply { orientation=0;gravity=Gravity.CENTER_VERTICAL }
            val photo=ImageView(this).apply {
                scaleType=ImageView.ScaleType.CENTER_CROP
                background=bg(BG,7);contentDescription="Foto Calon "+String.format(Locale.US,"%02d",i+1)
            }
            row.addView(photo,LinearLayout.LayoutParams(dp(44),dp(52)))
            val identity=LinearLayout(this).apply { orientation=1;gravity=Gravity.CENTER_VERTICAL }
            identity.addView(txt("Calon "+String.format(Locale.US,"%02d",i+1),13f,NAVY,true))
            identity.addView(txt(ca.optString("nama","Nama calon belum tersedia"),10f,MUTED),gap(1))
            row.addView(identity,LinearLayout.LayoutParams(0,-2,1f).apply{leftMargin=dp(8)})
            val result=LinearLayout(this).apply { orientation=1;gravity=Gravity.END or Gravity.CENTER_VERTICAL }
            result.addView(txt(String.format(Locale.US,"%,d suara",n),15f,NAVY,true).apply{gravity=Gravity.END})
            result.addView(txt(percent(n,total),12f,GREEN,true).apply{gravity=Gravity.END},gap(1))
            row.addView(result,LinearLayout.LayoutParams(dp(88),-2))
            item.addView(row)
            item.addView(ProgressBar(this,null,android.R.attr.progressBarStyleHorizontal).apply {
                max=1000;progress=if(total==0)0 else (n*1000/total).coerceIn(0,1000)
                progressTintList=android.content.res.ColorStateList.valueOf(GREEN)
                progressBackgroundTintList=android.content.res.ColorStateList.valueOf(0xFFE5EAF0.toInt())
            },LinearLayout.LayoutParams(-1,dp(4)).apply{topMargin=dp(5)})
            v.addView(item,gap(0,5))
            val photoPath=ca.optJSONObject("media")?.optJSONObject("foto")?.optString("path").orEmpty()
            if(photoPath.isNotBlank())bindCalonPhoto(photo,photoPath)
            else photo.setImageResource(android.R.drawable.ic_menu_camera)
        }
        val invalidRow=LinearLayout(this).apply {
            orientation=0;gravity=Gravity.CENTER_VERTICAL;setPadding(dp(10),dp(5),dp(10),dp(5));background=bg(WHITE,9)
        }
        invalidRow.addView(txt("Suara Tidak Sah",11f,MUTED,true),LinearLayout.LayoutParams(0,-2,1f))
        invalidRow.addView(txt(String.format(Locale.US,"%,d suara",invalid),12f,RED,true))
        v.addView(invalidRow,gap(1))
    }
    private fun toast(s:String)=Toast.makeText(this,s,Toast.LENGTH_SHORT).show()
    private fun logout() {
        scope.launch {
            try{withContext(Dispatchers.IO){post(LOGIN,JSONObject().put("action","logout"),token)}}catch(_:Exception){}
            token="";getPreferences(0).edit().remove("token").apply()
            try{channel?.let{supabase.realtime.removeChannel(it)}}catch(_:Exception){}
            loginScreen()
        }
    }
    override fun onResume() {
        super.onResume()
        activityVisible = true
        if (root != null) {
            if (System.currentTimeMillis() - lastLoad >= 12000L && !busy) load()
            realtime()
            scheduleSafetyRefresh()
        }
    }
    override fun onPause() {
        activityVisible = false
        refreshTask?.let { refreshHandler.removeCallbacks(it) }
        super.onPause()
    }
    override fun onDestroy(){
        attendanceSearchTask?.let { attendanceSearchHandler.removeCallbacks(it) }
        refreshTask?.let { refreshHandler.removeCallbacks(it) }
        realtimeJob?.cancel()
        super.onDestroy();scope.cancel();io.shutdownNow()
    }
}
