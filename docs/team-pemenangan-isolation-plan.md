# Isolasi Data Team Pemenangan dan Penugasan Calon

Status: rancangan implementasi pada branch terpisah. Dokumen ini bukan persetujuan deployment.

## Batas perubahan

- Tidak mengubah desain, menu, alur kerja, maupun tampilan aplikasi selain penambahan pilihan calon pada formulir akun Team Pemenangan.
- Tidak mengubah data DPT, DPS, KPPS, Quick Count, maupun menu yang tidak terkait.
- Tidak menghapus, memindahkan, atau mengedit 288 record Team Pemenangan lama.
- Tidak melakukan perubahan langsung pada database produksi atau deployment Edge Function pada tahap ini.

## Sumber otorisasi

Penugasan harus disimpan di server dan mengacu pada ID permanen:
- petugas_id
- calon_id (UUID dari record data_calon)
- tps_id (ID record daftar_tps)
- status dan jejak waktu penugasan

Nilai calon dan TPS dari browser hanya menjadi input permintaan; server wajib memvalidasi penugasan dan tidak boleh mempercayai nilai scope dari klien.

## Data baru Team Pemenangan

Gunakan ruang penyimpanan terpisah dari dataset legacy `team_pemenangan_data`. Kunci record harus menggabungkan calon dan pemilih agar dua calon tidak menimpa pendataan pemilih yang sama. Setiap record baru juga menyimpan petugas pembuat, calon_id, tps_id, dan referensi pemilih DPT.

Penulisan dan pembacaan harus melalui Edge Function yang memeriksa penugasan aktif. Akun Team hanya dapat mengakses data calon dan TPS yang ditetapkan untuk akun tersebut. Koordinator hanya memperoleh akses baca untuk calon yang ditetapkan.

## Arsip legacy

Dataset `team_pemenangan_data` yang saat ini berisi 288 record tetap dipertahankan apa adanya. Dataset tersebut diperlakukan sebagai arsip legacy dan hanya boleh dibaca Admin Panitia. Tidak ada pemetaan otomatis dari username lama `team01` atau `team02` ke calon.

## Username baru

Username baru dibuat server-side dengan pola `teamNN-n`, urutan terpisah per calon, dan nomor tidak digunakan kembali setelah akun dinonaktifkan atau dihapus. Username lama `team01` dan `team02` tidak diubah.

## Urutan implementasi dan pengujian

1. Tambahkan skema penugasan dan pencatatan nomor username yang tidak dapat digunakan ulang.
2. Tambahkan endpoint administrasi yang hanya dapat dipanggil Admin Pusat untuk membuat/memperbarui penugasan.
3. Tambahkan dataset Team baru dan validasi read/write berdasarkan calon + TPS.
4. Batasi ringkasan dan riwayat Koordinator berdasarkan calon.
5. Batasi upload, sign, dan penghapusan media berdasarkan penugasan; jangan mengubah izin media Calon yang sudah berjalan.
6. Tambahkan pilihan calon pada formulir akun Team Pemenangan; pertahankan UI lainnya.
7. Uji isolasi lintas calon, lintas TPS, akun nonaktif, perubahan penugasan, benturan record pemilih, dan akses arsip legacy.

## Gerbang rilis

- Semua uji isolasi harus lulus.
- Pastikan 288 record legacy tetap sama sebelum dan sesudah pengujian.
- Pastikan DPT 11.187 record aktif dan master calon/TPS tidak berubah akibat perubahan ini.
- Migration dan Edge Function hanya boleh diterapkan ke produksi setelah diff, hasil uji, dan PR ditinjau.


## Hasil audit integrasi aplikasi (15 Desember 2026)

Audit pada template TEST yang saat ini menjadi acuan menemukan bahwa:
- Formulir Kelola Akun Petugas masih mengirim `nama`, `username`, `peran`, `mode`, `wilayah`, `kontak`, dan `status`; belum mengirim `calon_id`.
- Edge Function `login-username` belum membaca atau mengembalikan penugasan calon/TPS.
- Modul `pilkades-central-operational-store.js` belum memuat atau menyimpan dataset Team Pemenangan.
- Modul `pilkades-supabase-data.js` tidak mendaftarkan dataset legacy `team_pemenangan_data`; karena itu jalur Team di Edge Function tidak sama dengan jalur data yang dipakai oleh modul penyimpanan pusat.
- Edge Function `pilkades-data-sync` masih mengizinkan Team membaca/menulis dataset legacy dan endpoint ringkasan Koordinator masih membaca seluruh dataset legacy.

