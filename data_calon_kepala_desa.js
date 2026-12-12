/* =========================================================
   MODUL DATA CALON KEPALA DESA
   Database terpisah: IndexedDB
   Maksimal 5 calon
   ========================================================= */

let calonObjectUrls = [];

// Cache sementara di memori tab; Supabase tetap menjadi sumber data utama.
const CALON_CACHE_TTL_MS = 45 * 1000;
let calonDataCache = null;
let calonDataCacheAt = 0;
let calonDataRequest = null;
const calonMediaCache = new Map();

function calonInvalidasiCache() {
  calonDataCache = null;
  calonDataCacheAt = 0;
  calonMediaCache.clear();
}

function calonMediaCacheKey(key) {
  const parts = String(key || "").split(":");
  return parts[0] + ":" + (parts[1] === "foto" ? "foto" : "visiMisi");
}

function calonEscape(v) {
  return String(v ?? '').replace(/[&<>"']/g, c => ({
    '&':'&amp;', '<':'&lt;', '>':'&gt;',
    '"':'&quot;', "'":'&#39;'
  })[c]);
}

function calonIdBaru() {
  return window.crypto?.randomUUID
    ? crypto.randomUUID()
    : 'calon-' + Date.now() + '-' + Math.random().toString(16).slice(2);
}

async function calonAmbilSemua() {
  const now = Date.now();
  if (calonDataCache && now - calonDataCacheAt < CALON_CACHE_TTL_MS) {
    return calonDataCache;
  }
  if (calonDataRequest) return calonDataRequest;

  calonDataRequest = (async () => {
    const api = window.PilkadesSupabaseData;
    if (!api) throw new Error("API Supabase belum dimuat.");
    const rows = await api.listAll("data_calon", { pageSize: 100 });
    const daftar = rows
      .filter(x => x && !x.is_deleted && x.data)
      .map(x => x.data)
      .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
    calonDataCache = daftar;
    calonDataCacheAt = Date.now();
    return daftar;
  })();

  try {
    return await calonDataRequest;
  } finally {
    calonDataRequest = null;
  }
}

async function calonAmbilMedia(key) {
  const parts = String(key || "").split(":");
  const id = parts[0], kind = parts[1] === "foto" ? "foto" : "visiMisi";
  const cacheKey = calonMediaCacheKey(key);
  if (calonMediaCache.has(cacheKey)) return calonMediaCache.get(cacheKey);

  const api = window.PilkadesSupabaseData;
  const media = window.PilkadesSupabaseMedia;
  const row = await api.get("data_calon", id);
  const meta = row && !row.is_deleted && row.data && row.data.media && row.data.media[kind];
  if (!meta || !meta.path) {
    calonMediaCache.set(cacheKey, null);
    return null;
  }

  const cached = calonMediaCache.get(cacheKey);
  if (cached && cached.path === meta.path) return cached;

  const blob = await media.download(meta.path);
  const result = { blob, name: meta.name || kind, type: meta.type || blob.type, path: meta.path };
  calonMediaCache.set(cacheKey, result);
  return result;
}

async function calonSimpanRecord(record, foto, dokumen) {
  const api=window.PilkadesSupabaseData, mediaApi=window.PilkadesSupabaseMedia;
  const old=await api.get("data_calon",record.id);
  const prior=old&&old.data||{};
  const metadata=Object.assign({},prior.media||{});
  const uploaded=[];
  async function saveMedia(kind,file){
    if(!file)return;
    const ext=(file.name.split(".").pop()||"bin").toLowerCase().replace(/[^a-z0-9]/g,"");
    const stamp=Date.now()+"-"+Math.random().toString(36).slice(2,8);
    const path="calon/"+record.id+"/"+kind+"-"+stamp+"."+ext;
    await mediaApi.upload(path,file);
    uploaded.push(path);
    metadata[kind]={path:path,name:file.name,type:file.type};
  }
  try{
    await saveMedia("foto",foto);
    await saveMedia("visiMisi",dokumen);
    record.media=metadata;
    await api.write("data_calon",record.id,record);
    calonInvalidasiCache();
    for(const kind of ["foto","visiMisi"]){
      const oldMeta=prior.media&&prior.media[kind],nextMeta=metadata[kind];
      if(oldMeta&&oldMeta.path&&(!nextMeta||oldMeta.path!==nextMeta.path)){
        await mediaApi.remove(oldMeta.path).catch(err=>console.warn("Media lama belum terhapus:",err));
      }
    }
    return true;
  }catch(err){
    for(const path of uploaded)await mediaApi.remove(path).catch(()=>{});
    throw err;
  }
}

