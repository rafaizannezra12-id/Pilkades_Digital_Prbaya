(function () {
  "use strict";
  if (window.__pilkadesCentralSyncV1) return;
  window.__pilkadesCentralSyncV1 = true;

  var API = "https://ynvxmbxkxqsrwtnrdyhp.supabase.co/functions/v1/pilkades-data-sync";
  var KEY = "sb_publishable_08YHRSUcnnksORSL-mluzw_MfAtrxJE";
  var BASELINE_KEY = "PILKADES_CENTRAL_SYNC_BASELINE_V1";
  var BUSY = false;
  var timer = null;
  var authWatch = null;
  var authWatchAttempts = 0;

  function token() { try { return sessionStorage.getItem("pilkades_session_token") || ""; } catch (_) { return ""; } }
  function user() {
    try { return window.currentUser || window.activeUser || window.__pilkadesActiveUser ||
      JSON.parse(localStorage.getItem("pilkades_active_user") || localStorage.getItem("pilkades_session_user") || "null"); }
    catch (_) { return null; }
  }
  function isOfficeAdmin() {
    var u = user();
    var role = String(u && (u.peran || u.role) || "").trim().toLowerCase().replace(/\s+/g, " ");
    var mode = String(u && (u.mode || u.modeGateway) || "").trim().toLowerCase();
    var roleIsKpps = /kpps|quick count|petugas tps|\btps\b/.test(role) || mode === "kpps";
    var roleIsAdmin = /^(admin|panitia|admin panitia|administrator panitia|panitia admin|admin\/panitia|panitia\/admin)$/.test(role);
    // Mode kantor dipakai aplikasi untuk profil Admin yang label perannya berbeda.
    // Otorisasi data tetap diverifikasi ulang oleh Edge Function dari sesi dan tabel petugas.
    return !!token() && !roleIsKpps && (roleIsAdmin || mode === "office");
  }
  function readBaseline() { try { return JSON.parse(localStorage.getItem(BASELINE_KEY) || "{}") || {}; } catch (_) { return {}; } }
  function saveBaseline(v) { localStorage.setItem(BASELINE_KEY, JSON.stringify(v)); }
  function hash(v) { return JSON.stringify(v); }
  function setStatus(message, bad) {
    var el = document.getElementById("pilkadesCentralSyncStatus");
    if (el) { el.textContent = message; el.style.color = bad ? "#b42318" : "#176b4d"; }
  }
  async function call(payload) {
    var response = await fetch(API, {
      method: "POST",
      headers: { "Content-Type": "application/json", "apikey": KEY, "Authorization": "Bearer " + token() },
      body: JSON.stringify(payload)
    });
    var data = await response.json().catch(function () { return {}; });
    if (!response.ok || data.error) throw new Error(data.error || ("Sinkronisasi gagal (HTTP " + response.status + ")."));
    return data;
  }
  function idbOpen(name, version) {
    return new Promise(function (resolve, reject) {
      var req = indexedDB.open(name, version);
      req.onupgradeneeded = function () {
        var db = req.result;
        if (name === "PILKADES_DATABASE_DPS_V1" && !db.objectStoreNames.contains("data")) db.createObjectStore("data");
        if (name === "PilkadesDataCalonDB" && !db.objectStoreNames.contains("calon")) db.createObjectStore("calon", { keyPath: "id" });
        if (name === "PilkadesDataDptDB") {
          ["aktif", "arsip", "riwayat", "jurnal"].forEach(function (store) {
            if (!db.objectStoreNames.contains(store)) db.createObjectStore(store, { keyPath: "id" });
          });
          if (!db.objectStoreNames.contains("meta")) db.createObjectStore("meta", { keyPath: "key" });
        }
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error || new Error("Database lokal gagal dibuka.")); };
    });
  }
  function idbGet(db, store, key) {
    return new Promise(function (resolve, reject) {
      var req = db.transaction([store], "readonly").objectStore(store).get(key);
      req.onsuccess = function () { resolve(req.result == null ? null : req.result); };
      req.onerror = function () { reject(req.error); };
    });
  }
  function idbAll(db, store) {
    return new Promise(function (resolve, reject) {
      var req = db.transaction([store], "readonly").objectStore(store).getAll();
      req.onsuccess = function () { resolve(req.result || []); };
      req.onerror = function () { reject(req.error); };
    });
  }
  function idbPut(db, store, value) {
    return new Promise(function (resolve, reject) {
      var tx = db.transaction([store], "readwrite");
      tx.objectStore(store).put(value);
      tx.oncomplete = function () { resolve(true); };
      tx.onerror = function () { reject(tx.error); };
      tx.onabort = function () { reject(tx.error || new Error("Simpan lokal dibatalkan.")); };
    });
  }
  // Tulis banyak baris dalam batch transaksi, bukan membuka transaksi per baris.
  async function idbPutMany(db, store, values, batchSize) {
    var size = Math.max(1, Number(batchSize) || 400);
    for (var start = 0; start < values.length; start += size) {
      await new Promise(function (resolve, reject) {
        var tx = db.transaction([store], "readwrite");
        var target = tx.objectStore(store);
        values.slice(start, start + size).forEach(function (value) { target.put(value); });
        tx.oncomplete = function () { resolve(true); };
        tx.onerror = function () { reject(tx.error || new Error("Batch penyimpanan lokal gagal.")); };
        tx.onabort = function () { reject(tx.error || new Error("Batch penyimpanan lokal dibatalkan.")); };
      });
    }
  }
  function idbKey(value, fallback) { return String(value && (value.id || value.key) || fallback || ""); }

  async function readDataset(dataset) {
    var out = [];
    if (dataset === "dps") {
      var db = await idbOpen("PILKADES_DATABASE_DPS_V1", 1);
      try {
        var value = await idbGet(db, "data", "current");
        if (value) {
          ["main", "corrections", "duplicates"].forEach(function (bucket) {
            (Array.isArray(value[bucket]) ? value[bucket] : []).forEach(function (row, index) {
              var key = bucket + ":" + String(row.nik || "tanpa-nik") + ":" + String(row.no || index + 1);
              out.push({ record_key: key, data: { bucket: bucket, row: row } });
            });
          });
          out.push({ record_key: "meta", data: { bucket: "meta", fileName: value.fileName || "", savedAt: value.savedAt || "" } });
        }
      } finally { db.close(); }
    } else if (dataset === "hasil_pendataan") {
      ["PILKADES_DB_DPS_3TAB_V1", "PILKADES_HASIL_PENDATAAN_V1", "PILKADES_DP4_BARU_V1"].forEach(function (k) {
        var raw = localStorage.getItem(k);
        if (raw !== null) { try { out.push({ record_key: k, data: { storage_key: k, value: JSON.parse(raw) } }); } catch (_) {} }
      });
    } else if (dataset === "quick_count") {
      var quick = JSON.parse(localStorage.getItem("pilkades_hasil_suara_tps_v1") || "{}");
      if (quick && typeof quick === "object" && !Array.isArray(quick)) {
        Object.keys(quick).forEach(function (tpsId) {
          var votes = quick[tpsId];
          if (!votes || typeof votes !== "object" || Array.isArray(votes)) return;
          Object.keys(votes).forEach(function (candidateNo) {
            var count = Number(votes[candidateNo]);
            if (!Number.isSafeInteger(count) || count < 0) return;
            out.push({
              record_key: String(tpsId) + ":" + String(candidateNo),
              data: { tps_id: String(tpsId), calon_nomor: String(candidateNo), suara: count }
            });
          });
        });
      }
    } else if (dataset === "data_calon") {
      var dbCalon = await idbOpen("PilkadesDataCalonDB", 1);
      try {
        var calonRows = await idbAll(dbCalon, "calon");
        calonRows.forEach(function (row) {
          if (row && row.id) out.push({ record_key: String(row.id), data: row });
        });
      } finally { dbCalon.close(); }
    } else if (dataset === "daftar_tps") {
      var tps = JSON.parse(localStorage.getItem("pilkades_daftar_tps_v1") || "[]");
      if (Array.isArray(tps)) tps.forEach(function (v, i) {
        var k = idbKey(v, "tps-" + i);
        if (k) out.push({ record_key: k, data: v });
      });
    } else if (dataset === "penugasan_petugas") {
      var asg = JSON.parse(localStorage.getItem("PILKADES_PETUGAS_ASSIGN_V1") || "null");
      if (asg && Array.isArray(asg.officers)) asg.officers.forEach(function (v, i) {
        var k = idbKey(v, "officer-" + i);
        if (k) out.push({ record_key: k, data: v });
      });
    } else if (/^dpt_(aktif|arsip|riwayat|jurnal)$/.test(dataset)) {
      var store = dataset.slice(4);
      var dbDpt = await idbOpen("PilkadesDataDptDB", 2);
      try {
        var rows = await idbAll(dbDpt, store);
        rows.forEach(function (v, i) {
          var k = idbKey(v, store === "jurnal" ? "jurnal-" + i : "");
          if (k) out.push({ record_key: k, data: v });
        });
      } finally { dbDpt.close(); }
    }
    return out;
  }

  async function writeRecord(dataset, key, data) {
    if (dataset === "dps") {
      var db = await idbOpen("PILKADES_DATABASE_DPS_V1", 1);
      try {
        var current = await idbGet(db, "data", "current") || { main: [], corrections: [], duplicates: [], fileName: "Sinkronisasi pusat" };
        if (data.bucket === "meta") {
          current.fileName = data.fileName || current.fileName;
          current.savedAt = data.savedAt || current.savedAt;
        } else if (["main", "corrections", "duplicates"].indexOf(data.bucket) >= 0 && data.row) {
          if (!Array.isArray(current[data.bucket])) current[data.bucket] = [];
          var rows = current[data.bucket];
          var rowKey = function (row, index) { return data.bucket + ":" + String(row.nik || "tanpa-nik") + ":" + String(row.no || index + 1); };
          var ri = rows.findIndex(function (row, index) { return rowKey(row, index) === key; });
          if (ri < 0) rows.push(data.row); else rows[ri] = data.row;
          rows.sort(function (a, b) { return Number(a.no || 0) - Number(b.no || 0); });
        }
        await idbPut(db, "data", current);
      } finally { db.close(); }
    } else if (dataset === "quick_count") {
      if (!data || String(data.tps_id || "") + ":" + String(data.calon_nomor || "") !== key) {
        throw new Error("Kunci hasil Quick Count tidak cocok.");
      }
      var quickAll = JSON.parse(localStorage.getItem("pilkades_hasil_suara_tps_v1") || "{}");
      if (!quickAll || typeof quickAll !== "object" || Array.isArray(quickAll)) quickAll = {};
      var quickTps = String(data.tps_id);
      if (!quickAll[quickTps] || typeof quickAll[quickTps] !== "object" || Array.isArray(quickAll[quickTps])) quickAll[quickTps] = {};
      var quickCount = Number(data.suara);
      if (!Number.isSafeInteger(quickCount) || quickCount < 0) throw new Error("Jumlah suara Quick Count tidak valid.");
      quickAll[quickTps][String(data.calon_nomor)] = quickCount;
      localStorage.setItem("pilkades_hasil_suara_tps_v1", JSON.stringify(quickAll));
    } else if (dataset === "hasil_pendataan") {
      var storageKey = String(data && data.storage_key || key);
      if (!/^PILKADES_(DB_DPS_3TAB_V1|HASIL_PENDATAAN_V1|DP4_BARU_V1)$/.test(storageKey)) throw new Error("Kunci hasil pendataan tidak diizinkan.");
      localStorage.setItem(storageKey, JSON.stringify(data.value));
      window.dispatchEvent(new Event("storage"));
    } else if (dataset === "data_calon") {
      if (!data || !data.id || String(data.id) !== key) throw new Error("Kunci data calon tidak cocok.");
      var calonDb = await idbOpen("PilkadesDataCalonDB", 1);
      try { await idbPut(calonDb, "calon", data); } finally { calonDb.close(); }
    } else if (dataset === "daftar_tps") {
      var tps = JSON.parse(localStorage.getItem("pilkades_daftar_tps_v1") || "[]");
      if (!Array.isArray(tps)) tps = [];
      var ti = tps.findIndex(function (v) { return idbKey(v) === key; });
      if (ti < 0) tps.push(data); else tps[ti] = data;
      localStorage.setItem("pilkades_daftar_tps_v1", JSON.stringify(tps));
    } else if (dataset === "penugasan_petugas") {
      var asg = JSON.parse(localStorage.getItem("PILKADES_PETUGAS_ASSIGN_V1") || "null") || {};
      if (!Array.isArray(asg.officers)) asg.officers = [];
      var ai = asg.officers.findIndex(function (v) { return idbKey(v) === key; });
      if (ai < 0) asg.officers.push(data); else asg.officers[ai] = data;
      localStorage.setItem("PILKADES_PETUGAS_ASSIGN_V1", JSON.stringify(asg));
    } else if (/^dpt_(aktif|arsip|riwayat|jurnal)$/.test(dataset)) {
      var store = dataset.slice(4), dbDpt = await idbOpen("PilkadesDataDptDB", 2);
      try { await idbPut(dbDpt, store, data); } finally { dbDpt.close(); }
    }
  }

  async function listRemote(dataset) {
    var all = [], offset = 0, page;
    do {
      page = await call({ action: "list", dataset: dataset, limit: 500, offset: offset });
      all = all.concat(page.records || []);
      offset += 500;
    } while (offset < Number(page.total || 0));
    return all;
  }
  // Batasi ukuran payload per permintaan agar tetap jauh di bawah batas Edge Function 1 MB.
  async function writeBatches(dataset, items) {
    var maxBytes = 700 * 1024, batch = [], batchBytes = 180;
    async function send() {
      if (!batch.length) return;
      var result = await call({ action: "upsert", dataset: dataset, records: batch });
      if (Number(result.conflict_count || 0)) {
        var conflicts = Array.isArray(result.conflicts) ? result.conflicts.slice(0, 5).map(function (x) { return x.record_key; }).join(", ") : "";
        throw new Error(dataset + ": " + result.conflict_count + " konflik versi" + (conflicts ? " pada " + conflicts : "") + ". Data yang bertabrakan tidak ditimpa.");
      }
      batch = [];
      batchBytes = 180;
    }
    for (var i = 0; i < items.length; i++) {
      var itemText = JSON.stringify(items[i]);
      var itemBytes = new TextEncoder().encode(itemText).byteLength + 1;
      if (itemBytes + 180 > maxBytes) {
        throw new Error(dataset + ": satu record (" + items[i].record_key + ") terlalu besar untuk dikirim aman. Record perlu dipecah menjadi bagian kecil.");
      }
      if (batch.length >= 200 || batchBytes + itemBytes > maxBytes) await send();
      batch.push(items[i]);
      batchBytes += itemBytes;
    }
    await send();
  }

  async function syncDataset(dataset) {
    var local = await readDataset(dataset), remote = await listRemote(dataset);
    var lm = new Map(local.map(function (x) { return [x.record_key, x.data]; }));
    var rm = new Map(remote.map(function (x) { return [x.record_key, x]; }));
    var baseline = readBaseline(), prefix = dataset + "::", writes = [], pulls = [];
    local.forEach(function (item) {
      var key = item.record_key, server = rm.get(key), prior = baseline[prefix + key], localHash = hash(item.data);
      if (!server) {
        writes.push({ record_key: key, expected_version: 0, data: item.data });
      } else if (hash(server.data) !== localHash) {
        if (prior && Number(prior.version) === Number(server.version) && prior.hash === hash(server.data)) {
          writes.push({ record_key: key, expected_version: Number(server.version), data: item.data });
        } else {
          throw new Error(dataset + ": konflik pada " + key + ". Tidak ada data yang ditimpa.");
        }
      }
    });
    if (writes.length) {
      await writeBatches(dataset, writes);
      remote = await listRemote(dataset);
      rm = new Map(remote.map(function (x) { return [x.record_key, x]; }));
    }
    for (var j = 0; j < remote.length; j++) {
      var rec = remote[j], localValue = lm.get(rec.record_key), prior2 = baseline[prefix + rec.record_key];
      if (localValue === undefined) pulls.push(rec);
      else if (hash(localValue) !== hash(rec.data) && prior2 && Number(prior2.version) === Number(rec.version) && prior2.hash === hash(localValue)) pulls.push(rec);
    }
    if (dataset === "dps" && pulls.length) {
      var dpsDb = await idbOpen("PILKADES_DATABASE_DPS_V1", 1);
      try {
        var dpsCurrent = await idbGet(dpsDb, "data", "current") || { main: [], corrections: [], duplicates: [], fileName: "Sinkronisasi pusat" };
        var rowIndexes = new Map();
        ["main", "corrections", "duplicates"].forEach(function (bucket) {
          if (!Array.isArray(dpsCurrent[bucket])) dpsCurrent[bucket] = [];
          dpsCurrent[bucket].forEach(function (row, index) {
            rowIndexes.set(bucket + ":" + String(row.nik || "tanpa-nik") + ":" + String(row.no || index + 1), { bucket: bucket, index: index });
          });
        });
        pulls.forEach(function (item) {
          var data = item.data, key = item.record_key;
          if (data.bucket === "meta") {
            dpsCurrent.fileName = data.fileName || dpsCurrent.fileName;
            dpsCurrent.savedAt = data.savedAt || dpsCurrent.savedAt;
          } else if (["main", "corrections", "duplicates"].indexOf(data.bucket) >= 0 && data.row) {
            var found = rowIndexes.get(key);
            if (found) dpsCurrent[found.bucket][found.index] = data.row;
            else {
              var targetRows = dpsCurrent[data.bucket];
              var newIndex = targetRows.push(data.row) - 1;
              rowIndexes.set(key, { bucket: data.bucket, index: newIndex });
            }
          }
        });
        ["main", "corrections", "duplicates"].forEach(function (bucket) {
          dpsCurrent[bucket].sort(function (a, b) { return Number(a.no || 0) - Number(b.no || 0); });
        });
        await idbPut(dpsDb, "data", dpsCurrent);
      } finally { dpsDb.close(); }
    } else if (/^dpt_(aktif|arsip|riwayat|jurnal)$/.test(dataset) && pulls.length) {
      var dptStore = dataset.slice(4);
      var dptDb = await idbOpen("PilkadesDataDptDB", 2);
      try {
        await idbPutMany(dptDb, dptStore, pulls.map(function (item) { return item.data; }), 400);
      } finally { dptDb.close(); }
    } else {
      for (var p = 0; p < pulls.length; p++) await writeRecord(dataset, pulls[p].record_key, pulls[p].data);
    }
    // Hindari dua kali unduh seluruh dataset besar: pakai hasil awal bila tidak ada push,
    // dan hanya ambil ulang sekali setelah push agar baseline memakai versi server terbaru.
    var fresh = writes.length ? await listRemote(dataset) : remote;
    fresh.forEach(function (rec) { baseline[prefix + rec.record_key] = { version: Number(rec.version), hash: hash(rec.data) }; });
    saveBaseline(baseline);
    return { pushed: writes.length, pulled: pulls.length, total: fresh.length };
  }

  var activeDatasets = [];
  var pendingPageSync = false;
  function datasetsForPage(pageName) {
    var p = String(pageName || "").trim();
    var map = {
      "Pendataan Pemilih (DPS)": ["dps", "hasil_pendataan"],
      "Database DPS": ["dps", "hasil_pendataan"],
      "Rekap DPS": ["dps", "hasil_pendataan"],
      "Daftar Pemilih (DPT)": ["dpt_aktif", "dpt_arsip", "dpt_riwayat", "dpt_jurnal"],
      "Data Calon Kepala Desa": ["data_calon"],
      "Data Petugas KPPS": ["penugasan_petugas"],
      "Data TPS": ["daftar_tps"],
      "Quick Count": ["quick_count", "data_calon", "daftar_tps"],
      "Penghitungan Suara": ["quick_count", "data_calon", "daftar_tps"],
      "Rekapitulasi Suara": ["quick_count", "data_calon", "daftar_tps"]
    };
    return map[p] || [];
  }
  function currentPageName() {
    try {
      if (typeof window.__pilkadesCurrentPage === "function") return window.__pilkadesCurrentPage();
      var crumb = document.getElementById("crumb");
      return crumb ? crumb.textContent.trim() : "";
    } catch (_) { return ""; }
  }
  async function runSync(requestedDatasets) {
    if (BUSY) return;
    if (!isOfficeAdmin()) { setStatus("Login Admin/Panitia diperlukan", true); return; }
    var names = Array.isArray(requestedDatasets) ? requestedDatasets.slice() : activeDatasets.slice();
    names = names.filter(function (name, index) {
      return ["dps", "hasil_pendataan", "dpt_aktif", "dpt_arsip", "dpt_riwayat", "dpt_jurnal", "daftar_tps", "penugasan_petugas", "data_calon", "quick_count"].indexOf(name) >= 0 && names.indexOf(name) === index;
    });
    if (!names.length) { setStatus("Tidak ada dataset untuk halaman ini.", false); return; }
    BUSY = true;
    setStatus("Mengambil data halaman…", false);
    try {
      var summary = [], failures = [], totalPulled = 0;
      for (var i = 0; i < names.length; i++) {
        try {
          var result = await syncDataset(names[i]);
          totalPulled += Number(result.pulled || 0);
          summary.push(names[i] + ": " + result.pushed + "↑ " + result.pulled + "↓");
        } catch (datasetError) {
          failures.push(names[i] + ": " + (datasetError.message || "gagal"));
          summary.push(names[i] + ": gagal");
          console.error("Sinkronisasi dataset " + names[i] + ":", datasetError);
        }
      }
      var message = "Sinkron halaman selesai · " + summary.join(" | ");
      if (failures.length) message += " · Perlu pemeriksaan: " + failures.join("; ");
      setStatus(message, failures.length > 0);
      var reloadKey = "PILKADES_CENTRAL_SYNC_RELOAD_PENDING";
      var reloadPending = false;
      try { reloadPending = sessionStorage.getItem(reloadKey) === "1"; } catch (_) {}
      if (totalPulled > 0 && !reloadPending) {
        try { sessionStorage.setItem(reloadKey, "1"); } catch (_) {}
        setStatus("Data pusat diterima. Memuat ulang tampilan…", false);
        setTimeout(function () { window.location.reload(); }, 700);
      } else if (reloadPending) {
        try { sessionStorage.removeItem(reloadKey); } catch (_) {}
      }
    } catch (err) {
      setStatus(err.message || "Sinkronisasi gagal.", true);
      console.error("Pilkades central sync:", err);
    } finally {
      BUSY = false;
      if (pendingPageSync) {
        pendingPageSync = false;
        if (activeDatasets.length) setTimeout(function () { runSync(activeDatasets); }, 0);
      }
    }
  }
  function onPageChanged(pageName) {
    activeDatasets = datasetsForPage(pageName);
    if (!activeDatasets.length) {
      setStatus("Sinkronisasi menunggu halaman data.", false);
      return;
    }
    if (BUSY) { pendingPageSync = true; return; }
    runSync(activeDatasets);
  }

  function installUi() {
    if (!document.body || !isOfficeAdmin() || document.getElementById("pilkadesCentralSyncButton")) return;
    if (authWatch) { clearInterval(authWatch); authWatch = null; }
    var wrap = document.createElement("div");
    wrap.id = "pilkadesCentralSyncUi";
    wrap.style.cssText = "position:fixed;right:14px;bottom:14px;z-index:99999;background:#fff;border:1px solid #d7e2ef;border-radius:10px;box-shadow:0 5px 22px #17345422;padding:9px 11px;display:flex;align-items:center;gap:9px;max-width:min(94vw,560px);font:12px Segoe UI,Arial";
    var button = document.createElement("button");
    button.id = "pilkadesCentralSyncButton"; button.type = "button"; button.textContent = "Sinkronkan";
    button.style.cssText = "border:0;border-radius:7px;background:#245fb5;color:#fff;padding:8px 11px;font-weight:700;cursor:pointer";
    button.addEventListener("click", function () { runSync(activeDatasets); });
    var status = document.createElement("span"); status.id = "pilkadesCentralSyncStatus"; status.textContent = "Sinkronisasi pusat siap";
    wrap.appendChild(button); wrap.appendChild(status); document.body.appendChild(wrap);
    // Sinkronkan hanya dataset yang terkait halaman aktif.
    onPageChanged(currentPageName());
    if (!timer) timer = setInterval(function () {
      if (!document.hidden && isOfficeAdmin() && activeDatasets.length) runSync(activeDatasets);
    }, 300000);
  }
  function boot() {
    installUi();
    if (!window.__pilkadesSyncObserver && document.body) {
      window.__pilkadesSyncObserver = new MutationObserver(function () { installUi(); });
      window.__pilkadesSyncObserver.observe(document.body, { childList: true, subtree: true });
    }
    // Login dan pemulihan sesi aplikasi berlangsung asynchronous setelah script ini dimuat.
    // Periksa sesi berkala agar sinkronisasi tidak terlewat hanya karena script berjalan lebih dahulu.
    if (!document.getElementById("pilkadesCentralSyncButton") && !authWatch) {
      authWatchAttempts = 0;
      authWatch = setInterval(function () {
        authWatchAttempts++;
        installUi();
        if (document.getElementById("pilkadesCentralSyncButton") || authWatchAttempts >= 240) {
          clearInterval(authWatch);
          authWatch = null;
        }
      }, 500);
    }
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
  window.addEventListener("pilkades:session-ready", installUi);
  window.addEventListener("pilkades:page-changed", function (event) { onPageChanged(event && event.detail && event.detail.page || currentPageName()); });
  window.addEventListener("pageshow", installUi);
  window.addEventListener("focus", installUi);
  document.addEventListener("visibilitychange", function () { if (!document.hidden) installUi(); });
  window.addEventListener("storage", function () {
    // Perubahan storage lintas-tab tidak memicu sinkronisasi seluruh dataset.
    // Sinkronisasi tetap tersedia melalui tombol dan jadwal berkala.
    installUi();
  });
})();