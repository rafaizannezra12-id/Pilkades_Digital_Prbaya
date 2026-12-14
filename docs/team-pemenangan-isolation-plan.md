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