async function calonHapusRecord(id) {
  const api=window.PilkadesSupabaseData, mediaApi=window.PilkadesSupabaseMedia;
  const row=await api.get("data_calon",id);
  if(!row)return false;
  await api.remove("data_calon",id);
  calonInvalidasiCache();
  const media=row.data&&row.data.media||{};
  for(const kind of ["foto","visiMisi"]){
    if(media[kind]&&media[kind].path)await mediaApi.remove(media[kind].path);
  }
  return true;
}

function tampilkanHalamanCalon() {
  setTimeout(calonRenderList, 0);

  return `
    <div id="calonRoot">
      <div class="panel">
        <div class="pb" style="padding:24px;text-align:center;color:#718198">
          Memuat data calon kepala desa...
        </div>
      </div>
    </div>`;
}

async function calonRenderList() {
  const root = document.getElementById('calonRoot');
  if (!root) return;

  calonObjectUrls.forEach(url => URL.revokeObjectURL(url));
  calonObjectUrls = [];

  try {
    const daftar = await calonAmbilSemua();

    if (!document.getElementById('calonRoot')) return;

    const rows = [];

    for (let i=0; i<daftar.length; i++) {
      const c = daftar[i];
      const tanggalLahirObj = c.tanggalLahir ? new Date(c.tanggalLahir + 'T00:00:00') : null;
      const tglLahirTampil = tanggalLahirObj && !Number.isNaN(tanggalLahirObj.getTime())
        ? tanggalLahirObj.toLocaleDateString('id-ID',{day:'2-digit',month:'long',year:'numeric'})
        : '-';
      const tanggalAcuan = c.tanggalPendaftaran ? new Date(c.tanggalPendaftaran + 'T00:00:00') : new Date(c.createdAt || Date.now());
      let umur = '-';
      if (tanggalLahirObj && !Number.isNaN(tanggalLahirObj.getTime())) {
        let tahun = tanggalAcuan.getFullYear() - tanggalLahirObj.getFullYear();
        if (tanggalAcuan.getMonth() < tanggalLahirObj.getMonth() ||
            (tanggalAcuan.getMonth() === tanggalLahirObj.getMonth() && tanggalAcuan.getDate() < tanggalLahirObj.getDate())) tahun--;
        umur = Math.max(0,tahun) + ' tahun';
      }
      const media = await calonAmbilMedia(c.id + ':foto');

      let fotoHtml = '<div class="calon-foto kosong">FOTO</div>';

      if (media?.blob) {
        const url = URL.createObjectURL(media.blob);
        calonObjectUrls.push(url);
        fotoHtml = `<img class="calon-foto" src="${url}" alt="Foto calon">`;
      }

      rows.push(`
        <tr>
          <td><b>${String(i+1).padStart(2,'0')}</b></td>
          <td>${fotoHtml}</td>
          <td><b>${calonEscape(c.nama)}</b></td>
          <td>${calonEscape(c.tempatLahir)}</td>
          <td>${tglLahirTampil}</td>
          <td>${umur}</td>
          <td>${calonEscape(c.pendidikan)}</td>
          <td>
            <div class="actions">
              <button class="btn soft" onclick="calonReview('${c.id}')">Review</button>
              <button class="btn soft" onclick="calonEdit('${c.id}')">Edit</button>
              <button class="btn" onclick="calonHapus('${c.id}')">Hapus</button>
            </div>
          </td>
        </tr>`);
    }

    root.innerHTML = `
      <style>
        .calon-foto {
          width:58px;height:70px;object-fit:cover;
          border-radius:8px;border:1px solid #e2eaf3;
          display:block;background:#f1f5fa
        }
        .calon-foto.kosong {
          display:flex;align-items:center;justify-content:center;
          color:#8292a8;font-size:10px;font-weight:700
        }
        .calon-form-grid {
          display:grid;grid-template-columns:repeat(2,minmax(0,1fr));
          gap:13px
        }
        .calon-field {
          display:block;color:#718198;font-size:11px;font-weight:600
        }
        .calon-field input,.calon-field select,.calon-field textarea {
          display:block;width:100%;box-sizing:border-box;margin-top:6px;
          border:1px solid #dce5f0;border-radius:8px;
          padding:10px;background:white;color:#24364d;font:inherit
        }
        .calon-field textarea {min-height:85px;resize:vertical}
        .calon-span {grid-column:1/-1}
        .calon-overlay {
          position:fixed;inset:0;background:#10233dcc;z-index:9999;
          display:flex;align-items:center;justify-content:center;
          padding:18px;overflow:auto
        }
        .calon-dialog {
          width:min(850px,100%);max-height:92vh;overflow:auto;
          background:white;border-radius:14px;padding:22px;
          box-shadow:0 20px 70px #0004
        }
        .calon-dialog h2 {margin:0 0 18px;color:#17365f;font-size:19px}
        .calon-preview {
          max-width:100%;max-height:65vh;overflow:auto;
          background:#f5f7fa;padding:14px;border-radius:8px;
          white-space:pre-wrap;line-height:1.6
        }
        @media(max-width:650px) {
          .calon-form-grid {grid-template-columns:1fr}
          .calon-span {grid-column:auto}
        }
      </style>

      <div class="panel" style="margin-bottom:14px">
        <div class="pb">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap">
            <div>
              <b style="color:#17365f">Daftar Calon Kepala Desa</b>
              <div style="font-size:11px;color:#718198;margin-top:5px">
                Maksimal 5 calon · Nomor urut dibuat otomatis
              </div>
            </div>
            <button class="btn primary" onclick="calonFormBaru()" ${daftar.length>=5?'disabled':''}>
              + Tambah Calon
            </button>
          </div>
          <div style="margin-top:12px;color:#718198;font-size:11px">
            Jumlah calon terdaftar: <b>${daftar.length} / 5</b>
          </div>
        </div>
      </div>

      <div class="panel">
        <div class="ph"><div>
          <div class="pt">Data Calon</div>
          <div class="ps">Identitas dan informasi calon kepala desa</div>
        </div></div>
        <div class="pb">
          <div class="tablewrap">
            <table>
              <thead><tr>
                <th>No.</th><th>Foto</th><th>Nama Lengkap</th>
                <th>Tempat Lahir</th><th>Tanggal Lahir</th><th>Umur</th><th>Pendidikan</th><th>Aksi</th>
              </tr></thead>
              <tbody>
                ${rows.length ? rows.join('') : `
                  <tr><td colspan="8" style="text-align:center;padding:25px;color:#8292a8">
                    Belum ada data calon kepala desa.
                  </td></tr>`}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div id="calonDialogHost"></div>`;
  } catch (err) {
    root.innerHTML = `<div class="notice">Gagal membaca data calon: ${calonEscape(err.message)}</div>`;
  }
}

