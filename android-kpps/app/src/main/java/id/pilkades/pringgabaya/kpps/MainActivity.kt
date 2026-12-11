package id.pilkades.pringgabaya.kpps

import android.app.Activity
import android.graphics.Color
import android.graphics.Typeface
import android.os.Bundle
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.InputMethodManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.widget.*
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.util.concurrent.Executors

class MainActivity : Activity() {
    companion object {
        private const val LOGIN_URL = "https://ynvxmbxkxqsrwtnrdyhp.supabase.co/functions/v1/login-username"
        private const val DATA_URL = "https://ynvxmbxkxqsrwtnrdyhp.supabase.co/functions/v1/pilkades-data-sync"
        private const val API_KEY = "sb_publishable_08YHRSUcnnksORSL-mluzw_MfAtrxJE"
        private const val PREFS = "kpps_session"
        private const val NAVY = 0xFF102C59.toInt()
        private const val BLUE = 0xFF3978E8.toInt()
        private const val BG = 0xFFF2F5FA.toInt()
        private const val INK = 0xFF24364B.toInt()
        private const val MUTED = 0xFF718096.toInt()
        private const val GREEN = 0xFF16845D.toInt()
        private const val RED = 0xFFD9535D.toInt()
        private const val WHITE = Color.WHITE
    }

