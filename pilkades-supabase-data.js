(function (global) {
  "use strict";
  if (global.PilkadesSupabaseData) return;

  var API = "https://ynvxmbxkxqsrwtnrdyhp.supabase.co/functions/v1/pilkades-data-sync";
  var KEY = "sb_publishable_08YHRSUcnnksORSL-mluzw_MfAtrxJE";
  var DATASETS = new Set([
    "dps", "hasil_pendataan", "dpt_aktif", "dpt_arsip", "dpt_riwayat",
    "dpt_jurnal", "dptb", "daftar_tps", "penugasan_petugas", "data_calon", "quick_count", "app_config", "dpt_koreksi"
  ]);

  function token() {
    try { return sessionStorage.getItem("pilkades_session_token") || ""; }
    catch (_) { return ""; }
  }

  async function request(payload, sessionTokenOverride) {
    var sessionToken = typeof sessionTokenOverride === "string" ? sessionTokenOverride : token();
    if (!sessionToken) throw new Error("Sesi petugas tidak tersedia. Silakan login kembali.");
    var controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    var timeoutId = controller ? setTimeout(function () { controller.abort(); }, 30000) : null;
    var response;
    try {
      response = await fetch(API, {
        method: "POST",
        cache: "no-store",
        signal: controller ? controller.signal : undefined,
        headers: {
          "Content-Type": "application/json",
          "apikey": KEY,
          "Authorization": "Bearer " + sessionToken
        },
        body: JSON.stringify(payload)
      });
    } catch (fetchError) {
      if (fetchError && fetchError.name === "AbortError") {
        throw new Error("Pemuatan data pusat melewati batas 30 detik. Periksa koneksi lalu coba muat ulang.");
      }
      throw fetchError;
    } finally {
      if (timeoutId !== null) clearTimeout(timeoutId);
    }
    var result;
    try { result = await response.json(); }
    catch (_) { throw new Error("Respons penyimpanan pusat tidak dapat dibaca."); }
    if (!response.ok || result.error) {
      throw new Error(result.error || ("Permintaan Supabase gagal (HTTP " + response.status + ")."));
    }
    return result;
  }

  function checkDataset(dataset) {
    if (!DATASETS.has(String(dataset || ""))) throw new Error("Dataset tidak dikenal.");
  }

  async function listPage(dataset, options) {
    checkDataset(dataset);
    options = options || {};
    var limit = Number(options.limit == null ? 50 : options.limit);
    var offset = Number(options.offset == null ? 0 : options.offset);
    if (!Number.isInteger(limit) || limit < 1 || limit > 500 ||
        !Number.isSafeInteger(offset) || offset < 0) {
      throw new Error("Parameter halaman data tidak valid.");
    }
    return request({ action: "list", dataset: dataset, limit: limit, offset: offset, include_deleted: options.includeDeleted === true }, options.sessionToken);
  }

  async function listAll(dataset, options) {
    options = options || {};
    var pageSize = Number(options.pageSize || 500);
    if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 500) {
      throw new Error("Ukuran halaman tidak valid.");
    }
    var first = await listPage(dataset, { limit: pageSize, offset: 0, sessionToken: options.sessionToken, includeDeleted: options.includeDeleted });
    var records = Array.isArray(first.records) ? first.records.slice() : [];
    var total = Number(first.total) || 0;
    var offsets = [];
    for (var offset = pageSize; offset < total; offset += pageSize) offsets.push(offset);
    for (var i = 0; i < offsets.length; i += 10) {
      var pages = await Promise.all(offsets.slice(i, i + 10).map(function (nextOffset) {
        return listPage(dataset, { limit: pageSize, offset: nextOffset, sessionToken: options.sessionToken, includeDeleted: options.includeDeleted });
      }));
      pages.forEach(function (page) {
        if (Array.isArray(page.records)) records.push.apply(records, page.records);
      });
    }
    return records;
  }

  async function writeBatch(dataset, records, options) {
    checkDataset(dataset);
    if (!Array.isArray(records) || !records.length || records.length > 200) {
      throw new Error("Batch harus berisi 1 sampai 200 record.");
    }
    var normalized = records.map(function (item) {
      var key = String(item && item.record_key != null ? item.record_key : "").trim();
      if (!key || !item.data || typeof item.data !== "object" || Array.isArray(item.data)) {
        throw new Error("Setiap record harus memiliki kunci dan data objek.");
      }
      return {
        record_key: key,
        expected_version: Number.isSafeInteger(Number(item.expected_version)) ? Number(item.expected_version) : 0,
        data: item.data
      };
    });
    return request({ action: "upsert", dataset: dataset, records: normalized }, options && options.sessionToken);
  }

  async function get(dataset, recordKey, options) {
    checkDataset(dataset);
    var key = String(recordKey == null ? "" : recordKey).trim();
    if (!key) throw new Error("ID data wajib diisi.");
    var result = await request({ action: "get", dataset: dataset, record_key: key }, options && options.sessionToken);
    return result.record || null;
  }

  async function write(dataset, recordKey, data, options) {
    checkDataset(dataset);
    var key = String(recordKey == null ? "" : recordKey).trim();
    if (!key || !data || typeof data !== "object" || Array.isArray(data)) {
      throw new Error("ID dan isi data tidak valid.");
    }
    var existing = await get(dataset, key, options);
    var expectedVersion = existing ? Number(existing.version) : 0;
    var result = await request({
      action: "upsert",
      dataset: dataset,
      records: [{ record_key: key, expected_version: expectedVersion, data: data }]
    }, options && options.sessionToken);
    if (result.conflict_count) throw new Error("Data berubah di perangkat lain. Muat ulang data sebelum menyimpan lagi.");
    return result;
  }

  async function remove(dataset, recordKey, options) {
    checkDataset(dataset);
    var key = String(recordKey == null ? "" : recordKey).trim();
    if (!key) throw new Error("ID data wajib diisi.");
    var existing = await get(dataset, key, options);
    if (!existing || existing.is_deleted) return { deleted: false, alreadyMissing: true };
    var result = await request({
      action: "delete",
      dataset: dataset,
      records: [{ record_key: key, expected_version: Number(existing.version) }]
    }, options && options.sessionToken);
    if (result.conflict_count) throw new Error("Data berubah di perangkat lain. Muat ulang sebelum menghapus.");
    return result;
  }

  async function logActivityEvent(eventType) {
    if (!["dashboard_view", "heartbeat"].includes(String(eventType || ""))) throw new Error("Jenis aktivitas tidak diizinkan.");
    return request({ action: "event", event_type: String(eventType) });
  }

  async function listActivity(options) {
    options = options || {};
    var limit = Number(options.limit == null ? 30 : options.limit);
    var offset = Number(options.offset == null ? 0 : options.offset);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100 || !Number.isSafeInteger(offset) || offset < 0) {
      throw new Error("Parameter log aktivitas tidak valid.");
    }
    return request({ action: "activity", limit: limit, offset: offset });
  }

  global.PilkadesSupabaseData = Object.freeze({
    listPage: listPage,
    listAll: listAll,
    writeBatch: writeBatch,
    get: get,
    write: write,
    remove: remove,
    request: request,
    listActivity: listActivity,
    logActivityEvent: logActivityEvent
  });
})(window);