async function calonFormBaru(id=null) {
  const host = document.getElementById('calonDialogHost');
  if (!host) return;

  const daftar = await calonAmbilSemua();

  if (!id && daftar.length >= 5) {
    toast('Jumlah calon sudah mencapai batas maksimal 5 orang.');
    return;
  }

  const c = id ? daftar.find(x=>x.id===id) : null;
  const tanggalDefaultObj = c?.createdAt ? new Date(c.createdAt) : new Date();
  const tanggalPendaftaranDefault = c?.tanggalPendaftaran || [
    tanggalDefaultObj.getFullYear(),
    String(tanggalDefaultObj.getMonth()+1).padStart(2,'0'),
    String(tanggalDefaultObj.getDate()).padStart(2,'0')
  ].join('-');
  if (id && !c) return;

  host.innerHTML = `
    <div class="calon-overlay" onclick="if(event.target===this)this.remove()">
      <div class="calon-dialog">
        <h2>${c?'Edit Data Calon':'Tambah Calon Kepala Desa'}</h2>
        <form id="calonForm" onsubmit="return false">
          <div class="calon-form-grid">
            <label class="calon-field calon-span">
              Nama Lengkap *
              <input name="nama" required maxlength="150" value="${calonEscape(c?.nama||'')}">
            </label>

            <label class="calon-field">
              Tempat Lahir *
              <input name="tempatLahir" required value="${calonEscape(c?.tempatLahir||'')}">
            </label>

            <label class="calon-field">
              Tanggal Lahir *
              <input name="tanggalLahir" type="date" required value="${calonEscape(c?.tanggalLahir||'')}">
            </label>

            <label class="calon-field">
              Tanggal Pendaftaran *
              <input name="tanggalPendaftaran" type="date" required value="${calonEscape(tanggalPendaftaranDefault)}">
            </label>

            <label class="calon-field">
              Jenis Kelamin *
              <select name="jenisKelamin" required>
                <option value="">Pilih jenis kelamin</option>
                <option value="Laki-laki" ${c?.jenisKelamin==='Laki-laki'?'selected':''}>Laki-laki</option>
                <option value="Perempuan" ${c?.jenisKelamin==='Perempuan'?'selected':''}>Perempuan</option>
              </select>
            </label>

            <label class="calon-field">
              Pendidikan Terakhir *
              <select name="pendidikan" required>
                <option value="">Pilih pendidikan</option>
                ${['SD','SMP','SMA / Sederajat','D1','D2','D3','D4','S1','S2','S3'].map(x=>
                  `<option ${c?.pendidikan===x?'selected':''}>${x}</option>`
                ).join('')}
              </select>
            </label>

            <label class="calon-field calon-span">
              Alamat Lengkap *
              <textarea name="alamat" required>${calonEscape(c?.alamat||'')}</textarea>
            </label>

            <label class="calon-field">
              Foto Calon
              <input name="foto" type="file" accept="image/jpeg,image/png,image/webp">
              <small>Format JPG, PNG, atau WEBP.</small>
            </label>

            <label class="calon-field">
              Dokumen Visi dan Misi
              <input name="dokumen" type="file" accept=".pdf,.docx,.pptx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.presentationml.presentation">
              <small>Format PDF, DOCX, atau PPTX.</small>
            </label>
          </div>

          <div class="actions" style="margin-top:20px;justify-content:flex-end">
            <button type="button" class="btn" onclick="calonTutupDialog()">Batal</button>
            <button type="button" class="btn primary" onclick="calonSimpan('${c?.id||''}')">Simpan Data</button>
          </div>
        </form>
      </div>
    </div>`;
}