Konsekuensi: migrasi skema saja tidak mengaktifkan penyimpanan baru. Integrasi harus menemukan dan menghubungkan alur pendataan Team yang benar di aplikasi, lalu mengalihkan baca/tulis ke endpoint baru. Sampai integrasi tersebut selesai, jangan menerapkan migrasi atau mengubah izin dataset legacy di produksi karena akun Team yang sedang berjalan dapat kehilangan akses tanpa pengganti.

## Gerbang teknis tambahan

Sebelum mengubah template TEST:
1. Telusuri implementasi halaman/form pendataan Team yang sebenarnya (termasuk modul atau bundle eksternal yang dipanggil aplikasi), bukan mengasumsikan semua fungsi berada di template utama.
2. Buat kontrak API untuk assignment, Team records, audit, dan ringkasan Koordinator.
3. Pastikan penyimpanan record mendukung konflik versi dan riwayat; jangan menimpa record lintas calon hanya karena memakai pemilih DPT yang sama.
4. Uji hasil build dan pemeriksaan sintaks seluruh skrip yang disentuh sebelum memperbarui PR.


## Temuan audit sumber aplikasi Team Pemenangan (15 Desember 2026)

Penelusuran pohon repositori menemukan sumber aplikasi yang benar; pendataan Team bukan berada di template utama:
- APK Android: `android-team-pemenangan/app/src/main/java/id/pilkades/pringgabaya/teampemenangan/MainActivity.kt`.
- Klien HTTP: `android-team-pemenangan/app/src/main/java/id/pilkades/pringgabaya/teampemenangan/AppHttp.kt`.
- API operasional: `services/team-pemenangan/src/index.ts`.
- Identitas: `services/pemenangan-identity/src/index.ts`.
- Publisher snapshot DPT dari Supabase: `supabase/functions/pemenangan-team-data-dispatch/index.ts`.

Alur aktual saat ini:
1. APK login ke Identity Worker. Identity Worker memeriksa akun dan password melalui tabel `petugas` serta RPC `verifikasi_password_petugas` di Supabase.
2. Token sesi, cache akun identitas, dan database kerja Team berjalan pada Cloudflare D1/Workers.
3. DPT aktif dan master TPS disalin dari Supabase ke D1 Team melalui Edge Function publisher; APK membaca DPT dan hasil pendataan dari API Worker, bukan langsung dari Supabase.
4. Data pilihan simulasi disimpan dalam tabel D1 `team_choices`; endpoint menentukan TPS dari `wilayah` akun, tetapi belum mempunyai cakupan `calon_id`.
5. Login dan session check hanya mengembalikan identitas dasar dan `wilayah`; tidak ada assignment calon yang terikat pada sesi.

Konsekuensi untuk keputusan penyimpanan pusat:
- Implementasi sekarang **belum Supabase-only** untuk data operasional Team. Ia memakai Supabase sebagai sumber identitas dan sumber snapshot DPT, tetapi D1 sebagai penyimpanan kerja Team.
- Menambahkan tabel Supabase pada migration ini saja tidak akan mengubah perilaku APK. APK tetap mengarah ke Worker Team dan terus membaca/menulis D1.
- Jika keputusan final tetap satu penyimpanan operasional pusat di Supabase, endpoint Team harus dipindahkan/dibangun ulang agar membaca/menulis tabel Supabase yang dibatasi server-side; alur snapshot ke D1 tidak boleh lagi menjadi jalur operasional aktif setelah pengganti lolos uji.
- Jangan mematikan Worker/D1 lama atau mengubah endpoint APK sebelum jalur Supabase pengganti lulus uji integrasi. Jangan mengimpor atau memindahkan data legacy secara otomatis.

Status gerbang: sumber aplikasi sudah ditemukan. Tahap berikutnya adalah menyelaraskan kontrak login/assignment dan API Team dengan Supabase, kemudian menguji APK dan isolasi calon/TPS. Tidak ada deployment atau perubahan data produksi dalam audit ini.


## Implementasi integrasi Team Pemenangan (draft, 15 Desember 2026)

Perubahan berikut sudah dibuat pada branch fitur, tetapi belum diterapkan ke produksi:

