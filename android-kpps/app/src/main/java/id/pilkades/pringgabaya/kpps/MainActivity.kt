package id.pilkades.pringgabaya.kpps

import android.app.Activity
import android.graphics.Color
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Typeface
import android.os.Bundle
import android.os.Handler
import android.os.Looper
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
import java.text.Collator
import java.util.Locale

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
    private val dptbRecords = mutableListOf<JSONObject>()
    private var versions = mutableMapOf<String, Long>()
    private var token = ""
    private var petugas = JSONObject()
    private var assignment = JSONObject()
    private var tps = JSONObject()
    private var activeTab = "home"
    private var root: LinearLayout? = null
    private var content: LinearLayout? = null
    private var searchText = ""
    private var attendanceFilter = "Semua"
    private var attendanceDisplayLimit = 250
    private var loading = false
    private var loadedTotal = 0
    private var searchBox: EditText? = null
    private val candidates = mutableListOf<JSONObject>()
    private val candidatePhotoCache = mutableMapOf<String, Bitmap>()
    private val candidatePhotoLoading = mutableSetOf<String>()
    private var quickCountRecord = JSONObject()
    private var quickCountVersion = 0L
    private var quickCountSaving = false
    private val dptbRefreshHandler = Handler(Looper.getMainLooper())
    private var dptbRefreshRunning = false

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
            setPadding(dp(8), 0, dp(8), 0)
            minimumHeight = dp(0)
            minHeight = dp(0)
            minimumWidth = dp(0)
            minWidth = dp(0)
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
            setSingleLine(true)
            setPadding(dp(14), dp(12), dp(14), dp(12))
            background = rounded(WHITE, 12)
        }
        val pass = EditText(this).apply {
            hint = "Password"
            setSingleLine(true)
            inputType = 129
            setPadding(dp(14), dp(12), dp(8), dp(12))
            background = android.graphics.drawable.ColorDrawable(android.graphics.Color.TRANSPARENT)
        }
        val passwordRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            background = rounded(WHITE, 12)
            addView(pass, LinearLayout.LayoutParams(0, dp(54), 1f))
        }
        val passwordToggle = TextView(this).apply {
            text = "👁"
            textSize = 20f
            gravity = Gravity.CENTER
            setTextColor(NAVY)
            contentDescription = "Tampilkan password"
            isClickable = true
            isFocusable = true
            setPadding(dp(8), 0, dp(12), 0)
            setOnClickListener {
                val visible = pass.transformationMethod is android.text.method.PasswordTransformationMethod
                val cursor = pass.selectionStart
                pass.transformationMethod = if (visible) {
                    android.text.method.HideReturnsTransformationMethod.getInstance()
                } else {
                    android.text.method.PasswordTransformationMethod.getInstance()
                }
                contentDescription = if (visible) "Sembunyikan password" else "Tampilkan password"
                pass.setSelection(cursor.coerceIn(0, pass.text.length))
            }
        }
        passwordRow.addView(passwordToggle, LinearLayout.LayoutParams(dp(52), dp(54)))
        val info = text(message, 13f, RED)
        val login = button("Masuk ke Aplikasi", NAVY) {
            val username = user.text.toString().trim()
            val password = pass.text.toString()
            if (username.isBlank() || password.isBlank()) {
                info.text = "Username dan password wajib diisi."
            } else {
                info.text = "Memverifikasi akun..."
                io.execute {
                    try {
                        val result = post(LOGIN_URL, JSONObject().put("action", "login")
                            .put("username", username).put("password", password), "")
                        token = result.getString("token")
                        petugas = result.getJSONObject("petugas")
                        getSharedPreferences(PREFS, MODE_PRIVATE).edit().putString("token", token).apply()
                        runOnUiThread { loadAssignmentAndData() }
                    } catch (e: Exception) {
                        val detail = networkDiagnostic(e)
                        android.util.Log.e("PilkadesNetwork", "Login gagal: $detail", e)
                        runOnUiThread {
                            info.text = "Login gagal: $detail"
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
        page.addView(passwordRow, marginFull(0, 12, 0, 12, 54))
        page.addView(info, margin(0, 0, 0, 12))
        page.addView(login, fullWidth(52))
        page.addView(text("Terhubung ke data pusat Pilkades Pringgabaya", 12f, MUTED), margin(0, 20, 0, 0))
        setContentView(page)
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

                val candidatePage = post(DATA_URL, JSONObject().put("action", "list")
                    .put("dataset", "data_calon").put("limit", 100).put("offset", 0), token)
                val candidateRows = candidatePage.optJSONArray("records") ?: JSONArray()
                val loadedCandidates = mutableListOf<JSONObject>()
                for (i in 0 until candidateRows.length()) {
                    val candidate = candidateRows.optJSONObject(i) ?: continue
                    val candidateData = candidate.optJSONObject("data") ?: continue
                    loadedCandidates.add(JSONObject(candidate.toString()))
                }
                loadedCandidates.sortBy { it.optJSONObject("data")?.optLong("createdAt", 0L) ?: 0L }

                val quickPage = post(DATA_URL, JSONObject().put("action", "list")
                    .put("dataset", "quick_count").put("limit", 10).put("offset", 0), token)
                val quickRows = quickPage.optJSONArray("records") ?: JSONArray()
                val assignedTpsId = tps.optString("id").trim()
                val savedQuickRow = quickRows.optJSONObject(0)
                val quickData = savedQuickRow?.optJSONObject("data")
                if (quickData != null && quickData.optString("tpsId") != assignedTpsId) {
                    throw IllegalStateException("Hasil suara yang diterima tidak sesuai dengan TPS penugasan.")
                }
                val loadedQuickRecord = if (savedQuickRow != null) {
                    JSONObject(savedQuickRow.toString())
                } else {
                    JSONObject().put("record_key", assignedTpsId)
                        .put("version", 0L)
                        .put("data", JSONObject().put("tpsId", assignedTpsId)
                            .put("hasil", JSONObject()).put("jadwal", JSONObject()))
                }

                val allDptb = mutableListOf<JSONObject>()
                var dptbOffset = 0
                var dptbTotal = 0
                do {
                    val dptbPage = post(DATA_URL, JSONObject().put("action", "list")
                        .put("dataset", "dptb").put("limit", 500).put("offset", dptbOffset), token)
                    val dptbBatch = dptbPage.optJSONArray("records") ?: JSONArray()
                    dptbTotal = dptbPage.optInt("total", dptbTotal)
                    for (i in 0 until dptbBatch.length()) allDptb.add(dptbBatch.getJSONObject(i))
                    dptbOffset += dptbBatch.length()
                    if (dptbBatch.length() == 0) break
                } while (dptbOffset < dptbTotal)

                synchronized(records) {
                    records.clear()
                    records.addAll(all)
                    dptbRecords.clear()
                    dptbRecords.addAll(allDptb)
                    versions.clear()
                    all.forEach { versions[it.optString("record_key")] = it.optLong("version", 1L) }
                    loadedTotal = total
                }
                candidates.clear()
                candidates.addAll(loadedCandidates)
                quickCountRecord = loadedQuickRecord
                quickCountVersion = loadedQuickRecord.optLong("version", 0L)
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
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(14), dp(7), dp(14), dp(7))
            setBackgroundColor(NAVY)
        }
        val identity = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        identity.addView(text("PILKADES DIGITAL", 10f, 0xFFB9D2FF.toInt(), true))
        identity.addView(text("KPPS PRINGGABAYA", 16f, WHITE, true), margin(0, 1, 0, 0))
        identity.addView(text("${petugas.optString("nama", "Petugas")} • ${tps.optString("label", "TPS")}", 10f, 0xFFE0E9F8.toInt()), margin(0, 1, 0, 0))
        top.addView(identity, LinearLayout.LayoutParams(0, -2, 1f))
        top.addView(button("REFRESH", BLUE) { loadAssignmentAndData() },
            LinearLayout.LayoutParams(-2, dp(38)).apply { marginEnd = dp(6) })
        top.addView(button("KELUAR", RED) { logout() }, LinearLayout.LayoutParams(-2, dp(38)))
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
        listOf(
            Triple("home", "⌂", "Beranda"),
            Triple("attendance", "✓", "Daftar Hadir"),
            Triple("quick_count", "▥", "Perhitungan"),
            Triple("results", "▣", "Hasil"),
        ).forEach { (key, symbol, label) ->
            val item = TextView(this).apply {
                text = "$symbol\n$label"
                textSize = 9f
                gravity = Gravity.CENTER
                setTextColor(if (activeTab == key) BLUE else MUTED)
                setPadding(dp(2), dp(7), dp(2), dp(6))
                setOnClickListener { activeTab = key; renderTab() }
            }
            nav.addView(item, LinearLayout.LayoutParams(0, dp(62), 1f))
        }
        root!!.addView(nav)
        setContentView(root)
        renderTab()
        dptbRefreshHandler.removeCallbacks(dptbRefreshTask)
        dptbRefreshHandler.postDelayed(dptbRefreshTask, 1500)
    }

    private fun renderTab() {
        val panel = content ?: return
        panel.removeAllViews()
        requestedOrientation = android.content.pm.ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
        when (activeTab) {
            "home" -> renderHome(panel)
            "attendance" -> renderAttendance(panel)
            "quick_count" -> renderQuickCount(panel)
            "results" -> renderResults(panel)
            else -> renderHome(panel)
        }
        (root?.getChildAt(2) as? LinearLayout)?.let { nav ->
            val keys = listOf("home", "attendance", "quick_count", "results")
            for (i in 0 until nav.childCount) {
                val v = nav.getChildAt(i) as TextView
                v.setTextColor(if (i == keys.indexOf(activeTab)) BLUE else MUTED)
            }
        }
    }

    private fun renderHome(panel: LinearLayout) {
        val dptStats = countSex(records)
        val dptbStats = countSex(dptbRecords)
        panel.addView(text("Selamat bertugas,", 14f, MUTED))
        panel.addView(text(petugas.optString("nama", "Petugas KPPS"), 25f, NAVY, true), margin(0, 2, 0, 14))
        val tpsCard = card()
        tpsCard.addView(text("LOKASI PENUGASAN", 10f, MUTED, true))
        tpsCard.addView(text(tps.optString("label", "TPS"), 27f, NAVY, true), margin(0, 4, 0, 2))
        // Label kecil di bawah TPS utama dihapus agar tidak menampilkan nama/nomor TPS kedua.
        panel.addView(tpsCard, margin(0, 0, 0, 14))
        panel.addView(text("Daftar Pemilih Tetap (DPT)", 17f, NAVY, true), margin(0, 0, 0, 8))
        panel.addView(statRow("Jumlah DPT", records.size, dptStats.first, dptStats.second, BLUE), margin(0, 0, 0, 14))
        panel.addView(text("Daftar Pemilih Tambahan (DPTb)", 17f, NAVY, true), margin(0, 0, 0, 8))
        panel.addView(statRow("Jumlah DPTb", dptbRecords.size, dptbStats.first, dptbStats.second, GREEN))
        panel.addView(button("Ajukan Pemilih DPTb", GREEN) { showDptbForm() }, marginFull(0, 16, 0, 0, 52))
        panel.addView(text("Pengajuan akan masuk ke Admin. DPTb resmi bertambah setelah disetujui.", 11f, MUTED), margin(0, 8, 0, 0))
        panel.addView(text("Data diperbarui dari Supabase • ${records.size} data pemilih dimuat", 11f, MUTED), margin(0, 14, 0, 0))
    }


    private fun showDptbForm() {
        val fields = linkedMapOf(
            "nik" to EditText(this).apply { hint = "NIK (16 digit)"; inputType = 2; filters = arrayOf(android.text.InputFilter.LengthFilter(16)) },
            "nama" to EditText(this).apply { hint = "Nama Lengkap" },
            "tempatLahir" to EditText(this).apply { hint = "Tempat Lahir" },
            "tanggalLahir" to EditText(this).apply { hint = "Tanggal Lahir (YYYY-MM-DD)" },
            "jenisKelamin" to EditText(this).apply { hint = "Jenis Kelamin (L/P)" },
            "status" to EditText(this).apply { hint = "Status Perkawinan" },
            "alamat" to EditText(this).apply { hint = "Alamat" },
            "rt" to EditText(this).apply { hint = "RT" },
            "rw" to EditText(this).apply { hint = "RW" },
            "disabilitas" to EditText(this).apply { hint = "Disabilitas (jenis / tidak ada)" },
            "ket" to EditText(this).apply { hint = "Keterangan" },
            "alasan" to EditText(this).apply { hint = "Alasan / Dasar DPTb"; minLines = 2; gravity = Gravity.TOP }
        )
        val form = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(dp(18), dp(12), dp(18), dp(12)) }
        form.addView(text("TPS Tujuan: ${tps.optString("label", "TPS")}", 14f, NAVY, true), margin(0, 0, 0, 12))
        fields.values.forEach { field ->
            field.setPadding(dp(12), dp(10), dp(12), dp(10))
            field.background = rounded(WHITE, 10)
            form.addView(field, margin(0, 0, 0, 9))
        }
        val scroll = ScrollView(this).apply { addView(form) }
        val dialog = android.app.AlertDialog.Builder(this).setTitle("Formulir Pengajuan DPTb").setView(scroll)
            .setNegativeButton("Batal", null).setPositiveButton("Konfirmasi Atasan", null).create()
        dialog.setOnShowListener {
            dialog.getButton(android.app.AlertDialog.BUTTON_POSITIVE).setOnClickListener {
                val values = JSONObject()
                fields.forEach { (key, field) -> values.put(key, field.text.toString().trim()) }
                val nik = values.optString("nik")
                if (!nik.matches(Regex("\\d{16}"))) { toast("NIK harus terdiri dari 16 digit."); return@setOnClickListener }
                if (values.optString("nama").isBlank()) { toast("Nama lengkap wajib diisi."); return@setOnClickListener }
                dialog.getButton(android.app.AlertDialog.BUTTON_POSITIVE).isEnabled = false
                io.execute {
                    try {
                        post(DATA_URL, JSONObject().put("action", "dptb_submit").put("dataset", "dptb_pengajuan").put("data", values), token)
                        runOnUiThread { dialog.dismiss(); toast("Pengajuan DPTb berhasil dikirim ke Admin.") }
                    } catch (e: Exception) {
                        runOnUiThread { dialog.getButton(android.app.AlertDialog.BUTTON_POSITIVE).isEnabled = true; toast(e.message ?: "Pengajuan gagal dikirim.") }
                    }
                }
            }
        }
        dialog.show()
    }

    private fun refreshApprovedDptb() {
        if (dptbRefreshRunning || token.isBlank()) return
        dptbRefreshRunning = true
        io.execute {
            try {
                val page = post(DATA_URL, JSONObject().put("action", "list").put("dataset", "dptb").put("limit", 500).put("offset", 0), token)
                val rows = page.optJSONArray("records") ?: JSONArray()
                val updated = mutableListOf<JSONObject>()
                for (i in 0 until rows.length()) updated.add(rows.getJSONObject(i))
                synchronized(dptbRecords) { dptbRecords.clear(); dptbRecords.addAll(updated) }
                runOnUiThread { if (activeTab == "home") renderTab() }
            } catch (_: Exception) {
                // Gangguan jaringan sementara tidak menghapus data terakhir yang sudah tampil.
            } finally { dptbRefreshRunning = false }
        }
    }

    private val dptbRefreshTask = object : Runnable {
        override fun run() {
            if (!isFinishing && token.isNotBlank()) {
                refreshApprovedDptb()
                dptbRefreshHandler.postDelayed(this, 5000)
            }
        }
    }

    override fun onResume() {
        super.onResume()
        dptbRefreshHandler.removeCallbacks(dptbRefreshTask)
        dptbRefreshHandler.postDelayed(dptbRefreshTask, 5000)
    }

    override fun onPause() {
        dptbRefreshHandler.removeCallbacks(dptbRefreshTask)
        super.onPause()
    }

    private fun countSex(rows: List<JSONObject>): Pair<Int, Int> {
        var male = 0
        var female = 0
        rows.forEach { row ->
            val d = data(row)
            val sex = d.optString("jenisKelamin", d.optString("jk", d.optString("JK", d.optString("Jenis Kelamin"))))
                .trim().uppercase(Locale.ROOT)
            if (sex == "L" || sex == "LAKI-LAKI") male++
            else if (sex == "P" || sex == "PEREMPUAN") female++
        }
        return Pair(male, female)
    }

    private fun statRow(totalLabel: String, total: Int, male: Int, female: Int, accent: Int): LinearLayout {
        return LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            addView(statCard(totalLabel, total.toString(), accent), LinearLayout.LayoutParams(0, dp(96), 1f))
            addView(statCard("Laki-laki", male.toString(), BLUE), marginWeight(6, 0, 0, 0, 1f, 96))
            addView(statCard("Perempuan", female.toString(), RED), marginWeight(6, 0, 0, 0, 1f, 96))
        }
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
            setSingleLine(true)
            setText(searchText)
            setPadding(dp(14), dp(10), dp(14), dp(10))
            background = rounded(WHITE, 12)
            addTextChangedListener(object : android.text.TextWatcher {
                override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) {}
                override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {
                    searchText = s?.toString().orEmpty()
                    attendanceDisplayLimit = 250
                    renderAttendanceRows(panel)
                }
                override fun afterTextChanged(s: android.text.Editable?) {}
            })
        }
        searchBox = search
        panel.addView(search, marginFull(0, 0, 0, 10, 52))

        val filterButton = button("FILTER: $attendanceFilter  ▾", NAVY) {
            val options = arrayOf("Semua", "Hadir", "Tidak Hadir")
            val selectedIndex = options.indexOf(attendanceFilter).coerceAtLeast(0)
            android.app.AlertDialog.Builder(this)
                .setTitle("Filter status kehadiran")
                .setSingleChoiceItems(options, selectedIndex) { dialog, which ->
                    val selected = options[which]
                    if (attendanceFilter != selected) {
                        attendanceFilter = selected
                        attendanceDisplayLimit = 250
                        panel.findViewWithTag<Button>("attendance_filter_button")?.text = "FILTER: $attendanceFilter  ▾"
                        renderAttendanceRows(panel)
                    }
                    dialog.dismiss()
                }
                .setNegativeButton("Batal", null)
                .show()
        }.apply { tag = "attendance_filter_button" }
        panel.addView(filterButton, marginFull(0, 0, 0, 8, 48))
        panel.addView(text("Jumlah hasil filter: 0", 12f, NAVY, true).apply {
            tag = "filter_count"
        }, margin(0, 0, 0, 4))
        val list = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; tag = "rows" }
        panel.addView(list, margin(0, 4, 0, 0))
        panel.addView(button("Muat 250 pemilih berikutnya", BLUE) {
            attendanceDisplayLimit += 250
            renderAttendanceRows(panel)
        }.apply { tag = "attendance_load_more" }, marginFull(0, 10, 0, 0, 48))
        renderAttendanceRows(panel)
    }

    private fun renderAttendanceRows(panel: LinearLayout) {
        val list = panel.findViewWithTag<LinearLayout>("rows") ?: return
        list.removeAllViews()
        val q = searchText.trim().lowercase(Locale.ROOT)
        val queryDigits = q.filter { it.isDigit() }
        val filtered = records.filter {
            val d = data(it)
            val name = d.optString("nama").trim().lowercase(Locale.ROOT)
            val nikDigits = d.optString("nik").filter { it.isDigit() }
            val status = d.optString("absensi", "Tidak Hadir").ifBlank { "Tidak Hadir" }
            val matchesStatus = when (attendanceFilter) {
                "Hadir" -> status == "Hadir"
                "Tidak Hadir" -> status != "Hadir"
                else -> true
            }
            matchesStatus && (q.isBlank() || name.contains(q) ||
                (queryDigits.isNotBlank() && nikDigits.contains(queryDigits)))
        }.sortedWith { left, right ->
            Collator.getInstance(Locale("id", "ID")).compare(
                data(left).optString("nama").trim(),
                data(right).optString("nama").trim()
            )
        }
        panel.findViewWithTag<TextView>("filter_count")?.text =
            "Jumlah hasil filter: ${filtered.size} pemilih"
        val loadMore = panel.findViewWithTag<Button>("attendance_load_more")
        val remaining = (filtered.size - attendanceDisplayLimit).coerceAtLeast(0)
        loadMore?.visibility = if (remaining > 0) View.VISIBLE else View.GONE
        loadMore?.text = if (remaining > 0) {
            "Muat 250 pemilih berikutnya • sisa $remaining"
        } else {
            "Semua hasil sudah ditampilkan"
        }
        if (filtered.isEmpty()) {
            list.addView(text("Tidak ada pemilih yang sesuai dengan filter.", 14f, MUTED))
            return
        }
        filtered.take(attendanceDisplayLimit).forEach { row ->
            val d = data(row)
            val name = d.optString("nama", "Tanpa nama")
            val nik = maskedNik(d.optString("nik"))
            val status = d.optString("absensi", "Tidak Hadir")
            val item = card()
            item.addView(text(name, 15f, NAVY, true))
            item.addView(text("$nik • ${d.optString("dusun", d.optString("alamat", ""))}", 11f, MUTED), margin(0, 3, 0, 9))
            val action = LinearLayout(this).apply { gravity = Gravity.CENTER_VERTICAL }
            action.addView(text(if (status == "Hadir") "✓ SUDAH HADIR • TERKUNCI" else "○ BELUM HADIR", 11f, if (status == "Hadir") GREEN else MUTED, true), LinearLayout.LayoutParams(0, -2, 1f))
            if (status != "Hadir") {
                action.addView(button("Tandai Hadir", GREEN) {
                    updateAttendance(row, "Hadir")
                })
            }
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

    private inner class TallyMarksView(context: Context, private val count: Int) : View(context) {
        private val mark = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = NAVY
            style = Paint.Style.STROKE
            strokeCap = Paint.Cap.ROUND
            strokeWidth = dp(2).toFloat()
        }

        override fun onDraw(canvas: Canvas) {
            super.onDraw(canvas)
            if (count <= 0) return
            val groups = count / 5
            val remainder = count % 5
            val unit = dp(6).toFloat()
            val groupWidth = dp(27).toFloat()
            val gap = dp(7).toFloat()
            val remWidth = remainder * unit
            val contentWidth = groups * groupWidth + maxOf(0, groups - 1) * gap +
                (if (groups > 0 && remainder > 0) gap else 0f) + remWidth
            val available = (width - paddingLeft - paddingRight).toFloat()
            val scale = if (contentWidth > available && contentWidth > 0) available / contentWidth else 1f
            canvas.save()
            canvas.translate((width - contentWidth * scale) / 2f, height / 2f)
            canvas.scale(scale, scale)
            val top = -dp(9).toFloat()
            val bottom = dp(9).toFloat()
            var x = 0f
            repeat(groups) {
                for (line in 0..3) {
                    val lx = x + dp(3 + line * 6)
                    canvas.drawLine(lx, top, lx, bottom, mark)
                }
                canvas.drawLine(x + dp(1).toFloat(), bottom, x + dp(25).toFloat(), top, mark)
                x += groupWidth + gap
            }
            repeat(remainder) {
                canvas.drawLine(x, top, x, bottom, mark)
                x += unit
            }
            canvas.restore()
        }
    }

    private fun candidateAccent(index: Int): Int = when (index) {
        0 -> 0xFF4D83DF.toInt()
        1 -> 0xFF35A783.toInt()
        2 -> 0xFFE3A342.toInt()
        3 -> 0xFF9874C7.toInt()
        else -> 0xFFD56D83.toInt()
    }

    private fun addCompactCandidateCard(
        row: JSONObject,
        index: Int,
        hasil: JSONObject,
        totalSuara: Int,
        editable: Boolean,
        parent: LinearLayout
    ) {
        val candidate = data(row)
        val number = String.format("%02d", index + 1)
        val votes = hasil.optInt(number, 0).coerceAtLeast(0)
        val percent = if (totalSuara > 0) votes * 100 / totalSuara else 0
        val item = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            setPadding(dp(5), dp(5), dp(5), dp(5))
            background = rounded(WHITE, 10)
            elevation = dp(1).toFloat()
        }
        val header = text("CALON $number", 10f, WHITE, true).apply {
            gravity = Gravity.CENTER
            setPadding(dp(3), dp(5), dp(3), dp(5))
            background = rounded(candidateAccent(index), 7)
        }
        item.addView(header, fullWidth(28))
        val photo = ImageView(this).apply {
            scaleType = ImageView.ScaleType.FIT_CENTER
            background = rounded(0xFFE8EDF5.toInt(), 5)
            contentDescription = "Foto ${candidate.optString("nama", "calon")}"
        }
        item.addView(photo, LinearLayout.LayoutParams(-1, dp(90)).apply {
            topMargin = dp(4)
            bottomMargin = dp(3)
        })
        val urls = candidatePhotoUrls(candidate, index)
        if (urls.isNotEmpty()) loadCandidatePhoto(urls, photo)
        item.addView(text("CLEAR", 8f, RED, true).apply { gravity = Gravity.CENTER },
            fullWidth(14))
        item.addView(text(candidate.optString("nama", "Nama calon belum diisi"), 10f, NAVY, true).apply {
            gravity = Gravity.CENTER
            maxLines = 2
            ellipsize = android.text.TextUtils.TruncateAt.END
        }, LinearLayout.LayoutParams(-1, dp(32)))
        item.addView(text("PEROLEHAN SUARA", 9f, MUTED, true).apply { gravity = Gravity.CENTER },
            margin(0, 2, 0, 0))
        item.addView(text(votes.toString(), 23f, NAVY, true).apply { gravity = Gravity.CENTER },
            margin(0, 0, 0, 0))
        item.addView(TallyMarksView(this, votes), LinearLayout.LayoutParams(-1, dp(20)))
        if (editable) {
            val actions = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
            actions.addView(button("−", RED) { changeCandidateVote(number, -1) },
                LinearLayout.LayoutParams(0, dp(40), 1f))
            actions.addView(button("+", GREEN) { changeCandidateVote(number, 1) },
                marginWeight(4, 0, 0, 0, 1f, 40))
            item.addView(actions, margin(0, 2, 0, 0))
        } else {
            item.addView(text("$percent%", 9f, MUTED).apply { gravity = Gravity.CENTER },
                margin(0, 1, 0, 0))
        }
        parent.addView(item, LinearLayout.LayoutParams(0, -2, 1f).apply {
            setMargins(dp(3), dp(2), dp(3), dp(2))
        })
    }

    private fun addVoteSummaryBoxes(panel: LinearLayout, tidakSah: Int, totalSuara: Int, editable: Boolean) {
        fun addSummaryBox(title: String, value: Int, accent: Int, key: String?, showTally: Boolean) {
            val box = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                setPadding(dp(10), dp(4), dp(10), dp(4))
                background = rounded(WHITE, 9)
            }
            val labels = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                gravity = Gravity.CENTER_VERTICAL
            }
            labels.addView(text(title, 9f, MUTED, true))
            if (showTally) labels.addView(TallyMarksView(this, value), LinearLayout.LayoutParams(-1, dp(20)))
            box.addView(labels, LinearLayout.LayoutParams(0, -2, 1f))
            // Angka ditampilkan pada kolom tersendiri agar selalu terbaca,
            // terpisah dari garis pagar dan tombol +/-.
            box.addView(text(value.toString(), 24f, accent, true).apply {
                gravity = Gravity.CENTER
                minWidth = dp(48)
                setPadding(dp(4), dp(2), dp(4), dp(2))
                contentDescription = "$title: $value"
            }, LinearLayout.LayoutParams(-2, -1).apply {
                setMargins(dp(4), 0, dp(6), 0)
            })
            if (editable && key != null) {
                box.addView(button("−", RED) { changeCandidateVote(key, -1) },
                    LinearLayout.LayoutParams(dp(42), dp(40)))
                box.addView(button("+", GREEN) { changeCandidateVote(key, 1) },
                    marginFull(4, 0, 0, 0, 40))
            }
            box.minimumHeight = dp(if (showTally) 70 else 54)
            panel.addView(box, margin(0, 6, 0, 0))
        }
        addSummaryBox("SUARA TIDAK SAH", tidakSah, RED, if (editable) "TIDAK_SAH" else null, true)
        addSummaryBox("TOTAL SUARA", totalSuara, NAVY, null, false)
    }

    private fun addCandidateGrid(panel: LinearLayout, hasil: JSONObject, totalSuara: Int, editable: Boolean) {
        val grid = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        val firstRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        val secondRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        candidates.take(5).forEachIndexed { index, row ->
            val target = if (index < 3) firstRow else secondRow
            addCompactCandidateCard(row, index, hasil, totalSuara, editable, target)
        }
        if (candidates.size > 3) {
            secondRow.addView(View(this), LinearLayout.LayoutParams(0, -2, 1f).apply {
                setMargins(dp(3), dp(2), dp(3), dp(2))
            })
        }
        grid.addView(firstRow, LinearLayout.LayoutParams(-1, -2))
        if (candidates.size > 3) {
            grid.addView(secondRow, LinearLayout.LayoutParams(-1, -2))
        }
        panel.addView(grid, LinearLayout.LayoutParams(-1, -2))
    }

    private fun renderQuickCount(panel: LinearLayout) {
        val hasil = quickCountRecord.optJSONObject("data")?.optJSONObject("hasil") ?: JSONObject()
        val tidakSah = hasil.optInt("TIDAK_SAH", 0).coerceAtLeast(0)
        val candidateVotes = (0 until minOf(5, candidates.size)).sumOf {
            hasil.optInt(String.format("%02d", it + 1), 0).coerceAtLeast(0)
        }
        val totalSuara = candidateVotes + tidakSah
        panel.setPadding(dp(7), dp(3), dp(7), dp(4))
        panel.addView(text("PERHITUNGAN SUARA • ${tps.optString("label", "TPS")}", 15f, NAVY, true))
        panel.addView(text("Data tersimpan terpusat di Supabase", 8f, MUTED), margin(0, 0, 0, 2))
        if (candidates.isEmpty()) {
            panel.addView(text("Data calon belum tersedia di Supabase.", 13f, RED, true))
        } else {
            addCandidateGrid(panel, hasil, totalSuara, true)
        }
        addVoteSummaryBoxes(panel, tidakSah, totalSuara, true)
        if (quickCountSaving) panel.addView(text("Menyimpan ke Supabase...", 8f, BLUE, true))
    }

    private inner class ResultTallyCellView(context: Context, private val marks: Int) : View(context) {
        private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = NAVY
            style = Paint.Style.STROKE
            strokeCap = Paint.Cap.ROUND
            strokeWidth = dp(1).toFloat()
        }

        override fun onDraw(canvas: Canvas) {
            super.onDraw(canvas)
            if (marks <= 0) return
            val left = width * 0.18f
            val right = width * 0.82f
            val top = height * 0.22f
            val bottom = height * 0.78f
            val step = if (marks >= 5) (right - left) / 4f else (right - left) / 4f
            for (i in 0 until minOf(marks, 4)) {
                val x = left + step * i
                canvas.drawLine(x, top, x, bottom, paint)
            }
            if (marks == 5) {
                canvas.drawLine(left - dp(1).toFloat(), bottom, right + dp(1).toFloat(), top, paint)
            }
        }
    }

    private fun addResultHeader(panel: LinearLayout) {
        val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        row.addView(text("NOMOR / NAMA CALON", 8f, NAVY, true).apply {
            gravity = Gravity.CENTER
            setPadding(dp(2), dp(5), dp(2), dp(5))
            background = rounded(0xFFE8EDF5.toInt(), 3)
        }, LinearLayout.LayoutParams(0, dp(42), 20f))
        val tallyHeader = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            background = rounded(0xFFE8EDF5.toInt(), 3)
            setPadding(0, dp(2), 0, dp(2))
        }
        tallyHeader.addView(text("RINCIAN PEROLEHAN SUARA", 8f, NAVY, true).apply {
            gravity = Gravity.CENTER
        }, fullWidth(18))
        val numbers = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; weightSum = 12f }
        for (n in 1..12) {
            numbers.addView(text(n.toString(), 8f, NAVY, true).apply { gravity = Gravity.CENTER },
                LinearLayout.LayoutParams(0, dp(18), 1f))
        }
        tallyHeader.addView(numbers)
        row.addView(tallyHeader, LinearLayout.LayoutParams(0, dp(42), 56f))
        row.addView(text("JUMLAH\nTIAP BARIS", 7f, NAVY, true).apply {
            gravity = Gravity.CENTER
            background = rounded(0xFFE8EDF5.toInt(), 3)
        }, LinearLayout.LayoutParams(0, dp(42), 12f))
        row.addView(text("JUMLAH", 8f, NAVY, true).apply {
            gravity = Gravity.CENTER
            background = rounded(0xFFE8EDF5.toInt(), 3)
        }, LinearLayout.LayoutParams(0, dp(42), 12f))
        panel.addView(row, margin(0, 4, 0, 2))
    }

    private fun addResultCandidateRow(
        panel: LinearLayout,
        candidate: JSONObject,
        index: Int,
        totalVotes: Int
    ) {
        val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        val identity = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setPadding(dp(2), dp(3), dp(2), dp(3))
            background = rounded(WHITE, 3)
        }
        val number = String.format("%02d", index + 1)
        identity.addView(text(number, 10f, NAVY, true).apply { gravity = Gravity.CENTER }, fullWidth(18))
        val photo = ImageView(this).apply {
            scaleType = ImageView.ScaleType.FIT_CENTER
            background = rounded(0xFFE8EDF5.toInt(), 3)
            contentDescription = "Foto calon ${candidate.optString("nama", number)}"
        }
        identity.addView(photo, LinearLayout.LayoutParams(-1, dp(48)))
        val urls = candidatePhotoUrls(candidate, index)
        if (urls.isNotEmpty()) loadCandidatePhoto(urls, photo)
        identity.addView(text(candidate.optString("nama", "Nama calon"), 7f, NAVY, true).apply {
            gravity = Gravity.CENTER
            maxLines = 3
            ellipsize = android.text.TextUtils.TruncateAt.END
        }, LinearLayout.LayoutParams(-1, dp(34)))
        row.addView(identity, LinearLayout.LayoutParams(0, dp(90), 20f))

        // Lima baris utama (80 dp) tetap sejajar dengan foto calon 48 dp.
        // Setiap baris berisi 12 kolom x 5 tanda = maksimal 60 suara.
        fun makeTallyLine(lineVotes: Int): LinearLayout {
            val tallyLine = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                weightSum = 12f
            }
            for (column in 0 until 12) {
                val inCell = (lineVotes - column * 5).coerceIn(0, 5)
                val cell = FrameLayout(this).apply {
                    background = android.graphics.drawable.GradientDrawable().apply {
                        setColor(WHITE)
                        setStroke(dp(1), 0xFFD8DEE8.toInt())
                    }
                }
                cell.addView(ResultTallyCellView(this, inCell), FrameLayout.LayoutParams(-1, -1))
                tallyLine.addView(cell, LinearLayout.LayoutParams(0, dp(16), 1f))
            }
            return tallyLine
        }
        val rowTotals = (0 until 5).map { lineIndex ->
            (totalVotes - lineIndex * 60).coerceIn(0, 60)
        }
        val tallyGrid = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = rounded(WHITE, 3)
        }
        rowTotals.forEach { tallyGrid.addView(makeTallyLine(it), LinearLayout.LayoutParams(-1, dp(16))) }
        row.addView(tallyGrid, LinearLayout.LayoutParams(0, dp(80), 56f).apply {
            gravity = Gravity.CENTER_VERTICAL
        })
        val subtotalColumn = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = rounded(WHITE, 3)
        }
        rowTotals.forEach { subtotal ->
            subtotalColumn.addView(text(subtotal.toString(), 8f, NAVY, true).apply {
                gravity = Gravity.CENTER
                background = rounded(WHITE, 2)
            }, LinearLayout.LayoutParams(-1, dp(16)))
        }
        row.addView(subtotalColumn, LinearLayout.LayoutParams(0, dp(80), 12f).apply {
            gravity = Gravity.CENTER_VERTICAL
        })
        row.addView(text(totalVotes.toString(), 12f, NAVY, true).apply {
            gravity = Gravity.CENTER
            background = rounded(WHITE, 3)
        }, LinearLayout.LayoutParams(0, dp(80), 12f).apply {
            gravity = Gravity.CENTER_VERTICAL
        })
        panel.addView(row, margin(0, 1, 0, 1))
        // Baris setelah 300 suara ditempatkan di bawah blok foto calon.
        val extraRowCount = ((totalVotes - 300).coerceAtLeast(0) + 59) / 60
        for (extraIndex in 0 until extraRowCount) {
            val lineVotes = (totalVotes - 300 - extraIndex * 60).coerceIn(0, 60)
            val extraRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
            extraRow.addView(View(this), LinearLayout.LayoutParams(0, dp(16), 20f))
            extraRow.addView(makeTallyLine(lineVotes), LinearLayout.LayoutParams(0, dp(16), 56f))
            extraRow.addView(text(lineVotes.toString(), 8f, NAVY, true).apply {
                gravity = Gravity.CENTER
                background = rounded(WHITE, 2)
            }, LinearLayout.LayoutParams(0, dp(16), 12f))
            extraRow.addView(View(this), LinearLayout.LayoutParams(0, dp(16), 12f))
            panel.addView(extraRow, margin(0, 0, 0, 1))
        }
    }

    private fun renderResults(panel: LinearLayout) {
        val hasil = quickCountRecord.optJSONObject("data")?.optJSONObject("hasil") ?: JSONObject()
        val tidakSah = hasil.optInt("TIDAK_SAH", 0).coerceAtLeast(0)
        val candidateVotes = (0 until minOf(5, candidates.size)).sumOf {
            hasil.optInt(String.format("%02d", it + 1), 0).coerceAtLeast(0)
        }
        val totalSuara = candidateVotes + tidakSah
        panel.setPadding(dp(5), dp(3), dp(5), dp(4))
        panel.addView(text("HASIL PERHITUNGAN SUARA • ${tps.optString("label", "TPS")}", 15f, NAVY, true))
        panel.addView(text("Perolehan suara masing-masing calon", 8f, MUTED), margin(0, 0, 0, 3))
        if (candidates.isEmpty()) {
            panel.addView(text("Data calon belum tersedia di Supabase.", 13f, RED, true))
        } else {
            addResultHeader(panel)
            candidates.take(5).forEachIndexed { index, candidateRow ->
                val candidate = data(candidateRow)
                val votes = hasil.optInt(String.format("%02d", index + 1), 0).coerceAtLeast(0)
                addResultCandidateRow(panel, candidate, index, votes)
            }
        }

        val summary = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = rounded(WHITE, 5)
            setPadding(dp(8), dp(3), dp(8), dp(3))
        }
        fun summaryLine(label: String, value: Int, color: Int = NAVY) {
            val line = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
            line.addView(text(label, 10f, NAVY, true), LinearLayout.LayoutParams(0, dp(30), 1f))
            line.addView(text(value.toString(), 12f, color, true).apply { gravity = Gravity.CENTER },
                LinearLayout.LayoutParams(dp(62), dp(30)))
            summary.addView(line)
        }
        val dptHadir = records.count { data(it).optString("absensi") == "Hadir" }
        val dptbHadir = dptbRecords.count { data(it).optString("absensi") == "Hadir" }
        val jumlahPemilihHadir = dptHadir + dptbHadir
        val selisih = totalSuara - jumlahPemilihHadir
        summaryLine("TOTAL SUARA SAH", candidateVotes)
        summaryLine("SUARA TIDAK SAH", tidakSah, RED)
        summaryLine("TOTAL SELURUH SUARA", totalSuara)
        summaryLine("JUMLAH PEMILIH HADIR (DPT + DPTb)", jumlahPemilihHadir, GREEN)
        val selisihLabel = if (selisih > 0) "+$selisih" else selisih.toString()
        val selisihColor = if (selisih > 0) RED else if (selisih < 0) GREEN else NAVY
        val selisihLine = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        selisihLine.addView(text("SELISIH SUARA - PEMILIH HADIR", 10f, NAVY, true),
            LinearLayout.LayoutParams(0, dp(30), 1f))
        selisihLine.addView(text(selisihLabel, 12f, selisihColor, true).apply { gravity = Gravity.CENTER },
            LinearLayout.LayoutParams(dp(62), dp(30)))
        summary.addView(selisihLine)
        panel.addView(summary, margin(0, 8, 0, 2))
    }

    private fun candidatePhotoUrls(candidate: JSONObject, index: Int): List<String> {
        val identity = listOf(
            candidate.optString("id"),
            candidate.optString("record_key"),
            candidate.optString("nama")
        ).joinToString(" ").lowercase()
        val declaredNumber = candidate.optInt("no", 0)
        val number = when {
            declaredNumber in 1..5 -> declaredNumber
            identity.contains("mustakim") || identity.contains("calon-1") -> 1
            identity.contains("sutiman") || identity.contains("calon-2") -> 2
            identity.contains("gupran") || identity.contains("calon-3") -> 3
            identity.contains("herman") || identity.contains("sugandi") || identity.contains("calon-4") -> 4
            identity.contains("sudi") || identity.contains("calon-5") -> 5
            index in 0..4 -> index + 1
            else -> 0
        }

        val urls = linkedSetOf<String>()
        if (number in 1..5) {
            // Gunakan foto yang sama dengan halaman polling web sebagai sumber utama.
            urls.add("https://rafaizannezra12-id.github.io/Pilkades_Digital_Prbaya/calon-$number.jpg")
        }

        var declaredPath = candidate.optString("foto").ifBlank { candidate.optString("photo") }.trim()
        if (declaredPath.isNotBlank()) {
            val declaredUrl = if (declaredPath.startsWith("http://", true) ||
                declaredPath.startsWith("https://", true)) {
                declaredPath
            } else {
                declaredPath = declaredPath.removePrefix("./").removePrefix("/")
                "https://rafaizannezra12-id.github.io/Pilkades_Digital_Prbaya/$declaredPath"
            }
            urls.add(declaredUrl)
        }
        return urls.toList()
    }

    private fun loadCandidatePhoto(imageUrls: List<String>, target: ImageView) {
        if (imageUrls.isEmpty()) return
        val cacheKey = imageUrls.joinToString("|")
        synchronized(candidatePhotoCache) {
            val cached = candidatePhotoCache[cacheKey]
            if (cached != null) {
                target.setImageBitmap(cached)
                return
            }
            if (!candidatePhotoLoading.add(cacheKey)) return
        }
        io.execute {
            var bitmap: Bitmap? = null
            for (imageUrl in imageUrls) {
                try {
                    val connection = URL(imageUrl).openConnection() as HttpURLConnection
                    connection.connectTimeout = 8000
                    connection.readTimeout = 12000
                    connection.instanceFollowRedirects = true
                    connection.setRequestProperty("User-Agent", "Pilkades-KPPS-Android")
                    connection.connect()
                    try {
                        if (connection.responseCode in 200..299) {
                            connection.inputStream.use { stream ->
                                bitmap = BitmapFactory.decodeStream(stream)
                            }
                        }
                    } finally {
                        connection.disconnect()
                    }
                    if (bitmap != null) break
                } catch (_: Exception) {
                    // Coba sumber foto berikutnya jika alamat pertama tidak tersedia.
                }
            }
            synchronized(candidatePhotoCache) {
                candidatePhotoLoading.remove(cacheKey)
                if (bitmap != null) candidatePhotoCache[cacheKey] = bitmap!!
            }
            val loaded = bitmap
            if (loaded != null) runOnUiThread {
                if (target.parent != null) target.setImageBitmap(loaded)
            }
        }
    }

    private fun changeCandidateVote(key: String, delta: Int) {
        if (quickCountSaving) {
            toast("Tunggu penyimpanan sebelumnya selesai.")
            return
        }
        val previous = JSONObject(quickCountRecord.toString())
        val currentData = quickCountRecord.optJSONObject("data") ?: JSONObject()
        val nextData = JSONObject(currentData.toString())
        val hasil = JSONObject(nextData.optJSONObject("hasil")?.toString() ?: "{}")
        val current = hasil.optInt(key, 0).coerceAtLeast(0)
        val next = current + delta
        if (next < 0) {
            toast("Jumlah suara tidak boleh kurang dari nol.")
            return
        }
        hasil.put(key, next)
        nextData.put("tpsId", tps.optString("id"))
        nextData.put("hasil", hasil)
        if (!nextData.has("jadwal")) nextData.put("jadwal", JSONObject())
        quickCountRecord.put("data", nextData)
        quickCountSaving = true
        renderTab()

        io.execute {
            try {
                val body = JSONObject().put("action", "upsert").put("dataset", "quick_count")
                    .put("records", JSONArray().put(JSONObject()
                        .put("record_key", tps.optString("id"))
                        .put("expected_version", quickCountVersion)
                        .put("data", nextData)))
                val result = post(DATA_URL, body, token)
                if (result.optInt("conflict_count") > 0) {
                    throw IllegalStateException("Hasil suara berubah di perangkat lain. Muat ulang data sebelum melanjutkan.")
                }
                val saved = result.optJSONArray("saved")?.optJSONObject(0)
                    ?: throw IllegalStateException("Penyimpanan hasil suara belum terverifikasi.")
                quickCountVersion = saved.optLong("version", quickCountVersion + 1L)
                quickCountRecord.put("version", quickCountVersion)
                runOnUiThread {
                    quickCountSaving = false
                    toast("Perolehan suara berhasil disimpan.")
                    renderTab()
                }
            } catch (e: Exception) {
                quickCountRecord = previous
                runOnUiThread {
                    quickCountSaving = false
                    toast(e.message ?: "Gagal menyimpan hasil suara.")
                    renderTab()
                }
            }
        }
    }

    private fun maskedNik(value: String): String {
        val digits = value.filter { it.isDigit() }
        if (digits.isBlank()) return "NIK tidak tersedia"
        if (digits.length <= 4) return "*".repeat(digits.length)
        return digits.take(2) + "*".repeat((digits.length - 4).coerceAtLeast(0)) + digits.takeLast(2)
    }

    private fun data(row: JSONObject): JSONObject = row.optJSONObject("data") ?: JSONObject()

    private fun networkDiagnostic(error: Throwable): String {
        val parts = mutableListOf<String>()
        var cause: Throwable? = error
        var depth = 0
        while (cause != null && depth < 6) {
            val message = cause.message?.takeIf { it.isNotBlank() }
            parts.add(cause.javaClass.simpleName + if (message != null) ": $message" else "")
            cause = cause.cause
            depth++
        }
        return parts.joinToString(" -> ")
    }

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
        } catch (e: Exception) {
            val target = URL(endpoint).let { it.host + it.path }
            android.util.Log.e("PilkadesNetwork", "POST $target gagal: ${networkDiagnostic(e)}", e)
            throw e
        } finally {
            conn.disconnect()
        }
    }

    private var logoutInProgress = false

    private fun logout() {
        if (logoutInProgress) return
        val sessionToken = token
        if (sessionToken.isBlank()) {
            getSharedPreferences(PREFS, MODE_PRIVATE).edit().clear().apply()
            showLogin("Anda sudah keluar dari aplikasi.")
            return
        }

        logoutInProgress = true
        showLoading("Mengakhiri sesi login di server...")
        io.execute {
            try {
                // Hapus sesi aktif di server sebelum menghapus token lokal.
                post(LOGIN_URL, JSONObject().put("action", "logout"), sessionToken)
                token = ""
                getSharedPreferences(PREFS, MODE_PRIVATE).edit().clear().apply()
                runOnUiThread {
                    logoutInProgress = false
                    showLogin("Anda sudah keluar. Sesi perangkat telah dilepas.")
                }
            } catch (e: Exception) {
                android.util.Log.e("PilkadesNetwork", "Logout server gagal: ${networkDiagnostic(e)}", e)
                runOnUiThread {
                    logoutInProgress = false
                    toast("Belum berhasil mengakhiri sesi di server. Periksa koneksi lalu tekan KELUAR lagi.")
                    // Pertahankan token agar perintah logout dapat dicoba ulang.
                    renderTab()
                }
            }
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