function calonTutupDialog() {
  const host = document.getElementById('calonDialogHost');
  if (host) host.innerHTML = '';
}

async function calonSimpan(id) {
  const form = document.getElementById('calonForm');
  if (!form || !form.reportValidity()) return;

  const f = new FormData(form);
  const nama = String(f.get('nama')||'').trim();

  if (!nama) {
    toast('Nama lengkap wajib diisi.');
    return;
  }

  const foto = form.elements.foto.files[0] || null;
  const dokumen = form.elements.dokumen.files[0] || null;

  if (foto && !['image/jpeg','image/png','image/webp'].includes(foto.type)) {
    toast('Format foto tidak didukung.');
    return;
  }

  if (dokumen) {
    const ext = dokumen.name.split('.').pop().toLowerCase();
    if (!['pdf','docx','pptx'].includes(ext)) {
      toast('Dokumen harus PDF, DOCX, atau PPTX.');
      return;
    }
  }

  const daftar = await calonAmbilSemua();
  const lama = id ? daftar.find(x=>x.id===id) : null;

  if (!id && daftar.length>=5) {
    toast('Maksimal hanya 5 calon.');
    return;
  }

  const record = {
    id:id || calonIdBaru(),
    nama,
    tempatLahir:String(f.get('tempatLahir')||'').trim(),
    tanggalLahir:f.get('tanggalLahir'),
    tanggalPendaftaran:f.get('tanggalPendaftaran'),
    jenisKelamin:f.get('jenisKelamin'),
    alamat:String(f.get('alamat')||'').trim(),
    pendidikan:f.get('pendidikan'),
    createdAt:lama?.createdAt || Date.now(),
    updatedAt:Date.now()
  };

  try {
    await calonSimpanRecord(record,foto,dokumen);
    calonTutupDialog();
    toast('Data calon berhasil disimpan.');
    calonRenderList();
  } catch(err) {
    toast('Gagal menyimpan: ' + err.message);
  }
}

async function calonEdit(id) {
  await calonFormBaru(id);
}

async function calonHapus(id) {
  const daftar = await calonAmbilSemua();
  const c = daftar.find(x=>x.id===id);
  if (!c) return;

  if (!confirm('Hapus data calon ' + c.nama + ' beserta foto dan dokumen Visi/Misi?')) return;

  try {
    await calonHapusRecord(id);
    toast('Data calon berhasil dihapus.');
    calonRenderList();
  } catch(err) {
    toast('Gagal menghapus data: ' + err.message);
  }
}