- Edge Function baru `pemenangan-team-api` memvalidasi token petugas, status akun, satu penugasan aktif, calon, dan TPS dari database pusat. Payload klien tidak menentukan calon/TPS yang boleh diakses.
- Pembacaan DPT hanya mengembalikan data minimal untuk TPS akun; NIK dimasking sebelum dikirim ke APK.
- Hasil pendataan baru disimpan di `pilkades_team_pemenangan_records`, dipisahkan dengan kunci calon + pemilih. Penulisan menggunakan RPC transaksional dengan pemeriksaan versi, penguncian pasangan calon/pemilih, dan audit lama/baru.
- APK Team Pemenangan diarahkan langsung ke Edge Function Supabase untuk login, session, baca DPT, baca hasil, simpan pilihan, dan logout. APK baru tidak lagi memakai Worker Team/D1 untuk penyimpanan operasional.
- Form Kelola Akun Petugas TEST mendapat pilihan calon dan TPS khusus Team. Username akun baru dibuat server-side dengan pola `teamNN-n`; username tidak dimasukkan manual.
- Pembuatan/perubahan akun Team menggunakan RPC database transaksional yang memvalidasi Admin Pusat, calon, TPS, dan menyimpan assignment. Perubahan assignment menutup assignment lama tanpa memindahkan data historis.
- Workflow deploy diubah agar perubahan `login-username` dan API Team baru hanya dapat dideploy manual setelah opsi penerapan migrasi dipilih. Tidak ada deployment otomatis dari merge untuk perubahan login yang bergantung pada tabel baru.

### Yang belum selesai / tidak boleh dianggap siap produksi

1. Penugasan Koordinator Team Pemenangan dan aplikasi Pemantau masih perlu diintegrasikan ke penyimpanan Supabase; endpoint baru sudah memiliki pembacaan kandidat-scope, tetapi formulir Admin dan aplikasi Pemantau belum dipindahkan.
2. Media/foto dan otorisasi file Team/Saksi belum diintegrasikan.
3. Pengujian isolasi lintas calon/TPS, perubahan assignment, akun nonaktif, dan verifikasi bahwa 288 record legacy tetap identik masih wajib.
4. Build APK berhasil pada workflow CI untuk perubahan Android yang diuji; pemeriksaan backend Edge Function dan migration pada commit terakhir masih menunggu hasil CI.
5. Worker/D1 lama tetap dibiarkan hidup untuk APK lama dan arsip. Jangan menghapus D1 atau 288 record lama sampai versi APK baru terpasang dan jalur baru diverifikasi.

Tidak ada migration yang diterapkan, Edge Function yang dideploy, atau data produksi yang diubah selama pekerjaan ini.


Penomoran akun juga memiliki registry username permanen. Jika akun yang sudah dibuat dipindahkan ke calon lain, server mengalokasikan nomor baru dari urutan calon tujuan; username lama tetap tercatat dan tidak dapat dipakai ulang. Perubahan TPS dalam calon yang sama tidak mengubah username.


Pemeriksaan CI untuk commit `25958f7393944a75121473fad103dad6cdc5e3e2` telah lulus pada job backend: pemeriksaan tipe seluruh Worker/Edge Function, tes unit Identity/Team, tes skema D1 terpisah, dan pemeriksaan sintaks skrip Kelola Akun pada template TEST. Build APK Team dan APK Pemantau pada job gabungan masih berjalan saat catatan ini diperbarui. Pemeriksaan ini tidak menerapkan atau menguji migrasi terhadap database produksi.


Akses arsip legacy juga dibatasi pada jalur lama: Edge Function `pilkades-data-sync` menolak dataset `team_pemenangan_data` untuk akun Team dan menutup ringkasan/riwayat legacy bagi role pemantau; endpoint arsip hanya dapat dipakai Admin Panitia. Worker Team/D1 lama menolak seluruh akun Team dari jalur operasional bersama. Database D1 dan isinya tidak dihapus; perubahan ini hanya menutup akses operasional Team setelah Worker versi baru dideploy.


### Blocker tambahan: aplikasi Pemantau

Audit lanjutan menemukan APK Pemantau masih memakai Identity Worker + Monitor Worker dan snapshot ringkasan D1 global (`monitor_snapshots`), sementara permintaan daftar pemilih diteruskan ke Team Worker/D1. Jalur ini belum membawa `calon_id` dan belum membatasi ringkasan/aktivitas per calon. Akun lama `koord01` dan `koord02` juga belum mempunyai assignment calon yang dapat dipakai sebagai sumber otorisasi.

Karena itu pembatasan arsip legacy belum boleh dianggap selesai untuk seluruh sistem. Sebelum rilis/cutover, aplikasi Pemantau harus diarahkan ke endpoint Supabase yang memeriksa assignment Koordinator dan hanya mengembalikan ringkasan, riwayat, serta pemilih dari calon yang ditetapkan. Jangan deploy guard Team Worker atau mengubah akses Monitor Worker di produksi sampai jalur Pemantau pengganti siap diuji; hindari memutus akses operasional tanpa pengganti.