    private val io = Executors.newSingleThreadExecutor()
    private val records = mutableListOf<JSONObject>()
    private var versions = mutableMapOf<String, Long>()
    private var token = ""
    private var petugas = JSONObject()
    private var assignment = JSONObject()
    private var tps = JSONObject()
    private var activeTab = "home"
    private var root: LinearLayout? = null
    private var content: LinearLayout? = null
    private var searchText = ""
    private var loading = false
    private var loadedTotal = 0
    private var searchBox: EditText? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.statusBarColor = NAVY
        window.navigationBarColor = NAVY
        token = getSharedPreferences(PREFS, MODE_PRIVATE).getString("token", "") ?: ""
        if (token.isBlank()) showLogin() else verifySession()
    }

    private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()
    private fun text(value: String, size: Float, color: Int = INK, bold: Boolean = false): TextView =
        TextView(this).apply {
            this.text = value
            textSize = size
            setTextColor(color)
            if (bold) setTypeface(typeface, Typeface.BOLD)
        }

    private fun card(): LinearLayout = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        setPadding(dp(16), dp(14), dp(16), dp(14))
        setBackgroundColor(WHITE)
        elevation = dp(2).toFloat()
        background = rounded(WHITE, 16)
    }

    private fun rounded(color: Int, radius: Int): android.graphics.drawable.Drawable =
        android.graphics.drawable.GradientDrawable().apply {
            setColor(color)
            cornerRadius = dp(radius).toFloat()
        }

    private fun button(label: String, color: Int = BLUE, onClick: () -> Unit): Button =
        Button(this).apply {
            text = label
            isAllCaps = false
            textSize = 13f
            setTextColor(WHITE)
            background = rounded(color, 12)
            setPadding(dp(14), 0, dp(14), 0)
            setOnClickListener { onClick() }
        }

    private fun showLogin(message: String = "") {
        val page = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setPadding(dp(26), dp(24), dp(26), dp(24))
            setBackgroundColor(BG)
        }
        val logo = text("PILKADES", 13f, BLUE, true).apply { letterSpacing = .18f }
        val title = text("KPPS PRINGGABAYA", 25f, NAVY, true)
        val subtitle = text("Aplikasi Petugas Kelompok Penyelenggara Pemungutan Suara", 14f, MUTED)
        val user = EditText(this).apply {
            hint = "Username petugas"
            singleLine = true
            setPadding(dp(14), dp(12), dp(14), dp(12))
            background = rounded(WHITE, 12)
        }
        val pass = EditText(this).apply {
            hint = "Password"
            singleLine = true
            inputType = 129
            setPadding(dp(14), dp(12), dp(14), dp(12))
            background = rounded(WHITE, 12)
        }
        val info = text(message, 13f, RED)
        val login = button("Masuk ke Aplikasi", NAVY) {
            val username = user.text.toString().trim()
            val password = pass.text.toString()
            if (username.isBlank() || password.isBlank()) {
                info.text = "Username dan password wajib diisi."
            } else {
                info.text = "Memverifikasi akun..."
                setBusy(login = true)
                io.execute {
                    try {
                        val result = post(LOGIN_URL, JSONObject().put("action", "login")
                            .put("username", username).put("password", password), "")
                        token = result.getString("token")
                        petugas = result.getJSONObject("petugas")
                        getSharedPreferences(PREFS, MODE_PRIVATE).edit().putString("token", token).apply()
                        runOnUiThread { loadAssignmentAndData() }
                    } catch (e: Exception) {
                        runOnUiThread {
                            info.text = e.message ?: "Login gagal."
                            setBusy(login = false)
                        }
                    }
                }
            }
        }
        page.addView(logo)
        page.addView(title, margin(0, 8, 0, 6))
        page.addView(subtitle, margin(0, 0, 0, 28))
        page.addView(user, fullWidth(54))
        page.addView(pass, marginFull(0, 12, 0, 12, 54))
        page.addView(info, margin(0, 0, 0, 12))
        page.addView(login, fullWidth(52))
        page.addView(text("Terhubung ke data pusat Pilkades Pringgabaya", 12f, MUTED), margin(0, 20, 0, 0))
        setContentView(page)
        login.isEnabled = true
    }

    private fun setBusy(login: Boolean) {
        // Busy state is communicated in the screen; network work runs off the UI thread.
    }

    private fun verifySession() {
        io.execute {
            try {
                val me = post(LOGIN_URL, JSONObject().put("action", "me"), token)
                petugas = me.getJSONObject("petugas")
                runOnUiThread { loadAssignmentAndData() }
            } catch (_: Exception) {
                token = ""
                getSharedPreferences(PREFS, MODE_PRIVATE).edit().remove("token").apply()
                runOnUiThread { showLogin("Sesi berakhir. Silakan login kembali.") }
            }
        }
    }

    private fun loadAssignmentAndData() {
        showLoading("Memuat penugasan TPS...")
        io.execute {
            try {
                val result = post(DATA_URL, JSONObject().put("action", "assignment"), token)
                assignment = result.getJSONObject("assignment")
                tps = assignment.getJSONObject("tps")
                val all = mutableListOf<JSONObject>()
                var offset = 0
                var total = 0
                do {
                    val page = post(DATA_URL, JSONObject().put("action", "list")
                        .put("dataset", "dpt_aktif").put("limit", 500).put("offset", offset), token)
                    val batch = page.optJSONArray("records") ?: JSONArray()
                    total = page.optInt("total", total)
                    for (i in 0 until batch.length()) all.add(batch.getJSONObject(i))
                    offset += batch.length()
                    runOnUiThread { showLoading("Memuat data pemilih $offset dari $total...") }
                    if (batch.length() == 0) break
                } while (offset < total)
                synchronized(records) {
                    records.clear()
                    records.addAll(all)
                    versions.clear()
                    all.forEach { versions[it.optString("record_key")] = it.optLong("version", 1L) }
                    loadedTotal = total
                }
                runOnUiThread { showApp() }
            } catch (e: Exception) {
                runOnUiThread { showError(e.message ?: "Gagal memuat data TPS.") }
            }
        }
    }

    private fun showLoading(message: String) {
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setPadding(dp(24), dp(24), dp(24), dp(24))
            setBackgroundColor(BG)
        }
        box.addView(text("KPPS PRINGGABAYA", 22f, NAVY, true))
        box.addView(ProgressBar(this), margin(0, 22, 0, 14))
        box.addView(text(message, 14f, MUTED))
        setContentView(box)
    }

    private fun showError(message: String) {
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setPadding(dp(24), dp(24), dp(24), dp(24))
            setBackgroundColor(BG)
        }
        box.addView(text("Data belum dapat dimuat", 21f, NAVY, true))
        box.addView(text(message, 14f, RED), margin(0, 12, 0, 18))
        box.addView(button("Coba lagi", NAVY) { loadAssignmentAndData() }, fullWidth(50))
        box.addView(button("Keluar", MUTED) { logout() }, marginFull(0, 12, 0, 0, 50))
        setContentView(box)
    }

    private fun showApp() {
        root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(BG)
        }
        val top = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(20), dp(14), dp(20), dp(14))
            setBackgroundColor(NAVY)
        }
        top.addView(text("PILKADES DIGITAL", 11f, 0xFFB9D2FF.toInt(), true))
        top.addView(text("KPPS PRINGGABAYA", 19f, WHITE, true), margin(0, 3, 0, 0))
        top.addView(text("${petugas.optString("nama", "Petugas")}  •  ${tps.optString("label", "TPS")}", 12f, 0xFFE0E9F8.toInt()), margin(0, 4, 0, 0))
        root!!.addView(top)
        content = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(16), dp(16), dp(16), dp(12))
        }
        val scroll = ScrollView(this)
        scroll.addView(content)
        root!!.addView(scroll, LinearLayout.LayoutParams(-1, 0, 1f))
        val nav = LinearLayout(this).apply {
            setBackgroundColor(WHITE)
            elevation = dp(8).toFloat()
            gravity = Gravity.CENTER
        }
        listOf("home" to "Beranda", "attendance" to "Daftar Hadir", "recap" to "Rekap TPS").forEach { (key, label) ->
            val item = TextView(this).apply {
                text = (if (key == "home") "⌂\n" else if (key == "attendance") "✓\n" else "▤\n") + label
                textSize = 11f
                gravity = Gravity.CENTER
                setTextColor(if (activeTab == key) BLUE else MUTED)
                setPadding(dp(4), dp(9), dp(4), dp(8))
                setOnClickListener { activeTab = key; renderTab() }
            }
            nav.addView(item, LinearLayout.LayoutParams(0, dp(58), 1f))
        }
        root!!.addView(nav)
        setContentView(root)
        renderTab()
    }

    private fun renderTab() {
        val panel = content ?: return
        panel.removeAllViews()
        when (activeTab) {
            "home" -> renderHome(panel)
            "attendance" -> renderAttendance(panel)
            else -> renderRecap(panel)
        }
        (root?.getChildAt(2) as? LinearLayout)?.let { nav ->
            for (i in 0 until nav.childCount) {
                val v = nav.getChildAt(i) as TextView
                v.setTextColor(if (i == listOf("home", "attendance", "recap").indexOf(activeTab)) BLUE else MUTED)
            }
        }
    }

    private fun renderHome(panel: LinearLayout) {
        val total = records.size
        val hadir = records.count { data(it).optString("absensi") == "Hadir" }
        val belum = total - hadir
        panel.addView(text("Selamat bertugas,", 14f, MUTED))
        panel.addView(text(petugas.optString("nama", "Petugas KPPS"), 25f, NAVY, true), margin(0, 2, 0, 14))
        val tpsCard = card()
        tpsCard.addView(text("LOKASI PENUGASAN", 10f, MUTED, true))
        tpsCard.addView(text(tps.optString("label", "TPS"), 27f, NAVY, true), margin(0, 4, 0, 2))
        tpsCard.addView(text(tps.optString("dusun", tps.optString("nama", "Desa Pringgabaya")), 13f, MUTED))
        panel.addView(tpsCard, margin(0, 0, 0, 14))
        panel.addView(text("Ringkasan kehadiran", 17f, NAVY, true), margin(0, 0, 0, 10))
        val stats = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        stats.addView(statCard("Jumlah DPT", total.toString(), BLUE), LinearLayout.LayoutParams(0, dp(100), 1f))
        stats.addView(statCard("Sudah hadir", hadir.toString(), GREEN), marginWeight(8, 0, 0, 0, 1f, 100))
        stats.addView(statCard("Belum hadir", belum.toString(), RED), marginWeight(8, 0, 0, 0, 1f, 100))
        panel.addView(stats)
        panel.addView(button("Buka Daftar Hadir", NAVY) { activeTab = "attendance"; renderTab() }, marginFull(0, 16, 0, 0, 52))
        panel.addView(text("Data diperbarui dari Supabase • ${records.size} data pemilih dimuat", 11f, MUTED), margin(0, 14, 0, 0))
    }

    private fun statCard(label: String, value: String, accent: Int): LinearLayout {
        val c = card()
        c.addView(text(label, 10f, MUTED))
        c.addView(text(value, 23f, accent, true), margin(0, 8, 0, 0))
        return c
    }

    private fun renderAttendance(panel: LinearLayout) {
        panel.addView(text("Daftar Hadir Pemilih", 22f, NAVY, true))
        panel.addView(text("${tps.optString("label", "TPS")} • ${records.size} pemilih", 12f, MUTED), margin(0, 3, 0, 12))
        val search = EditText(this).apply {
            hint = "Cari nama atau NIK pemilih"
            singleLine = true
            setText(searchText)
            setPadding(dp(14), dp(10), dp(14), dp(10))
            background = rounded(WHITE, 12)
            addTextChangedListener(object : android.text.TextWatcher {
                override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) {}
                override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {
                    searchText = s?.toString().orEmpty()
                    renderAttendanceRows(panel)
                }
                override fun afterTextChanged(s: android.text.Editable?) {}
            })
        }
        searchBox = search
        panel.addView(search, fullWidth(52))
        val list = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; tag = "rows" }
        panel.addView(list, margin(0, 12, 0, 0))
        renderAttendanceRows(panel)
    }

    private fun renderAttendanceRows(panel: LinearLayout) {
        val list = panel.findViewWithTag<LinearLayout>("rows") ?: return
        list.removeAllViews()
        val q = searchText.trim().lowercase()
        val filtered = records.filter {
            val d = data(it)
            q.isBlank() || d.optString("nama").lowercase().contains(q) ||
                d.optString("nik").lowercase().contains(q)
        }
        if (filtered.isEmpty()) {
            list.addView(text("Pemilih tidak ditemukan.", 14f, MUTED))
            return
        }
        filtered.take(250).forEach { row ->
            val d = data(row)
            val name = d.optString("nama", "Tanpa nama")
            val nik = d.optString("nik", "NIK tidak tersedia")
            val status = d.optString("absensi", "Tidak Hadir")
            val item = card()
            item.addView(text(name, 15f, NAVY, true))
            item.addView(text("$nik • ${d.optString("dusun", d.optString("alamat", ""))}", 11f, MUTED), margin(0, 3, 0, 9))
            val action = LinearLayout(this).apply { gravity = Gravity.CENTER_VERTICAL }
            action.addView(text(if (status == "Hadir") "✓ SUDAH HADIR" else "○ BELUM HADIR", 11f, if (status == "Hadir") GREEN else MUTED, true), LinearLayout.LayoutParams(0, -2, 1f))
            action.addView(button(if (status == "Hadir") "Batalkan" else "Tandai Hadir", if (status == "Hadir") MUTED else GREEN) {
                updateAttendance(row, if (status == "Hadir") "Tidak Hadir" else "Hadir")
            })
            item.addView(action)
            list.addView(item, margin(0, 0, 0, 9))
        }
        if (filtered.size > 250) list.addView(text("Menampilkan 250 hasil teratas. Persempit pencarian untuk menemukan pemilih.", 11f, MUTED))
    }

    private fun updateAttendance(row: JSONObject, status: String) {
        val d = data(row)
        val key = row.optString("record_key")
        if (key.isBlank()) { toast("ID pemilih tidak valid."); return }
        val previous = JSONObject(d.toString())
        val now = System.currentTimeMillis()
        d.put("absensi", status)
        d.put("waktuPencoblosan", if (status == "Hadir") if (previous.optLong("waktuPencoblosan") > 0) previous.optLong("waktuPencoblosan") else now else 0)
        d.put("absensiKoreksiTerbuka", false)
        d.put("absensiKunciPada", if (status == "Hadir") now + 3000 else 0)
        io.execute {
            try {
                val body = JSONObject().put("action", "upsert").put("dataset", "dpt_aktif")
                    .put("records", JSONArray().put(JSONObject()
                        .put("record_key", key)
                        .put("expected_version", versions[key] ?: row.optLong("version", 1L))
                        .put("data", d)))
                val result = post(DATA_URL, body, token)
                if (result.optInt("conflict_count") > 0) throw IllegalStateException("Data berubah di perangkat lain. Muat ulang sebelum mencoba lagi.")
                val saved = result.optJSONArray("saved")?.optJSONObject(0)
                    ?: throw IllegalStateException("Penyimpanan belum terverifikasi.")
                versions[key] = saved.optLong("version", (versions[key] ?: 1L) + 1L)
                row.put("version", versions[key]!!)
                runOnUiThread { toast("Kehadiran berhasil disimpan."); renderTab() }
            } catch (e: Exception) {
                d.put("absensi", previous.optString("absensi"))
                d.put("waktuPencoblosan", previous.optLong("waktuPencoblosan"))
                d.put("absensiKoreksiTerbuka", previous.optBoolean("absensiKoreksiTerbuka"))
                d.put("absensiKunciPada", previous.optLong("absensiKunciPada"))
                runOnUiThread { toast(e.message ?: "Gagal menyimpan kehadiran."); renderTab() }
            }
        }
        toast("Menyimpan kehadiran...")
        renderTab()
    }

    private fun renderRecap(panel: LinearLayout) {
        val total = records.size
        val hadir = records.count { data(it).optString("absensi") == "Hadir" }
        val belum = total - hadir
        val percent = if (total > 0) hadir * 100 / total else 0
        panel.addView(text("Rekapitulasi TPS", 22f, NAVY, true))
        panel.addView(text("Ringkasan langsung dari data pusat", 12f, MUTED), margin(0, 3, 0, 14))
        val main = card()
        main.addView(text(tps.optString("label", "TPS"), 13f, MUTED, true))
        main.addView(text("$percent%", 42f, NAVY, true), margin(0, 4, 0, 2))
        main.addView(text("Persentase pemilih yang hadir", 12f, MUTED))
        val progress = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
            max = 100
            this.progress = percent
            progressTintList = android.content.res.ColorStateList.valueOf(GREEN)
        }
        main.addView(progress, marginFull(0, 14, 0, 0, 10))
        panel.addView(main)
        panel.addView(statCard("Total DPT", total.toString(), BLUE), margin(0, 12, 0, 8))
        panel.addView(statCard("Hadir", hadir.toString(), GREEN), margin(0, 0, 0, 8))
        panel.addView(statCard("Belum hadir", belum.toString(), RED), margin(0, 0, 0, 8))
        panel.addView(button("Muat ulang data", NAVY) { loadAssignmentAndData() }, marginFull(0, 14, 0, 0, 50))
    }

    private fun data(row: JSONObject): JSONObject = row.optJSONObject("data") ?: JSONObject()

    private fun post(endpoint: String, body: JSONObject, bearer: String): JSONObject {
        val conn = (URL(endpoint).openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            connectTimeout = 20000
            readTimeout = 45000
            doOutput = true
            setRequestProperty("Content-Type", "application/json")
            setRequestProperty("apikey", API_KEY)
            if (bearer.isNotBlank()) setRequestProperty("Authorization", "Bearer $bearer")
        }
        try {
            conn.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
            val stream = if (conn.responseCode in 200..299) conn.inputStream else conn.errorStream
            val response = stream.bufferedReader().use { it.readText() }
            val json = JSONObject(response)
            if (conn.responseCode !in 200..299 || json.has("error")) {
                throw IllegalStateException(json.optString("error", "Permintaan server gagal."))
            }
            return json
        } finally {
            conn.disconnect()
        }
    }

    private fun logout() {
        io.execute {
            try { post(LOGIN_URL, JSONObject().put("action", "logout"), token) } catch (_: Exception) {}
            token = ""
            getSharedPreferences(PREFS, MODE_PRIVATE).edit().clear().apply()
            runOnUiThread { showLogin("Anda sudah keluar dari aplikasi.") }
        }
    }

    private fun toast(message: String) = Toast.makeText(this, message, Toast.LENGTH_SHORT).show()

    private fun margin(l: Int, t: Int, r: Int, b: Int): LinearLayout.LayoutParams =
        LinearLayout.LayoutParams(-1, -2).apply { setMargins(dp(l), dp(t), dp(r), dp(b)) }
    private fun fullWidth(height: Int) = LinearLayout.LayoutParams(-1, dp(height))
    private fun marginFull(l: Int, t: Int, r: Int, b: Int, height: Int) =
        LinearLayout.LayoutParams(-1, dp(height)).apply { setMargins(dp(l), dp(t), dp(r), dp(b)) }
    private fun marginWeight(l: Int, t: Int, r: Int, b: Int, weight: Float, height: Int) =
        LinearLayout.LayoutParams(0, dp(height), weight).apply { setMargins(dp(l), dp(t), dp(r), dp(b)) }

    override fun onBackPressed() {
        if (activeTab != "home" && root != null) {
            activeTab = "home"
            renderTab()
        } else {
            super.onBackPressed()
        }
    }

    override fun onDestroy() {
        io.shutdown()
        super.onDestroy()
    }
}
