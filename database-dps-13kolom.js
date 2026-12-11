(function(){
  var COLS = [
    { key: "no", label: "No", cls: "g", sort: true },
    { key: "nik", label: "NIK", cls: "g", sort: true },
    { key: "nama", label: "Nama", cls: "g", sort: true },
    { key: "ttl", label: "Tempat / Tgl Lahir", cls: "g", sort: true },
    { key: "alamat", label: "Alamat", cls: "g", sort: true },
    { key: "status", label: "Status", cls: "o", sort: false },
    { key: "jk", label: "JK", cls: "g", sort: false },
    { key: "ket", label: "Ket", cls: "g", sort: false },
    { key: "disabilitas", label: "Disabilitas", cls: "g", sort: false },
    { key: "kategoriData", label: "Kategori Data", cls: "o", sort: false },
    { key: "rtRw", label: "RT/RW", cls: "g", sort: false },
    { key: "tps", label: "TPS", cls: "g", sort: false },
    { key: "klpDusun", label: "Klp Dusun", cls: "o", sort: false }
  ];

  var COL_WIDTHS = {
    no: "70px",
    nik: "160px",
    nama: "195px",
    ttl: "180px",
    alamat: "200px",
    status: "100px",
    jk: "82px",
    ket: "100px",
    disabilitas: "115px",
    kategoriData: "135px",
    rtRw: "100px",
    tps: "100px",
    klpDusun: "130px"
  };

  var persistenceReady = false;
  var dpsRemoteRows = new Map();

  var store = {
    main: [],
    corrections: [],
    duplicates: [],
    fileName: "Belum ada impor"
  };

  window.__dbDpsRows = store.main;
  window.__dbDpsCorrections = store.corrections;
  window.__dbDpsDuplicates = store.duplicates;

  function stableDps(value) {
    if (Array.isArray(value)) return value.map(stableDps);
    if (value && typeof value === "object") {
      var out = {};
      Object.keys(value).sort().forEach(function(key){ out[key] = stableDps(value[key]); });
      return out;
    }
    return value;
  }
  function sameDps(a,b) {
    return JSON.stringify(stableDps(a)) === JSON.stringify(stableDps(b));
  }

  function dpsRowsFromStore(nextStore) {
    var out = [{ record_key: "meta:current", data: { kind: "meta", fileName: nextStore.fileName || "Impor terakhir", savedAt: nextStore.savedAt || new Date().toISOString() } }];
    ["main", "corrections", "duplicates"].forEach(function(kind) {
      var rows = Array.isArray(nextStore[kind]) ? nextStore[kind] : [];
      rows.forEach(function(row, index) {
        out.push({
          record_key: kind + ":" + String(index + 1).padStart(7, "0"),
          data: { kind: kind, index: index + 1, row: row }
        });
      });
    });
    return out;
  }

  async function savePersisted(nextStore) {
    if (!window.PilkadesSupabaseData) throw new Error("API Supabase belum tersedia.");
    if (!persistenceReady) throw new Error("Database DPS pusat belum siap.");
    var next = dpsRowsFromStore(nextStore);
    var nextMap = new Map(next.map(function(row){ return [String(row.record_key), row]; }));
    var writes = [];
    next.forEach(function(item) {
      var prior = dpsRemoteRows.get(String(item.record_key));
      if (!prior || prior.is_deleted || !sameDps(prior.data, item.data)) {
        writes.push({
          record_key: item.record_key,
          expected_version: prior ? Number(prior.version) : 0,
          data: item.data
        });
      }
    });
    for (var i = 0; i < writes.length; i += 200) {
      var result = await window.PilkadesSupabaseData.writeBatch("dps", writes.slice(i, i + 200));
      if (result.conflict_count) throw new Error("Konflik saat menyimpan batch Database DPS.");
      (result.saved || []).forEach(function(row) {
        var key = String(row.record_key);
        var item = nextMap.get(key);
        dpsRemoteRows.set(key, { record_key: key, data: item ? item.data : null, version: Number(row.version) || 1, is_deleted: false });
      });
    }
    // Ambil snapshot terbaru langsung dari Supabase sebelum menentukan data yang harus diganti.
    // Ini mencegah record lama tertinggal akibat cache browser yang tidak lengkap/kedaluwarsa.
    var latestRows = await window.PilkadesSupabaseData.listAll("dps", { pageSize: 500 });
    dpsRemoteRows = new Map((latestRows || []).filter(function(row){ return !!row; }).map(function(row){
      return [String(row.record_key), {
        record_key: String(row.record_key), data: row.data,
        version: Number(row.version) || 0, is_deleted: !!row.is_deleted
      }];
    }));
    var removals = [];
    dpsRemoteRows.forEach(function(prior, key) {
      if (!nextMap.has(key) && !prior.is_deleted) removals.push({ record_key: key, expected_version: Number(prior.version) || 0 });
    });
    for (var j = 0; j < removals.length; j += 200) {
      var batch = removals.slice(j, j + 200);
      var deleted = await window.PilkadesSupabaseData.request({ action: "delete", dataset: "dps", records: batch });
      if (deleted.conflict_count) throw new Error("Konflik saat mengganti data DPS lama. Muat ulang lalu ulangi impor.");
    }
    // Verifikasi dari server: record aktif harus persis sama dengan satu paket impor terbaru.
    var verifiedRows = await window.PilkadesSupabaseData.listAll("dps", { pageSize: 500 });
    var verifiedActive = new Map();
    (verifiedRows || []).forEach(function(row){
      if (row && !row.is_deleted) verifiedActive.set(String(row.record_key), row);
    });
    if (verifiedActive.size !== nextMap.size) {
      throw new Error("Verifikasi penggantian DPS gagal: masih ada record lama atau ada record impor yang belum tersimpan. Data belum dinyatakan selesai.");
    }
    nextMap.forEach(function(item, key){
      var actual = verifiedActive.get(key);
      if (!actual || !sameDps(actual.data, item.data)) {
        throw new Error("Verifikasi penggantian DPS gagal pada record " + key + ".");
      }
    });
    dpsRemoteRows = new Map((verifiedRows || []).filter(function(row){ return !!row; }).map(function(row){
      return [String(row.record_key), { record_key: String(row.record_key), data: row.data, version: Number(row.version) || 0, is_deleted: !!row.is_deleted }];
    }));
    return true;
  }

  async function initializeDpsPersistence() {
    try {
      if (!window.PilkadesSupabaseData ||
          !sessionStorage.getItem("pilkades_session_token")) return false;
      var activeUser = window.currentUser || window.activeUser || {};
      if (String(activeUser.mode || "").toLowerCase() === "kpps") return false;
      var savedRows = await window.PilkadesSupabaseData.listAll("dps", { pageSize: 500 });
      dpsRemoteRows = new Map((savedRows || []).filter(function(row){ return !!row; }).map(function(row){ return [String(row.record_key), { record_key: String(row.record_key), data: row.data, version: Number(row.version) || 0, is_deleted: !!row.is_deleted }]; }));
      var legacy = savedRows.find(function(row){ return row && !row.is_deleted && row.record_key === "current" && row.data; });
      if (legacy && Array.isArray(legacy.data.main)) {
        store = {
          main: legacy.data.main,
          corrections: Array.isArray(legacy.data.corrections) ? legacy.data.corrections : [],
          duplicates: Array.isArray(legacy.data.duplicates) ? legacy.data.duplicates : [],
          fileName: legacy.data.fileName || "Impor terakhir"
        };
      } else {
        var sorted = savedRows.filter(function(row){ return row && !row.is_deleted && row.data && row.data.kind; });
        function readKind(kind) {
          return sorted.filter(function(row){ return row.data.kind === kind && row.data.row; })
            .sort(function(a,b){ return Number(a.data.index) - Number(b.data.index); })
            .map(function(row){ return row.data.row; });
        }
        var meta = sorted.find(function(row){ return row.data.kind === "meta"; });
        store = {
          main: readKind("main"),
          corrections: readKind("corrections"),
          duplicates: readKind("duplicates"),
          fileName: meta && meta.data.fileName || "Belum ada impor"
        };
      }
      window.__dbDpsRows = store.main;
      window.__dbDpsCorrections = store.corrections;
      window.__dbDpsDuplicates = store.duplicates;
      persistenceReady = true;
      window.dispatchEvent(new Event("dpsDatabaseReady"));
      syncDbDpsView();
      return true;
    } catch (err) {
      persistenceReady = false;
      state.notice = "Gagal memuat Database DPS dari Supabase: " + (err.message || String(err));
      window.dispatchEvent(new Event("dpsDatabaseReady"));
      return false;
    }
  }
  var state = {
    tab: "main",
    q: "",
    tps: "ALL",
    dusun: "ALL",
    filters: {},
    sortKey: "no",
    sortDir: "asc",
    pageNum: 1,
    pageSize: 50,
    notice: ""
  };

  function compareNaturalAsc(a, b) {
    var sa = String(a == null ? "" : a).trim();
    var sb = String(b == null ? "" : b).trim();
    var na = Number(sa.replace(/[^\d.-]/g, ""));
    var nb = Number(sb.replace(/[^\d.-]/g, ""));
    var hasNumA = /\d/.test(sa) && !isNaN(na);
    var hasNumB = /\d/.test(sb) && !isNaN(nb);
    if (hasNumA && hasNumB && na !== nb) {
      return na - nb;
    }
    return sa.localeCompare(sb, "id", { numeric: true, sensitivity: "base" });
  }
  function esc(v) {
    return String(v == null ? "" : v)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function cleanNik(v) {
    return String(v == null ? "" : v).trim();
  }

  function isValidNik16(nik) {
    return /^\d{16}$/.test(nik);
  }

  function ensureStyle() {
    var id = "dbDps13Style";
    var stEl = document.getElementById(id);
    if (!stEl) {
      stEl = document.createElement("style");
      stEl.id = id;
      document.head.appendChild(stEl);
    }
    stEl.textContent =
      ".dps13-wrap{display:flex;flex-direction:column;gap:10px;width:100%}" +
      ".dps13-bar{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;background:#fff;border:1px solid #e2e8f0;border-radius:10px;padding:10px 12px}" +
      ".dps13-left{display:flex;flex-wrap:wrap;align-items:center;gap:8px}" +
      ".dps13-tabs{display:flex;flex-wrap:wrap;gap:6px}" +
      ".dps13-tab{padding:6px 12px;border-radius:7px;border:1px solid #cbd5e1;background:#f8fafc;color:#334155;font-size:12px;font-weight:600;cursor:pointer}" +
      ".dps13-tab.active{background:#0f172a;color:#fff;border-color:#0f172a}" +
      ".dps13-in,.dps13-sel{padding:6px 10px;border:1px solid #cbd5e1;border-radius:7px;font-size:12px;color:#0f172a;background:#fff}" +
      ".dps13-meta{font-size:12px;color:#475569;font-weight:600}" +
      ".dps13-note{background:#f0fdf4;border:1px solid #bbf7d0;color:#166534;padding:8px 12px;border-radius:8px;font-size:12px}" +
      ".dps13-note.warn{background:#fffbeb;border:1px solid #fde68a;color:#92400e}" +
      ".dps13-split{display:flex;flex-direction:column;width:100%;background:#fff;border:1px solid #cbd5e1;border-radius:8px;overflow:hidden}" +
      ".dps13-head-box{width:100%;overflow:hidden;border-bottom:2px solid #94a3b8;background:#f8fafc}" +
      ".dps13-body-box{width:100%;max-height:56vh;overflow:auto;background:#fff}" +
      "table.dps13-tbl{table-layout:fixed;border-collapse:collapse;font-size:12px;white-space:nowrap}" +
      "table.dps13-tbl thead th{color:#fff;font-weight:700;padding:7px 8px;border:1px solid rgba(255,255,255,0.28);text-align:left;overflow:hidden;text-overflow:ellipsis}" +
      "table.dps13-tbl thead th.g{background:#66a637}" +
      "table.dps13-tbl thead th.o{background:#c65a1e}" +
      "table.dps13-tbl thead th.info{background:#334155}" +
      ".dps13-th{display:flex;align-items:center;justify-content:space-between;gap:4px}" +
      ".dps13-th span{overflow:hidden;text-overflow:ellipsis}" +
      ".dps13-dd{border:1px solid #94a3b8;border-radius:3px;background:#f8fafc;color:#0f172a;font-size:10px;padding:2px 3px;cursor:pointer;max-width:66px;flex-shrink:0}" +
      "table.dps13-tbl tbody td{padding:6px 8px;border:1px solid #e2e8f0;color:#0f172a;overflow:hidden;text-overflow:ellipsis}" +
      "table.dps13-tbl thead th:nth-child(1),table.dps13-tbl tbody td:nth-child(1){position:sticky;left:0;z-index:2}" +
"      table.dps13-tbl thead th:nth-child(2),table.dps13-tbl tbody td:nth-child(2){position:sticky;left:70px;z-index:2}" +
"      table.dps13-tbl thead th:nth-child(3),table.dps13-tbl tbody td:nth-child(3){position:sticky;left:230px;z-index:2;box-shadow:2px 0 4px -2px rgba(15,23,42,0.22)}" +
"      table.dps13-tbl thead th:nth-child(1),table.dps13-tbl thead th:nth-child(2),table.dps13-tbl thead th:nth-child(3){z-index:4}" +
"      table.dps13-tbl tbody td:nth-child(1),table.dps13-tbl tbody td:nth-child(2),table.dps13-tbl tbody td:nth-child(3){background:#fff}" +
"      table.dps13-tbl tbody tr:nth-child(even) td:nth-child(1),table.dps13-tbl tbody tr:nth-child(even) td:nth-child(2),table.dps13-tbl tbody tr:nth-child(even) td:nth-child(3){background:#f8fafc}" +
      "table.dps13-tbl tbody tr:nth-child(even){background:#f8fafc}" +
      ".dps13-pager{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;font-size:12px;color:#475569}";
  }

  function activeRows() {
    if (state.tab === "corrections") return Array.isArray(window.__dbDpsCorrections) ? window.__dbDpsCorrections : [];
    if (state.tab === "duplicates") return Array.isArray(window.__dbDpsDuplicates) ? window.__dbDpsDuplicates : [];
    return Array.isArray(window.__dbDpsRows) ? window.__dbDpsRows : [];
  }

  function getFiltered() {
    var src = activeRows();
    var q = (state.q || "").trim().toLowerCase();
    var list = src.filter(function(r) {
      if (state.tps !== "ALL" && String(r.tps || "") !== state.tps) return false;
      if (state.dusun !== "ALL" && String(r.klpDusun || "") !== state.dusun) return false;
      for (var k in state.filters) {
        if (Object.prototype.hasOwnProperty.call(state.filters, k)) {
          var fv = state.filters[k];
          if (fv && fv !== "__ALL__" && String(r[k] == null ? "" : r[k]) !== fv) return false;
        }
      }
      if (q) {
        var hay = [r.no, r.nik, r.nama, r.ttl, r.alamat, r.status, r.jk, r.ket, r.disabilitas, r.kategoriData, r.rtRw, r.tps, r.klpDusun, r._alasan].join(" ").toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });

    var dir = state.sortDir === "desc" ? -1 : 1;
    var sk = state.sortKey;
    list.sort(function(a, b) {
      var va = a[sk], vb = b[sk];
      if (typeof va === "number" && typeof vb === "number") return (va - vb) * dir;
      return String(va == null ? "" : va).localeCompare(String(vb == null ? "" : vb), "id", { numeric: true }) * dir;
    });
    return list;
  }

  function getTotalTableWidth(includeNote) {
    var total = 0;
    for (var i = 0; i < COLS.length; i++) {
      total += parseInt(COL_WIDTHS[COLS[i].key] || "110", 10);
    }
    if (includeNote) total += 180;
    return total + "px";
  }

  function buildColGroup(includeNote) {
    var html = "<colgroup>";
    for (var i = 0; i < COLS.length; i++) {
      var w = COL_WIDTHS[COLS[i].key] || "110px";
      html += '<col style="width:' + w + '">';
    }
    if (includeNote) {
      html += '<col style="width:180px">';
    }
    return html + "</colgroup>";
  }

  function buildHeadHtml() {
    var src = activeRows();
    var html = "<tr>";
    for (var i = 0; i < COLS.length; i++) {
      var col = COLS[i];
      var cur = state.filters[col.key] || "__ALL__";
      var opts = '<option value="__ALL__">Filter</option>';
      if (col.sort) {
        opts += '<option value="__ASC__"' + (state.sortKey === col.key && state.sortDir === "asc" ? " selected" : "") + '>A-Z / 0-9</option>';
        opts += '<option value="__DESC__"' + (state.sortKey === col.key && state.sortDir === "desc" ? " selected" : "") + '>Z-A / 9-0</option>';
      } else {
        var seen = {};
        var colVals = [];
        for (var j = 0; j < src.length; j++) {
          var val = String(src[j][col.key] == null ? "" : src[j][col.key]);
          if (val && !seen[val]) {
            seen[val] = 1;
            colVals.push(val);
          }
        }
        colVals.sort(compareNaturalAsc);
        for (var vIdx = 0; vIdx < colVals.length; vIdx++) {
          var fVal = colVals[vIdx];
          opts += '<option value="' + esc(fVal) + '"' + (cur === fVal ? " selected" : "") + '>' + esc(fVal) + "</option>";
        }
      }
      html += '<th class="' + col.cls + '"><div class="dps13-th"><span>' + esc(col.label) + '</span><select class="dps13-dd" onchange="dps13Col(\'' + col.key + '\',' + (col.sort ? "true" : "false") + ',this.value)">' + opts + "</select></div></th>";
    }
    if (state.tab !== "main") {
      html += '<th class="info">Catatan / Status</th>';
    }
    return html + "</tr>";
  }

  function bindSplitScrollSync() {
    var headBox = document.getElementById("dps13HeadBox");
    var bodyBox = document.getElementById("dps13BodyBox");
    if (!headBox || !bodyBox) return;
    if (bodyBox.dataset.syncBound !== "1") {
      bodyBox.dataset.syncBound = "1";
      bodyBox.addEventListener("scroll", function() {
        headBox.scrollLeft = bodyBox.scrollLeft;
      }, { passive: true });
    }
    headBox.scrollLeft = bodyBox.scrollLeft;
  }

  function detectDelimiter(line) {
    var semi = (line.match(/;/g) || []).length;
    var comma = (line.match(/,/g) || []).length;
    return semi > comma ? ";" : ",";
  }

  function parseCsvLine(line, delim) {
    var res = [];
    var cur = "";
    var inQuotes = false;
    for (var i = 0; i < line.length; i++) {
      var ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === delim && !inQuotes) {
        res.push(cur.trim());
        cur = "";
      } else {
        cur += ch;
      }
    }
    res.push(cur.trim());
    return res;
  }

  function parseCsvText(text) {
    var lines = String(text || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n").filter(function(l) {
      return l.trim().length > 0;
    });
    if (!lines.length) return [];
    var delim = detectDelimiter(lines[0]);
    var headers = parseCsvLine(lines[0], delim).map(function(h) {
      return h.toLowerCase().replace(/[^a-z0-9]/g, "");
    });

    var rows = [];
    for (var i = 1; i < lines.length; i++) {
      var cells = parseCsvLine(lines[i], delim);
      var obj = {};
      for (var c = 0; c < headers.length; c++) {
        obj[headers[c]] = cells[c] != null ? cells[c] : "";
      }
      rows.push(obj);
    }
    return rows;
  }

  function pickField(raw, keys, fallbackIdx, arrFallback) {
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      if (raw[k] != null && String(raw[k]).trim() !== "") {
        return String(raw[k]).trim();
      }
    }
    if (Array.isArray(arrFallback) && fallbackIdx >= 0 && arrFallback[fallbackIdx] != null) {
      return String(arrFallback[fallbackIdx]).trim();
    }
    return "";
  }

  function normalizeRecord(raw, idx) {
    var rawArr = Array.isArray(raw.__arr) ? raw.__arr : null;
    return {
      no: idx + 1,
      nik: cleanNik(pickField(raw, ["nik", "nomornik", "noktp"], 1, rawArr)),
      nama: pickField(raw, ["nama", "namalengkap", "namapemilih"], 2, rawArr),
      ttl: pickField(raw, ["ttl", "tempatlahir", "tanggallahir", "tempattgllahir"], 3, rawArr),
      alamat: pickField(raw, ["alamat", "domisili"], 4, rawArr),
      status: pickField(raw, ["status", "statuskawin", "kawin"], 5, rawArr),
      jk: pickField(raw, ["jk", "jeniskelamin", "kelamin", "lp"], 6, rawArr),
      ket: pickField(raw, ["ket", "keterangan"], 7, rawArr),
      disabilitas: pickField(raw, ["disabilitas", "penyandangdisabilitas"], 8, rawArr),
      kategoriData: pickField(raw, ["kategoridata", "kategori", "jenisdata"], 9, rawArr) || "DPS Awal",
      rtRw: pickField(raw, ["rtrw", "rt", "rw"], 10, rawArr),
      tps: pickField(raw, ["tps", "notps"], 11, rawArr),
      klpDusun: pickField(raw, ["klpdusun", "dusun", "kelompokdusun"], 12, rawArr)
    };
  }

  async function applyImportedObjects(rawObjects, fileName) {
    var normalized = [];
    for (var i = 0; i < rawObjects.length; i++) {
      normalized.push(normalizeRecord(rawObjects[i], i));
    }

    var nikCounts = {};
    for (var j = 0; j < normalized.length; j++) {
      var n = normalized[j].nik;
      if (n) nikCounts[n] = (nikCounts[n] || 0) + 1;
    }

    var mainOut = [];
    var corrOut = [];
    var dupOut = [];

    for (var k = 0; k < normalized.length; k++) {
      var rec = normalized[k];
      var nikText = String(rec.nik == null ? "" : rec.nik);
      var nikDigits = /^\d+$/.test(nikText);
      var nikLength = nikText.length;
      var nikOk = nikDigits && nikLength === 16;
      var isDup = nikOk && nikCounts[nikText] > 1;

      if (!nikText) {
        rec.no = corrOut.length + 1;
        rec._alasan = "NIK kosong";
        corrOut.push(rec);
      } else if (!nikDigits) {
        rec.no = corrOut.length + 1;
        rec._alasan = "Format NIK tidak sesuai";
        corrOut.push(rec);
      } else if (nikLength < 16) {
        rec.no = corrOut.length + 1;
        rec._alasan = "NIK kurang dari 16 digit";
        corrOut.push(rec);
      } else if (nikLength > 16) {
        rec.no = corrOut.length + 1;
        rec._alasan = "NIK lebih dari 16 digit";
        corrOut.push(rec);
      } else if (isDup) {
        rec.no = dupOut.length + 1;
        rec._alasan = "NIK ganda (" + nikCounts[nikText] + " baris)";
        dupOut.push(rec);
      } else {
        rec.no = mainOut.length + 1;
        mainOut.push(rec);
      }
    }

    // Urutkan Data Ganda berdasarkan NIK agar NIK yang sama berkelompok.
    dupOut.sort(function(a, b) {
      var nikA = String(a.nik || "");
      var nikB = String(b.nik || "");

      if (nikA < nikB) return -1;
      if (nikA > nikB) return 1;
      return 0;
    });

    for (var d = 0; d < dupOut.length; d++) {
      dupOut[d].no = d + 1;
    }
    var nextStore = {
      main: mainOut,
      corrections: corrOut,
      duplicates: dupOut,
      fileName: fileName,
      savedAt: new Date().toISOString()
    };

    try {
      if (!persistenceReady) {
        throw new Error("Penyimpanan Database DPS belum siap.");
      }

      await savePersisted(nextStore);

      // Data aktif diganti hanya setelah transaksi berhasil.
      store = nextStore;
      window.__dbDpsRows = mainOut;
      window.__dbDpsCorrections = corrOut;
      window.__dbDpsDuplicates = dupOut;

      state.tab = "main";
      state.q = "";
      state.tps = "ALL";
      state.dusun = "ALL";
      state.filters = {};
      state.sortKey = "no";
      state.sortDir = "asc";
      state.pageNum = 1;
      state.notice = 'Impor "' + fileName + '" berhasil disimpan: ' +
        mainOut.length + " Utama, " + corrOut.length +
        " Koreksi, " + dupOut.length + " Data Ganda.";

    } catch (err) {
      state.notice = "IMPOR GAGAL DISIMPAN. Data impor sebelumnya tetap dipertahankan. " +
        (err.message || String(err));
    }

    window.renderDbDps13();
  }
  function handleFileSelected(file) {
    if (!file) return;
    var name = file.name || "import";
    var lower = name.toLowerCase();

    if (lower.endsWith(".xlsx") || lower.endsWith(".xls")) {
      if (window.XLSX && typeof window.XLSX.read === "function") {
        var readerXlsx = new FileReader();
        readerXlsx.onload = function(evt) {
          var wb = window.XLSX.read(evt.target.result, { type: "array" });
          var firstSheet = wb.SheetNames[0];
          var ws = wb.Sheets[firstSheet];
          var arrRows = window.XLSX.utils.sheet_to_json(ws, { header: 1, defval: "" });
          if (!arrRows.length) {
            applyImportedObjects([], name);
            return;
          }
          var hdrs = arrRows[0].map(function(h) { return String(h || "").toLowerCase().replace(/[^a-z0-9]/g, ""); });
          var objs = [];
          for (var r = 1; r < arrRows.length; r++) {
            var rowArr = arrRows[r];
            var hasVal = rowArr.some(function(v) { return String(v == null ? "" : v).trim() !== ""; });
            if (!hasVal) continue;
            var obj = { __arr: rowArr };
            for (var c = 0; c < hdrs.length; c++) {
              if (hdrs[c]) obj[hdrs[c]] = rowArr[c] != null ? rowArr[c] : "";
            }
            objs.push(obj);
          }
          applyImportedObjects(objs, name);
        };
        readerXlsx.readAsArrayBuffer(file);
        return;
      }
      state.tab = "corrections";
      state.notice = "File Excel (.xlsx/.xls) memerlukan pustaka XLSX atau disimpan sebagai .csv agar bisa dibaca langsung.";
      window.renderDbDps13();
      return;
    }

    var readerCsv = new FileReader();
    readerCsv.onload = function(evt) {
      var parsed = parseCsvText(evt.target.result || "");
      applyImportedObjects(parsed, name);
    };
    readerCsv.readAsText(file, "UTF-8");
  }

  window.dps13TriggerImport = function() {
    var input = document.getElementById("dps13FileInput");
    if (!input) {
      input = document.createElement("input");
      input.type = "file";
      input.id = "dps13FileInput";
      input.accept = ".csv,.xlsx,.xls,text/csv";
      input.style.display = "none";
      input.addEventListener("change", function(e) {
        var f = e.target && e.target.files && e.target.files[0];
        if (f) handleFileSelected(f);
        e.target.value = "";
      });
      document.body.appendChild(input);
    }
    input.click();
  };

  window.dps13SwitchTab = function(tabName) {
    state.tab = tabName;
    state.filters = {};
    state.pageNum = 1;
    window.renderDbDps13();
  };

  window.dps13Col = function(key, isSort, val) {
    if (isSort) {
      if (val === "__ASC__") { state.sortKey = key; state.sortDir = "asc"; }
      else if (val === "__DESC__") { state.sortKey = key; state.sortDir = "desc"; }
    } else {
      if (val === "__ALL__") delete state.filters[key];
      else state.filters[key] = val;
    }
    state.pageNum = 1;
    window.renderDbDps13();
  };

  window.dps13Search = function(val) { state.q = val; state.pageNum = 1; window.renderDbDps13(); };
  window.dps13Filter = function(kind, val) {
    if (kind === "tps") state.tps = val;
    if (kind === "dusun") state.dusun = val;
    state.pageNum = 1;
    window.renderDbDps13();
  };
  window.dps13Reset = function() {
    state.q = ""; state.tps = "ALL"; state.dusun = "ALL"; state.filters = {};
    state.sortKey = "no"; state.sortDir = "asc"; state.pageNum = 1;
    window.renderDbDps13();
  };
  window.dps13Page = function(p) { state.pageNum = Math.max(1, p); window.renderDbDps13(); };

  window.renderDbDps13 = function() {
    ensureStyle();
    var c = document.getElementById("content");
    if (!c) return;
    if (!persistenceReady) {
      c.innerHTML = '<div style="padding:20px">Memuat penyimpanan Database DPS...</div>';
      return;
    }

    var mainArr = Array.isArray(window.__dbDpsRows) ? window.__dbDpsRows : [];
    var corrArr = Array.isArray(window.__dbDpsCorrections) ? window.__dbDpsCorrections : [];
    var dupArr = Array.isArray(window.__dbDpsDuplicates) ? window.__dbDpsDuplicates : [];

    var includeNote = state.tab !== "main";
    var tblWidth = getTotalTableWidth(includeNote);
    var colGroupHtml = buildColGroup(includeNote);

    var src = activeRows();
    var rows = getFiltered();
    var totalPages = Math.max(1, Math.ceil(rows.length / state.pageSize));
    if (state.pageNum > totalPages) state.pageNum = totalPages;
    var start = (state.pageNum - 1) * state.pageSize;
    var slice = rows.slice(start, start + state.pageSize);

    var tpsSeen = {}, dusunSeen = {}, tpsOpts = [], dusunOpts = [];
    for (var i = 0; i < src.length; i++) {
      if (src[i].tps && !tpsSeen[src[i].tps]) { tpsSeen[src[i].tps] = 1; tpsOpts.push(src[i].tps); }
      if (src[i].klpDusun && !dusunSeen[src[i].klpDusun]) { dusunSeen[src[i].klpDusun] = 1; dusunOpts.push(src[i].klpDusun); }
    }
    tpsOpts.sort(compareNaturalAsc);
    dusunOpts.sort(compareNaturalAsc);

    var bodyHtml = "";
    if (slice.length > 0) {
      for (var rIdx = 0; rIdx < slice.length; rIdx++) {
        var r = slice[rIdx];
        bodyHtml += "<tr>" +
          "<td>" + esc(r.no != null ? r.no : (start + rIdx + 1)) + "</td>" +
          "<td>" + esc(r.nik) + "</td>" +
          "<td><strong>" + esc(r.nama) + "</strong></td>" +
          "<td>" + esc(r.ttl) + "</td>" +
          "<td>" + esc(r.alamat) + "</td>" +
          "<td>" + esc(r.status) + "</td>" +
          "<td>" + esc(r.jk) + "</td>" +
          "<td>" + esc(r.ket) + "</td>" +
          "<td>" + esc(r.disabilitas) + "</td>" +
          "<td>" + esc(r.kategoriData) + "</td>" +
          "<td>" + esc(r.rtRw) + "</td>" +
          "<td>" + esc(r.tps) + "</td>" +
          "<td>" + esc(r.klpDusun) + "</td>" +
          (includeNote ? "<td>" + esc(r._alasan || "") + "</td>" : "") +
        "</tr>";
      }
    } else {
      bodyHtml = '<tr><td colspan="' + (includeNote ? 14 : 13) + '" style="text-align:center;padding:16px;color:#64748b">Belum ada data pada tab ini.</td></tr>';
    }

    var noticeHtml = "";
    if (state.notice) {
      var isWarn = corrArr.length > 0 || dupArr.length > 0;
      noticeHtml = '<div class="dps13-note' + (isWarn ? " warn" : "") + '">' + esc(state.notice) + "</div>";
    }

    c.innerHTML =
      '<div class="dps13-wrap">' +
        '<div class="dps13-bar">' +
          '<div class="dps13-left">' +
            '<button type="button" class="btn primary" onclick="dps13TriggerImport()">Import Excel / CSV</button>' +
            '<div class="dps13-tabs">' +
              '<button type="button" class="dps13-tab' + (state.tab === "main" ? " active" : "") + '" onclick="dps13SwitchTab(\'main\')">Tabel Utama (' + mainArr.length + ')</button>' +
              '<button type="button" class="dps13-tab' + (state.tab === "corrections" ? " active" : "") + '" onclick="dps13SwitchTab(\'corrections\')">Tabel Koreksi (' + corrArr.length + ')</button>' +
              '<button type="button" class="dps13-tab' + (state.tab === "duplicates" ? " active" : "") + '" onclick="dps13SwitchTab(\'duplicates\')">Tabel Data Ganda (' + dupArr.length + ')</button>' +
            '</div>' +
          '</div>' +
          '<div class="dps13-meta">Sumber: ' + esc(store.fileName) + " | Tampil " + rows.length + " dari " + src.length + " baris</div>" +
        "</div>" +
        noticeHtml +
        '<div class="dps13-bar">' +
          '<div class="dps13-left">' +
            '<input type="text" class="dps13-in" placeholder="Cari NIK / Nama / Alamat..." value="' + esc(state.q) + '" oninput="dps13Search(this.value)">' +
            '<select class="dps13-sel" onchange="dps13Filter(\'tps\',this.value)">' +
              '<option value="ALL"' + (state.tps === "ALL" ? " selected" : "") + '>Semua TPS</option>' +
              tpsOpts.map(function(t){ return '<option value="' + esc(t) + '"' + (state.tps === t ? " selected" : "") + '>' + esc(t) + "</option>"; }).join("") +
            "</select>" +
            '<select class="dps13-sel" onchange="dps13Filter(\'dusun\',this.value)">' +
              '<option value="ALL"' + (state.dusun === "ALL" ? " selected" : "") + '>Semua Klp Dusun</option>' +
              dusunOpts.map(function(d){ return '<option value="' + esc(d) + '"' + (state.dusun === d ? " selected" : "") + '>' + esc(d) + "</option>"; }).join("") +
            "</select>" +
            '<button type="button" class="btn" onclick="dps13Reset()">Reset</button>' +
          "</div>" +
          '<div class="dps13-meta">Halaman ' + state.pageNum + " / " + totalPages + "</div>" +
        "</div>" +
        '<div class="dps13-split">' +
          '<div id="dps13HeadBox" class="dps13-head-box"><table class="dps13-tbl" style="width:' + tblWidth + '">' + colGroupHtml + "<thead>" + buildHeadHtml() + "</thead></table></div>" +
          '<div id="dps13BodyBox" class="dps13-body-box"><table class="dps13-tbl" style="width:' + tblWidth + '">' + colGroupHtml + "<tbody>" + bodyHtml + "</tbody></table></div>" +
        "</div>" +
        '<div class="dps13-pager">' +
          "<span>Halaman " + state.pageNum + " / " + totalPages + "</span>" +
          '<div style="display:flex;gap:6px">' +
            '<button type="button" class="btn" ' + (state.pageNum <= 1 ? "disabled" : "") + ' onclick="dps13Page(' + (state.pageNum - 1) + ')">Sebelumnya</button>' +
            '<button type="button" class="btn" ' + (state.pageNum >= totalPages ? "disabled" : "") + ' onclick="dps13Page(' + (state.pageNum + 1) + ')">Berikutnya</button>' +
          "</div>" +
        "</div>" +
      "</div>";

    setTimeout(bindSplitScrollSync, 0);
  };

  function isDbDpsActive() {
    var p = (typeof window.page === "string" ? window.page : "").trim();
    if (p === "Database DPS") return true;
    var el = document.getElementById("content");
    if (el && /Konten halaman prototipe/i.test(el.textContent || "")) {
      var titleEl = document.querySelector("h1, h2, .page-title, [data-page]");
      if (titleEl && /Database DPS/i.test(titleEl.textContent || "")) return true;
      var bodyTxt = (document.body && document.body.innerText) || "";
      if (/Pilkades Digital\s*\/\s*Database DPS/i.test(bodyTxt)) return true;
    }
    return false;
  }

  function syncDbDpsView() {
    if (!isDbDpsActive()) return;
    var el = document.getElementById("content");
    if (!el) return;
    if (!el.querySelector(".dps13-wrap") && typeof window.renderDbDps13 === "function") {
      window.renderDbDps13();
    }
  }

  function attachDbDpsObserver() {
    if (window.__dps13ObsAttached) return;
    var target = document.getElementById("content") || document.body;
    if (!target) return;
    window.__dps13ObsAttached = true;

    var obs = new MutationObserver(function() {
      if (window.__dps13Syncing) return;
      window.__dps13Syncing = true;
      try {
        syncDbDpsView();
      } finally {
        window.__dps13Syncing = false;
      }
    });

    obs.observe(target, { childList: true, subtree: true });
    setTimeout(syncDbDpsView, 120);
    setTimeout(syncDbDpsView, 400);
  }

  window.addEventListener("pilkadesSessionReady", initializeDpsPersistence);

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", attachDbDpsObserver);
  } else {
    attachDbDpsObserver();
  }
  window.addEventListener("hashchange", function() { setTimeout(syncDbDpsView, 80); });
  window.addEventListener("popstate", function() { setTimeout(syncDbDpsView, 80); });
  document.addEventListener("click", function() { setTimeout(syncDbDpsView, 60); }, true);
})();