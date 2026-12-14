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
