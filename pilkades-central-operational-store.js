(function (w) {
  "use strict";
  if (w.PilkadesCentralOperationalStore) return;
  var api = w.PilkadesSupabaseData;
  var versions = { daftar_tps: new Map(), dptb: new Map(), dpt_aktif: new Map() };
  var ready = false;
  var dptbRows = [];

  function keyOf(row) {
    return String(row && row.id != null ? row.id : "").trim();
  }
  function unpack(rows, dataset) {
    var map = new Map();
    (rows || []).forEach(function (row) {
      if (!row || row.is_deleted) return;
      map.set(String(row.record_key), Number(row.version) || 0);
    });
    versions[dataset] = map;
    return (rows || []).filter(function (row) {
      return row && !row.is_deleted && row.data && typeof row.data === "object";
    }).map(function (row) { return row.data; });
  }
  async function replace(dataset, records) {
    if (!ready) throw new Error("Penyimpanan pusat belum siap.");
    if (!Array.isArray(records)) throw new Error("Format data tidak valid.");
    var oldRows = await api.listAll(dataset, { pageSize: 400 });
    var old = new Map();
    oldRows.forEach(function (row) { if (row && !row.is_deleted) old.set(String(row.record_key), row); });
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
      writes.push({
        record_key: key,
        expected_version: prior ? Number(prior.version) : 0,
        data: record
      });
    });
    for (var i = 0; i < writes.length; i += 200) {
      var result = await api.writeBatch(dataset, writes.slice(i, i + 200));
      if (result.conflict_count) throw new Error("Konflik penyimpanan " + dataset + ". Muat ulang data sebelum mencoba lagi.");
    }
    var removals = [];
    old.forEach(function (prior, key) {
      if (!next.has(key)) removals.push({ record_key: key, expected_version: Number(prior.version) });
    });
    for (var j = 0; j < removals.length; j += 200) {
      var deleted = await api.request({ action: "delete", dataset: dataset, records: removals.slice(j, j + 200) });
      if (deleted.conflict_count) throw new Error("Konflik penghapusan " + dataset + ".");
    }
    var refreshed = await api.listAll(dataset, { pageSize: 400 });
    unpack(refreshed, dataset);
    return true;
  }
  async function initialize() {
    if (!api) throw new Error("Modul Supabase belum dimuat.");
    var results = await Promise.all([
      api.listAll("daftar_tps", { pageSize: 400 }),
      api.listAll("dptb", { pageSize: 400 }),
      api.listAll("dpt_aktif", { pageSize: 400 })
    ]);
    if (typeof daftarTpsData !== "undefined") daftarTpsData = unpack(results[0], "daftar_tps");
    dptbRows = unpack(results[1], "dptb");
    if (typeof daftarDptData !== "undefined") daftarDptData = unpack(results[2], "dpt_aktif");
    if (typeof dptDataSiap !== "undefined") dptDataSiap = true;
    ready = true;
    return true;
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
    w.dptbAmbil = function () { return dptbRows.slice(); };
    w.saveDptData = async function () {
      try { return await replace("dpt_aktif", daftarDptData); }
      catch (err) { console.error("Penyimpanan DPT pusat gagal:", err); if (typeof toast === "function") toast("Gagal menyimpan DPT ke server: " + err.message); return false; }
    };
    w.dptSimpanSemuaAktif = function (_db, records) { return replace("dpt_aktif", records); };
    w.dptAmbilSemuaAktif = function () { return Promise.resolve(daftarDptData.slice()); };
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
      replace: replace,
      isReady: function () { return ready; }
    });
  }
  install();
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", function () {
      initialize().catch(function (err) {
        console.error("Pemuatan data pusat gagal:", err);
        if (typeof toast === "function") toast("Data pusat belum dapat dimuat: " + err.message);
      });
    }, { once: true });
  } else {
    initialize().catch(function (err) { console.error("Pemuatan data pusat gagal:", err); });
  }
})(window);
