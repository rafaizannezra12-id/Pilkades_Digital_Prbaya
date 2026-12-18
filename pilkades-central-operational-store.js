(function (w) {
  "use strict";
  if (w.PilkadesCentralOperationalStore) return;
  var api = w.PilkadesSupabaseData;
  var versions = { daftar_tps: new Map(), dptb: new Map(), dpt_aktif: new Map() };
  var dptActiveMap = new Map();
  var ready = false;
  var initializing = null;
  var initializingKey = "";
  var initializationGeneration = 0;
  var initializedToken = "";
  var initializedUserId = "";
  var dptbRows = [];
  var dptbMap = new Map();
  var dptArsipRows = [];
  var dptRiwayatRows = [];
  var dptJurnalRows = [];
  var dptCorrectionsRows = [];
  var quickCountMap = {};
  var pendataanState = { logs: {}, dp4Baru: [], rows: [] };
  var assignmentState = null;
  var kppsAssignmentState = null;
  var realtimeClient = null;
  var realtimeChannel = null;
  var liveRefreshTimers = Object.create(null);
  var liveRefreshInFlight = Object.create(null);
  var REALTIME_URL = "https://ynvxmbxkxqsrwtnrdyhp.supabase.co";
  var REALTIME_KEY = "sb_publishable_08YHRSUcnnksORSL-mluzw_MfAtrxJE";

  function stopRealtime() {
    Object.keys(liveRefreshTimers).forEach(function(key) {
      clearTimeout(liveRefreshTimers[key]);
      delete liveRefreshTimers[key];
    });
    if (realtimeClient && realtimeChannel) {
      try { realtimeClient.removeChannel(realtimeChannel); } catch (_) {}
    }
    realtimeChannel = null;
  }

  async function refreshLiveDataset(dataset, tokenNow) {
    if (!ready || readSessionToken() !== tokenNow) return;
    if (liveRefreshInFlight[dataset]) return liveRefreshInFlight[dataset];
    var task = (async function() {
      if (dataset === "dpt_koreksi") {
        var correctionRows = await api.listAll("dpt_koreksi", { pageSize: 500, sessionToken: tokenNow });
        if (!ready || readSessionToken() !== tokenNow) return;
        dptCorrectionsRows = unpack(correctionRows, "dpt_koreksi");
      } else if (dataset === "dpt_aktif") {
        var dptRows = await api.listAll("dpt_aktif", { pageSize: 500, sessionToken: tokenNow });
        if (!ready || readSessionToken() !== tokenNow) return;
        if (typeof daftarDptData !== "undefined") daftarDptData = unpack(dptRows, "dpt_aktif");
        dptActiveMap = new Map((dptRows || []).map(function(row) {
          return [String(row.record_key), {
            record_key: String(row.record_key),
            data: cloneData(row.data || {}),
            version: Number(row.version) || 0,
            is_deleted: !!row.is_deleted
          }];
        }));
        if (typeof dptDataSiap !== "undefined") dptDataSiap = true;
      } else {
        return;
      }
      if (typeof w.render === "function") w.render();
      w.dispatchEvent(new CustomEvent("pilkades:operational-data-updated", { detail: { dataset: dataset } }));
    })();
    liveRefreshInFlight[dataset] = task;
    try { await task; }
    finally { delete liveRefreshInFlight[dataset]; }
  }

  function startRealtime() {
    if (realtimeChannel || !w.supabase || typeof w.supabase.createClient !== "function") return;
    try {
      if (!realtimeClient) {
        realtimeClient = w.supabase.createClient(REALTIME_URL, REALTIME_KEY, {
          auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
        });
      }
      var tokenNow = readSessionToken();
      realtimeChannel = realtimeClient
        .channel("pilkades:updates")
        .on("broadcast", { event: "dataset_changed" }, function(message) {
          var payload = message && message.payload ? message.payload : message || {};
          var dataset = String(payload.dataset || "");
          if (dataset !== "dpt_koreksi" && dataset !== "dpt_aktif") return;
          if (liveRefreshTimers[dataset]) clearTimeout(liveRefreshTimers[dataset]);
          liveRefreshTimers[dataset] = setTimeout(function() {
            delete liveRefreshTimers[dataset];
            refreshLiveDataset(dataset, tokenNow).catch(function(error) {
              console.warn("Pembaruan realtime " + dataset + " gagal:", error);
            });
          }, 120);
        })
        .subscribe(function(status) {
          if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
            console.warn("Koneksi realtime Pilkades terputus:", status);
          }
        });
    } catch (error) {
      realtimeChannel = null;
      console.warn("Realtime koreksi DPT belum dapat diaktifkan:", error);
    }
  }

  function stableValue(value) {
    if (Array.isArray(value)) return value.map(stableValue);
    if (value && typeof value === "object") {
      var out = {};
      Object.keys(value).sort().forEach(function (key) { out[key] = stableValue(value[key]); });
      return out;
    }
    return value;
  }
  function sameValue(a, b) {
    return JSON.stringify(stableValue(a)) === JSON.stringify(stableValue(b));
  }
  // Cache harus terpisah dari objek UI agar mutasi in-memory tetap terdeteksi.
  function cloneData(value) {
    return value == null ? value : JSON.parse(JSON.stringify(value));
  }
  function keyOf(row) {
    return String(row && row.id != null ? row.id : "").trim();
  }
  function unpack(rows, dataset) {
    var map = new Map();
    (rows || []).forEach(function (row) {
      if (!row) return;
      map.set(String(row.record_key), Number(row.version) || 0);
    });
    versions[dataset] = map;
    return (rows || []).filter(function (row) {
      return row && !row.is_deleted && row.data && typeof row.data === "object";
    }).map(function (row) { return row.data; });
  }
  async function replaceCachedDataset(dataset, records, cache) {
    if (!Array.isArray(records)) throw new Error("Format data tidak valid.");
    var next = new Map();
    records.forEach(function (record) {
      var key = keyOf(record);
      if (!key) throw new Error("Ada data tanpa ID permanen.");
      if (next.has(key)) throw new Error("ID data ganda: " + key);
      next.set(key, record);
    });
    var writes = [];
    next.forEach(function (record, key) {
      var prior = cache.get(key);
      if (!prior || prior.is_deleted || !sameValue(prior.data, record)) {
        writes.push({ record_key: key, expected_version: prior ? Number(prior.version) : 0, data: record });
      }
    });
    for (var i = 0; i < writes.length; i += 200) {
      var result = await api.writeBatch(dataset, writes.slice(i, i + 200));
      if (result.conflict_count) throw new Error("Konflik penyimpanan " + dataset + ". Muat ulang data sebelum mencoba lagi.");
      (result.saved || []).forEach(function (row) {
        cache.set(String(row.record_key), {
          record_key: String(row.record_key),
          data: cloneData(row.data || next.get(String(row.record_key))),
          version: Number(row.version) || 1,
          is_deleted: false
        });
      });
    }
    var removals = [];
    cache.forEach(function (prior, key) {
      if (!next.has(key) && !prior.is_deleted) removals.push({ record_key: key, expected_version: Number(prior.version) || 0 });
    });
    for (var j = 0; j < removals.length; j += 200) {
      var batch = removals.slice(j, j + 200);
      var deleted = await api.request({ action: "delete", dataset: dataset, records: batch });
      if (deleted.conflict_count) throw new Error("Konflik penghapusan " + dataset + ".");
      (deleted.saved || []).forEach(function(row) {
        var key = String(row.record_key);
        var prior = cache.get(key) || { record_key: key, data: {}, version: 0 };
        cache.set(key, { record_key: key, data: prior.data, version: Number(row.version) || prior.version, is_deleted: true });
      });
    }
    next.forEach(function (record, key) {
      if (!cache.has(key)) cache.set(key, { record_key: key, data: cloneData(record), version: 1 });
    });
    return true;
  }
  async function replace(dataset, records) {
    if (!ready) throw new Error("Penyimpanan pusat belum siap.");
    if (dataset === "dpt_aktif") {
      if (!Array.isArray(records)) throw new Error("Format data DPT tidak valid.");
      // Jangan mengandalkan cache lama: ambil seluruh DPT aktif terkini dari Supabase
      // sebelum menghitung record yang harus diganti/dihapus.
      var currentDptRows = await api.listAll("dpt_aktif", { pageSize: 500, includeDeleted: true });
      dptActiveMap.clear();
      (currentDptRows || []).forEach(function(row) {
        if (!row) return;
        dptActiveMap.set(String(row.record_key), {
          record_key: String(row.record_key),
          data: cloneData(row.data || {}),
          version: Number(row.version) || 0,
          is_deleted: !!row.is_deleted
        });
      });
      await replaceCachedDataset(dataset, records, dptActiveMap);
      // Verifikasi hasil akhir dari server. Jangan laporkan sukses jika masih ada
      // record lama, ada record hilang, atau isi data tidak sama dengan hasil generate.
      var verifiedRows = await api.listAll("dpt_aktif", { pageSize: 500 });
      var verified = new Map();
      (verifiedRows || []).forEach(function(row) {
        if (row && !row.is_deleted && row.data && typeof row.data === "object") {
          verified.set(String(row.record_key), row.data);
        }
      });
      if (verified.size !== records.length) {
        throw new Error("Penggantian DPT belum lengkap: jumlah data pusat " + verified.size + " berbeda dari hasil generate " + records.length + ".");
      }
      for (var v = 0; v < records.length; v++) {
        var expectedKey = keyOf(records[v]);
        if (!verified.has(expectedKey) || !sameValue(verified.get(expectedKey), records[v])) {
          throw new Error("Verifikasi DPT gagal pada record " + expectedKey + ". Hasil generate belum dinyatakan berhasil.");
        }
      }
      dptActiveMap.clear();
      (verifiedRows || []).forEach(function(row) {
        if (!row) return;
        dptActiveMap.set(String(row.record_key), {
          record_key: String(row.record_key),
          data: cloneData(row.data || {}),
          version: Number(row.version) || 0,
          is_deleted: !!row.is_deleted
        });
      });
      return true;
    }
    if (dataset === "dptb") {
      var currentDptbRows = await api.listAll("dptb", { pageSize: 500, includeDeleted: true });
      dptbMap = new Map((currentDptbRows || []).map(function (row) {
        return [String(row.record_key), { record_key: String(row.record_key), data: cloneData(row.data || {}), version: Number(row.version) || 0, is_deleted: !!row.is_deleted }];
      }));
      await replaceCachedDataset(dataset, records, dptbMap);
      dptbRows = (currentDptbRows || []).filter(function (row) { return row && !row.is_deleted; }).map(function (row) { return row.data; });
      return true;
    }
    if (!Array.isArray(records)) throw new Error("Format data tidak valid.");
    var oldRows = await api.listAll(dataset, { pageSize: 500, includeDeleted: true });
    var old = new Map();
    oldRows.forEach(function (row) { if (row) old.set(String(row.record_key), row); });
    var next = new Map();
    records.forEach(function (record) {
      var key = keyOf(record);
      if (!key) throw new Error("Ada data tanpa ID permanen.");
      if (next.has(key)) throw new Error("ID data ganda: " + key);
      next.set(key, record);
    });
    var writes = [];
    next.forEach(function (record, key) {
      var prior = old.get(key);
      if (!prior || prior.is_deleted || !sameValue(prior.data, record)) {
        writes.push({
          record_key: key,
          expected_version: prior ? Number(prior.version) : 0,
          data: record
        });
      }
    });
    for (var i = 0; i < writes.length; i += 200) {
      var result = await api.writeBatch(dataset, writes.slice(i, i + 200));
      if (result.conflict_count) throw new Error("Konflik penyimpanan " + dataset + ". Muat ulang data sebelum mencoba lagi.");
    }
    var removals = [];
    old.forEach(function (prior, key) {
      if (!next.has(key) && !prior.is_deleted) removals.push({ record_key: key, expected_version: Number(prior.version) });
    });
    for (var j = 0; j < removals.length; j += 200) {
      var deleted = await api.request({ action: "delete", dataset: dataset, records: removals.slice(j, j + 200) });
      if (deleted.conflict_count) throw new Error("Konflik penghapusan " + dataset + ".");
    }
    var refreshed = await api.listAll(dataset, { pageSize: 500 });
    unpack(refreshed, dataset);
    return true;
  }
  function readSessionToken() {
    try { return sessionStorage.getItem("pilkades_session_token") || ""; }
    catch (_) { return ""; }
  }
  function initialize(user) {
    var tokenNow = readSessionToken();
    if (!tokenNow) return Promise.reject(new Error("Sesi petugas tidak tersedia. Silakan login kembali."));
    var userId = String(user && (user.id || user.petugas_id || user.username) || "");
    var requestKey = tokenNow + "::" + userId;
    if (ready && initializedToken === tokenNow && initializedUserId === userId) return Promise.resolve(true);
    if (initializing && initializingKey === requestKey) return initializing;
    if (initializing || (ready && (initializedToken !== tokenNow || initializedUserId !== userId))) reset();
    var generation = ++initializationGeneration;
    initializingKey = requestKey;
    var task = initializeOnce(user, tokenNow, generation).finally(function () {
      if (initializing === task) {
        initializing = null;
        initializingKey = "";
      }
    });
    initializing = task;
    return task;
  }
  async function initializeOnce(user, tokenNow, generation) {
    if (!api) throw new Error("Modul Supabase belum dimuat.");
    var mode = String(user && user.mode || "").trim().toLowerCase();
    var role = String(user && user.peran || "").trim().toLowerCase().replace(/\\s+/g, " ");
    var isKpps = mode === "kpps" || ["kpps", "ketua kpps", "petugas rekap / quick count"].indexOf(role) >= 0;
    var isLimitedRole = ["calon kepala desa", "calon", "calon kades", "pemantau"].indexOf(role) >= 0 ||
      mode === "calon" || mode === "pemantau";
    // Muat data yang dibutuhkan dashboard lebih dahulu. Dataset arsip dan
    // hasil pendataan yang besar dimuat setelah dashboard pertama tampil.
    var coreResults = await Promise.all([
      api.listAll("daftar_tps", { pageSize: 500, sessionToken: tokenNow }),
      api.listAll("dptb", { pageSize: 500, sessionToken: tokenNow }),
      api.listAll("dpt_aktif", { pageSize: 500, sessionToken: tokenNow }),
      api.listAll("quick_count", { pageSize: 500, sessionToken: tokenNow }),
      api.listAll("dpt_koreksi", { pageSize: 500, sessionToken: tokenNow }),
      isKpps
        ? api.request({ action: "assignment" }, tokenNow)
        : isLimitedRole ? Promise.resolve(null) : api.get("penugasan_petugas", "current", { sessionToken: tokenNow })
    ]);
    if (generation !== initializationGeneration || readSessionToken() !== tokenNow) {
      throw new Error("Sesi petugas berubah saat data dimuat. Silakan buka ulang aplikasi.");
    }
    if (typeof daftarTpsData !== "undefined") daftarTpsData = unpack(coreResults[0], "daftar_tps");
    dptbRows = unpack(coreResults[1], "dptb");
    dptbMap = new Map((coreResults[1] || []).map(function (row) { return [String(row.record_key), { record_key: String(row.record_key), data: cloneData(row.data), version: Number(row.version) || 0, is_deleted: !!row.is_deleted }]; }));
    if (typeof daftarDptData !== "undefined") daftarDptData = unpack(coreResults[2], "dpt_aktif");
    dptActiveMap = new Map((coreResults[2] || []).map(function (row) { return [String(row.record_key), { record_key: String(row.record_key), data: cloneData(row.data), version: Number(row.version) || 0, is_deleted: !!row.is_deleted }]; }));
    quickCountMap = {};
    unpack(coreResults[3], "quick_count").forEach(function (row) {
      if (row && row.tpsId != null) quickCountMap[String(row.tpsId)] = {
        hasil: row.hasil && typeof row.hasil === "object" ? row.hasil : {},
        jadwal: row.jadwal && typeof row.jadwal === "object" ? row.jadwal : {}
      };
    });
    dptCorrectionsRows = unpack(coreResults[4], "dpt_koreksi");
    assignmentState = !isKpps && coreResults[5] && coreResults[5].data && typeof coreResults[5].data === "object" ? coreResults[5].data : null;
    kppsAssignmentState = isKpps && coreResults[5] && coreResults[5].assignment && coreResults[5].assignment.tps
      ? coreResults[5].assignment : null;
    if (isKpps && (!kppsAssignmentState || !kppsAssignmentState.tps.id)) {
      throw new Error("Penugasan TPS KPPS belum berhasil diverifikasi dari Supabase.");
    }
    if (typeof dptDataSiap !== "undefined") dptDataSiap = true;
    // Render dashboard sekarang; halaman berat tetap menunggu sampai dataset
    // sekundernya selesai dimuat. Store belum dinyatakan siap untuk operasi tulis.
    if (typeof w.render === "function") w.render();

    var secondaryResults = await Promise.all([
      (isKpps || isLimitedRole) ? Promise.resolve([]) : api.listAll("dpt_arsip", { pageSize: 500, sessionToken: tokenNow }),
      (isKpps || isLimitedRole) ? Promise.resolve([]) : api.listAll("dpt_riwayat", { pageSize: 500, sessionToken: tokenNow }),
      (isKpps || isLimitedRole) ? Promise.resolve([]) : api.listAll("dpt_jurnal", { pageSize: 500, sessionToken: tokenNow }),
      (isKpps || isLimitedRole) ? Promise.resolve([]) : api.listAll("hasil_pendataan", { pageSize: 500, sessionToken: tokenNow })
    ]);
    if (generation !== initializationGeneration || readSessionToken() !== tokenNow) {
      throw new Error("Sesi petugas berubah saat data dimuat. Silakan buka ulang aplikasi.");
    }
    if (typeof daftarTpsData !== "undefined") daftarTpsData = unpack(results[0], "daftar_tps");
    dptbRows = unpack(results[1], "dptb");
    dptbMap = new Map((results[1] || []).map(function (row) { return [String(row.record_key), { record_key: String(row.record_key), data: cloneData(row.data), version: Number(row.version) || 0, is_deleted: !!row.is_deleted }]; }));
    if (typeof daftarDptData !== "undefined") daftarDptData = unpack(results[2], "dpt_aktif");
    dptActiveMap = new Map((results[2] || []).map(function (row) { return [String(row.record_key), { record_key: String(row.record_key), data: cloneData(row.data), version: Number(row.version) || 0, is_deleted: !!row.is_deleted }]; }));
    dptArsipRows = unpack(secondaryResults[0], "dpt_arsip");
    dptRiwayatRows = unpack(secondaryResults[1], "dpt_riwayat");
    dptJurnalRows = unpack(secondaryResults[2], "dpt_jurnal");
    pendataanState = loadPendataanChunks(secondaryResults[3]);
    ready = true;
    initializedToken = tokenNow;
    initializedUserId = String(user && (user.id || user.petugas_id || user.username) || "");
    startRealtime();
    if (typeof w.render === "function") w.render();
    w.dispatchEvent(new Event("pilkadesCentralStoreReady"));
    return true;
  }
  // Hasil pendataan disimpan sebagai beberapa record kecil agar setiap request
  // tetap jauh di bawah batas payload Edge Function 1 MB.
  var PENDATAAN_CHUNK_BYTES = 360 * 1024;
  function chunkPendataanItems(items) {
    var chunks = [], current = [], currentBytes = 0;
    (items || []).forEach(function (item) {
      var itemBytes = new TextEncoder().encode(JSON.stringify(item)).length + 2;
      if (itemBytes > PENDATAAN_CHUNK_BYTES) throw new Error("Satu bagian hasil pendataan terlalu besar untuk disimpan.");
      if (current.length && currentBytes + itemBytes > PENDATAAN_CHUNK_BYTES) {
        chunks.push(current); current = []; currentBytes = 0;
      }
      current.push(item); currentBytes += itemBytes;
    });
    if (current.length) chunks.push(current);
    return chunks;
  }
  function loadPendataanChunks(rows) {
    var records = new Map();
    (rows || []).forEach(function (row) {
      if (row && !row.is_deleted) records.set(String(row.record_key), row.data || {});
    });
    var manifest = records.get("current:manifest");
    if (!manifest || manifest.format !== "chunks-v1") {
      var legacy = records.get("current");
      return legacy && typeof legacy === "object"
        ? { logs: legacy.logs && typeof legacy.logs === "object" ? legacy.logs : {}, dp4Baru: Array.isArray(legacy.dp4Baru) ? legacy.dp4Baru : [] }
        : { logs: {}, dp4Baru: [] };
    }
    var logs = {}, dp4Baru = [], rows = [];
    for (var i = 0; i < Number(manifest.logsChunks || 0); i++) {
      var logPart = records.get("current:v" + String(manifest.generation || "") + ":logs:" + String(i).padStart(5, "0"));
      if (!logPart || !Array.isArray(logPart.entries)) throw new Error("Bagian hasil pendataan log tidak lengkap. Data tidak dimuat sebagian.");
      logPart.entries.forEach(function (entry) { if (Array.isArray(entry) && entry.length === 2) logs[entry[0]] = entry[1]; });
    }
    for (var j = 0; j < Number(manifest.dp4Chunks || 0); j++) {
      var dp4Part = records.get("current:v" + String(manifest.generation || "") + ":dp4:" + String(j).padStart(5, "0"));
      if (!dp4Part || !Array.isArray(dp4Part.rows)) throw new Error("Bagian data pemilih baru tidak lengkap. Data tidak dimuat sebagian.");
      dp4Baru.push.apply(dp4Baru, dp4Part.rows);
    }
    for (var k = 0; k < Number(manifest.rowsChunks || 0); k++) {
      var rowsPart = records.get("current:v" + String(manifest.generation || "") + ":rows:" + String(k).padStart(5, "0"));
      if (!rowsPart || !Array.isArray(rowsPart.rows)) throw new Error("Bagian snapshot hasil akhir tidak lengkap. Data tidak dimuat sebagian.");
      rows.push.apply(rows, rowsPart.rows);
    }
    return { logs: logs, dp4Baru: dp4Baru, rows: rows };
  }
  async function savePendataanChunks(state) {
    var next = { logs: state && state.logs && typeof state.logs === "object" ? state.logs : {}, dp4Baru: Array.isArray(state && state.dp4Baru) ? state.dp4Baru : [], rows: Array.isArray(state && state.rows) ? state.rows : [] };
    var oldRows = await api.listAll("hasil_pendataan", { pageSize: 1 });
    var oldKeys = new Set((oldRows || []).filter(function (r) { return r && !r.is_deleted; }).map(function (r) { return String(r.record_key); }));
    var logEntries = Object.keys(next.logs).map(function (key) { return [key, next.logs[key]]; });
    var logChunks = chunkPendataanItems(logEntries);
    var dp4Chunks = chunkPendataanItems(next.dp4Baru);
    var rowsChunks = chunkPendataanItems(next.rows);
    var generation = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    var prefix = "current:v" + generation + ":";
    var newKeys = new Set();
    for (var i = 0; i < logChunks.length; i++) {
      var key = prefix + "logs:" + String(i).padStart(5, "0");
      await api.write("hasil_pendataan", key, { kind: "logs", entries: logChunks[i] });
      newKeys.add(key);
    }
    for (var j = 0; j < dp4Chunks.length; j++) {
      var dpKey = prefix + "dp4:" + String(j).padStart(5, "0");
      await api.write("hasil_pendataan", dpKey, { kind: "dp4", rows: dp4Chunks[j] });
      newKeys.add(dpKey);
    }
    for (var r = 0; r < rowsChunks.length; r++) {
      var rowsKey = prefix + "rows:" + String(r).padStart(5, "0");
      await api.write("hasil_pendataan", rowsKey, { kind: "rows", rows: rowsChunks[r] });
      newKeys.add(rowsKey);
    }
    // Manifest ditulis terakhir: pembaca hanya menganggap satu versi lengkap sebagai aktif.
    await api.write("hasil_pendataan", "current:manifest", {
      format: "chunks-v1", generation: generation, logsChunks: logChunks.length, dp4Chunks: dp4Chunks.length,
      logsTotal: logEntries.length, dp4Total: next.dp4Baru.length, rowsChunks: rowsChunks.length, rowsTotal: next.rows.length, savedAt: new Date().toISOString()
    });
    newKeys.add("current:manifest");
    for (var k = 0; k < oldRows.length; k++) {
      var oldKey = String(oldRows[k].record_key || "");
      if (!oldRows[k].is_deleted && oldKey !== "current" && oldKey.indexOf("current:") === 0 && !newKeys.has(oldKey)) {
        await api.remove("hasil_pendataan", oldKey);
      }
    }
    pendataanState = next;
    return true;
  }

  function packJournal(journal) {
    var meta = Object.assign({}, journal || {});
    var active = Array.isArray(meta.aktifSimpan) ? meta.aktifSimpan : [];
    var archive = Array.isArray(meta.arsipSimpan) ? meta.arsipSimpan : [];
    var history = Array.isArray(meta.riwayatSimpan) ? meta.riwayatSimpan : [];
    var removeArchive = Array.isArray(meta.arsipHapus) ? meta.arsipHapus : [];
    delete meta.aktifSimpan; delete meta.arsipSimpan; delete meta.riwayatSimpan; delete meta.arsipHapus;
    var out = [{ id: "meta", record_type: "meta", value: meta }];
    function append(kind, values) {
      values.forEach(function(value, index) {
        out.push({ id: kind + ":" + String(index + 1).padStart(7, "0"), record_type: kind, index: index + 1, value: value });
      });
    }
    append("aktif", active); append("arsip", archive); append("riwayat", history); append("hapus-arsip", removeArchive);
    return out;
  }
  function unpackJournal(rows) {
    var out = { aktifSimpan: [], arsipSimpan: [], riwayatSimpan: [], arsipHapus: [] };
    (rows || []).forEach(function(row) {
      if (!row) return;
      if (row.record_type === "meta" && row.value && typeof row.value === "object") Object.assign(out, row.value);
      else if (row.record_type === "aktif") out.aktifSimpan.push(row);
      else if (row.record_type === "arsip") out.arsipSimpan.push(row);
      else if (row.record_type === "riwayat") out.riwayatSimpan.push(row);
      else if (row.record_type === "hapus-arsip") out.arsipHapus.push(row.value);
    });
    ["aktifSimpan", "arsipSimpan", "riwayatSimpan"].forEach(function(key) {
      out[key] = out[key].sort(function(a,b){ return Number(a.index)-Number(b.index); }).map(function(row){ return row.value; });
    });
    return out;
  }
  function getCorrections() {
    return dptCorrectionsRows.map(function (row) {
      var copy = Object.assign({}, row);
      delete copy.record_type;
      return copy;
    });
  }
  async function saveCorrections(records) {
    if (!Array.isArray(records)) throw new Error("Daftar koreksi tidak valid.");
    var rows = await api.listAll("dpt_koreksi", { pageSize: 500 });
    var existing = new Map(rows.map(function (row) { return [String(row.record_key), row]; }));
    var user = w.currentUser || w.activeUser || {};
    var isKpps = String(user.mode || "").toLowerCase() === "kpps";
    for (var i = 0; i < records.length; i++) {
      var item = records[i], key = String(item && item.id || "").trim();
      if (!key) throw new Error("Pengajuan koreksi tanpa ID tidak dapat disimpan.");
      var data = Object.assign({ record_type: "koreksi" }, item);
      var prior = existing.get(key);
      if (prior) {
        if (isKpps && !sameValue(prior.data, data)) {
          throw new Error("KPPS hanya dapat mengajukan koreksi baru, bukan mengubah pengajuan yang sudah ada.");
        }
        if (!prior.is_deleted && sameValue(prior.data, data)) continue;
      }
      await api.write("dpt_koreksi", key, data);
      existing.set(key, { record_key: key, data: data });
    }
    dptCorrectionsRows = Array.from(existing.values()).map(function (row) { return row.data; });
    return true;
  }
  async function saveQuickCount(tpsId, hasil) {
    var key = String(tpsId || "").trim();
    if (!key) throw new Error("ID TPS wajib diisi.");
    var old = quickCountMap[key] || { hasil: {}, jadwal: {} };
    var next = { tpsId: key, hasil: Object.assign({}, hasil || {}), jadwal: old.jadwal || {} };
    await api.write("quick_count", key, next);
    quickCountMap[key] = { hasil: next.hasil, jadwal: next.jadwal };
    return true;
  }
  async function saveSchedules(settings) {
    for (var key of Object.keys(settings || {})) {
      var old = quickCountMap[key] || { hasil: {}, jadwal: {} };
      var next = { tpsId: key, hasil: old.hasil || {}, jadwal: Object.assign({}, settings[key] || {}) };
      await api.write("quick_count", key, next);
      quickCountMap[key] = { hasil: next.hasil, jadwal: next.jadwal };
    }
    return true;
  }
  function reset() {
    stopRealtime();
    initializationGeneration++;
    ready = false;
    initializing = null;
    initializingKey = "";
    initializedToken = "";
    initializedUserId = "";
    dptbRows = [];
    dptbMap = new Map();
    dptArsipRows = [];
    dptRiwayatRows = [];
    dptJurnalRows = [];
    dptCorrectionsRows = [];
    dptActiveMap = new Map();
    quickCountMap = {};
    pendataanState = { logs: {}, dp4Baru: [] };
    assignmentState = null;
    kppsAssignmentState = null;
    if (typeof daftarTpsData !== "undefined") daftarTpsData = [];
    if (typeof daftarDptData !== "undefined") daftarDptData = [];
    if (typeof dptDataSiap !== "undefined") dptDataSiap = false;
    w.__publikasiConfigCache = null;
  }
  function install() {
    w.loadDaftarTps = function () { return typeof daftarTpsData !== "undefined" ? daftarTpsData : []; };
    if (typeof saveDaftarTps === "function") {
      w.saveDaftarTps = function () {
        return replace("daftar_tps", daftarTpsData).catch(function (err) {
          console.error("Penyimpanan TPS pusat gagal:", err);
          if (typeof toast === "function") toast("Gagal menyimpan daftar TPS ke server: " + err.message);
          return false;
        });
      };
    }
    w.monitoringMuatSemuaHasilSuara = function () {
      var out = {};
      Object.keys(quickCountMap).forEach(function (key) { out[key] = Object.assign({}, quickCountMap[key].hasil || {}); });
      return out;
    };
    w.monitoringMuatPengaturan = function () {
      var out = {};
      Object.keys(quickCountMap).forEach(function (key) { out[key] = Object.assign({}, quickCountMap[key].jadwal || {}); });
      return out;
    };
    w.monitoringSimpanPengaturan = async function (settings) {
      try {
        for (var key of Object.keys(settings || {})) {
          var old = quickCountMap[key] || { hasil: {}, jadwal: {} };
          var next = { tpsId: key, hasil: old.hasil || {}, jadwal: Object.assign({}, settings[key] || {}) };
          await api.write("quick_count", key, next);
          quickCountMap[key] = { hasil: next.hasil, jadwal: next.jadwal };
        }
        return true;
      } catch (err) {
        console.error("Penyimpanan jadwal monitoring pusat gagal:", err);
        if (typeof toast === "function") toast("Gagal menyimpan jadwal ke server: " + err.message);
        return false;
      }
    };
    w.monitoringSimpanHasilSuara = async function (tpsId, hasil) {
      var key = String(tpsId || "").trim();
      if (!key) return false;
      try {
        var old = quickCountMap[key] || { hasil: {}, jadwal: {} };
        var value = hasil && typeof hasil === "object" ? Object.assign({}, hasil) : {};
        var next = { tpsId: key, hasil: value, jadwal: old.jadwal || {} };
        await api.write("quick_count", key, next);
        quickCountMap[key] = { hasil: value, jadwal: next.jadwal };
        return true;
      } catch (err) {
        console.error("Penyimpanan Quick Count pusat gagal:", err);
        if (typeof toast === "function") toast("Gagal menyimpan hasil suara ke server: " + err.message);
        return false;
      }
    };
    w.dptbAmbil = function () { return dptbRows.slice(); };
    w.saveDptData = async function () {
      try { return await replace("dpt_aktif", daftarDptData); }
      catch (err) { console.error("Penyimpanan DPT pusat gagal:", err); if (typeof toast === "function") toast("Gagal menyimpan DPT ke server: " + err.message); return false; }
    };
    w.dptSimpanSemuaAktif = function (_db, records) { return replace("dpt_aktif", records); };
    w.dptAmbilSemuaAktif = function () { return Promise.resolve(daftarDptData.slice()); };
    w.dptAmbilSemuaArsip = function () { return Promise.resolve(dptArsipRows.slice()); };
    w.dptAmbilJurnal = function () { return Promise.resolve(dptJurnalRows.length ? unpackJournal(dptJurnalRows) : null); };
    w.dptSimpanJurnalAwal = async function (_db, jurnal) {
      var rows = packJournal(Object.assign({ id: "dpt-import-pending" }, jurnal));
      await replace("dpt_jurnal", rows);
      dptJurnalRows = rows;
      return true;
    };
    w.dptHapusJurnal = async function () {
      await replace("dpt_jurnal", []);
      dptJurnalRows = [];
      return true;
    };
    w.dptTerapkanRencana = async function (_db, jurnal) {
      if (!Array.isArray(jurnal.aktifSimpan)) throw new Error("Data DPT aktif dalam jurnal tidak tersedia.");
      var archive = dptArsipRows.filter(function (r) {
        return !(jurnal.arsipHapus || []).some(function (id) { return String(id) === String(r.id); });
      });
      (jurnal.arsipSimpan || []).forEach(function (r) {
        var i = archive.findIndex(function (x) { return String(x.id) === String(r.id); });
        if (i < 0) archive.push(r); else archive[i] = r;
      });
      var history = dptRiwayatRows.concat(jurnal.riwayatSimpan || []);
      await replace("dpt_aktif", jurnal.aktifSimpan);
      await replace("dpt_arsip", archive);
      await replace("dpt_riwayat", history);
      dptArsipRows = archive;
      dptRiwayatRows = history;
      daftarDptData = jurnal.aktifSimpan.slice();
      dptDataSiap = true;
      jurnal.status = "COMMITTED";
      jurnal.committedAt = new Date().toISOString();
      await w.dptSimpanJurnalAwal(null, jurnal);
      return true;
    };
    w.dptbSimpan = async function (rows) {
      try {
        await replace("dptb", rows);
        dptbRows = rows.slice();
        return true;
      } catch (err) {
        console.error("Penyimpanan DPTb pusat gagal:", err);
        if (typeof toast === "function") toast("Gagal menyimpan DPTb ke server: " + err.message);
        return false;
      }
    };
    w.PilkadesCentralOperationalStore = Object.freeze({
      initialize: initialize,
      reset: reset,
      replace: replace,
      isReady: function () { return ready; },
      saveQuickCount: saveQuickCount,
      saveSchedules: saveSchedules,
      getCorrections: getCorrections,
      saveCorrections: saveCorrections,
      getDptb: function () { return dptbRows.slice(); },
      saveDptb: async function (rows) { await replace("dptb", rows); dptbRows = rows.slice(); return true; },
      getPendataanState: function () { return { logs: pendataanState.logs, dp4Baru: pendataanState.dp4Baru.slice(), rows: (pendataanState.rows || []).slice() }; },
      savePendataanState: async function (state) {
        return savePendataanChunks(state);
      },
      getAssignmentState: function () { return assignmentState; },
      getKppsAssignment: function () { return kppsAssignmentState; },
      saveAssignmentState: async function (state) {
        if (!state || typeof state !== "object") throw new Error("Data penugasan tidak valid.");
        await api.write("penugasan_petugas", "current", state);
        assignmentState = state;
        return true;
      }
    });
  }
  install();
})(window);