async function calonDetail(id) {
  const daftar = await calonAmbilSemua();
  const c = daftar.find(x=>x.id===id);
  if (!c) return;

  const host = document.getElementById('calonDialogHost');
  const media = await calonAmbilMedia(id + ':foto');
  let foto = '<div style="color:#8292a8">Foto belum tersedia</div>';

  if (media?.blob) {
    const url = URL.createObjectURL(media.blob);
    calonObjectUrls.push(url);
    foto = `<img src="${url}" style="width:110px;max-height:140px;object-fit:cover;border-radius:9px">`;
  }

  const dok = await calonAmbilMedia(id + ':visiMisi');

  host.innerHTML = `
    <div class="calon-overlay" onclick="if(event.target===this)this.remove()">
      <div class="calon-dialog">
        <h2>Detail Calon Nomor ${String(daftar.indexOf(c)+1).padStart(2,'0')}</h2>
        ${foto}
        <div style="margin-top:15px;line-height:1.9">
          <b>Nama Lengkap:</b> ${calonEscape(c.nama)}<br>
          <b>Tempat Lahir:</b> ${calonEscape(c.tempatLahir)}<br>
          <b>Tanggal Lahir:</b> ${calonEscape(c.tanggalLahir)}<br>
          <b>Jenis Kelamin:</b> ${calonEscape(c.jenisKelamin)}<br>
          <b>Alamat:</b> ${calonEscape(c.alamat)}<br>
          <b>Pendidikan Terakhir:</b> ${calonEscape(c.pendidikan)}<br>
          <b>Visi dan Misi:</b> ${dok?calonEscape(dok.name):'Belum diimpor'}
        </div>
        <div class="actions" style="margin-top:18px">
          ${dok?`<button class="btn primary" onclick="calonReview('${id}')">Review Visi dan Misi</button>`:''}
          <button class="btn" onclick="calonTutupDialog()">Tutup</button>
        </div>
      </div>
    </div>`;
}

async function calonReview(id) {
  const dok = await calonAmbilMedia(id + ':visiMisi');
  if (!dok?.blob) {
    toast('Dokumen Visi dan Misi belum tersedia.');
    return;
  }

  const host = document.getElementById('calonDialogHost');
  host.innerHTML = `
    <div class="calon-overlay" onclick="if(event.target===this)this.remove()">
      <div class="calon-dialog">
        <h2>Review Visi dan Misi</h2>
        <div style="font-size:12px;color:#718198;margin-bottom:12px">
          ${calonEscape(dok.name)}
        </div>
        <div id="calonReviewIsi" class="calon-preview">Membaca dokumen...</div>
        <div class="actions" style="margin-top:16px">
          <button class="btn" onclick="calonTutupDialog()">Tutup</button>
        </div>
      </div>
    </div>`;

  const area = document.getElementById('calonReviewIsi');

  try {
    const ext = dok.name.split('.').pop().toLowerCase();
    let hasil = '';

    if (ext === 'pdf') {
      if (!window.pdfjsLib) throw new Error('Pustaka PDF.js belum dimuat.');

      pdfjsLib.GlobalWorkerOptions.workerSrc =
        'library_dokumen/pdf.worker.min.js';

      const pdf = await pdfjsLib.getDocument({
        data:await dok.blob.arrayBuffer()
      }).promise;

      for (let n=1;n<=pdf.numPages;n++) {
        const page = await pdf.getPage(n);
        const content = await page.getTextContent();
        hasil += `HALAMAN ${n}\n` +
          content.items.map(x=>x.str).join(' ') + '\n\n';
      }
    } else if (ext === 'docx') {
      if (!window.mammoth) throw new Error('Pustaka Mammoth belum dimuat.');

      const result = await mammoth.extractRawText({
        arrayBuffer:await dok.blob.arrayBuffer()
      });
      hasil = result.value;
    } else if (ext === 'pptx') {
      if (!window.JSZip) throw new Error('Pustaka JSZip belum dimuat.');

      const zip = await JSZip.loadAsync(dok.blob);
      const files = Object.keys(zip.files)
        .filter(x=>/^ppt\/slides\/slide\d+\.xml$/.test(x))
        .sort((a,b)=>{
          const na=Number(a.match(/slide(\d+)/)[1]);
          const nb=Number(b.match(/slide(\d+)/)[1]);
          return na-nb;
        });

      for (let i=0;i<files.length;i++) {
        const xml = await zip.files[files[i]].async('text');
        const doc = new DOMParser().parseFromString(xml,'application/xml');
        const texts = [...doc.getElementsByTagName('a:t')]
          .map(x=>x.textContent);
        hasil += `SLIDE ${i+1}\n${texts.join(' ')}\n\n`;
      }
    }

    area.textContent = hasil.trim() || 'Tidak ditemukan teks yang dapat dibaca pada dokumen.';
  } catch(err) {
    area.textContent = 'Dokumen tidak dapat dibaca: ' + err.message;
  }
}
