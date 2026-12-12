# Arsitektur Isolasi Aplikasi Pemenangan

Status: fondasi kode dan pengujian otomatis tersedia — belum diaktifkan di produksi  
Tanggal: 2026-12-13

## Tujuan

Memisahkan penyimpanan dan API Android Team Pemenangan serta Android Pemantau Pemenangan dari database operasional aplikasi induk. Aplikasi Android KPPS, Android Calon, Desktop Mode Admin, dan Desktop Mode Panitia tetap berada di luar lingkup perubahan.

## Batas sistem

- Aplikasi induk tetap menjadi satu-satunya tempat pengelolaan akun melalui Kelola Akun Petugas.
- Team Pemenangan memiliki database dan API sendiri.
- Pemantau Pemenangan memiliki database dan API sendiri.
- Kedua backend tidak saling berbagi kredensial database.
- Operasional harian kedua aplikasi tidak membaca atau menulis dataset operasional induk.
- Tidak mengubah tabel operasional, fungsi login, atau fungsi sinkronisasi produksi pada tahap fondasi ini.

## Identitas dan sinkronisasi akun

Layanan identitas menerima perubahan akun yang berasal dari aplikasi induk: pembuatan akun, perubahan username, peran, wilayah/penugasan, status, perubahan password, dan penghapusan akun.

Password maupun hash password tidak disalin ke database aplikasi baru. Verifikasi password tetap dilakukan terhadap sumber identitas pusat melalui mekanisme server-ke-server yang dibatasi. Layanan identitas hanya menerbitkan token singkat dengan kunci khusus, audience dan scope terpisah untuk masing-masing aplikasi.

Perubahan status nonaktif, penghapusan akun, atau perubahan hak akses harus mencabut sesi lama. Setiap aplikasi memeriksa validitas sesi secara berkala saat aktif (target 10–15 detik); jika tidak dapat memvalidasi selama 30 detik, fitur terlindungi dikunci. Backend tetap menolak setiap permintaan dengan sesi yang sudah dicabut. Perangkat yang benar-benar offline tidak dapat menerima pencabutan seketika; kebijakan timeout mengurangi risiko tersebut.

## Data aplikasi Team Pemenangan

Database Team hanya menyimpan referensi pemilih minimum yang diperlukan dan hasil kerja Team. NIK disamarkan sebelum masuk D1. API memvalidasi `wilayah` akun dalam format TPS dan membatasi pembacaan/penyimpanan hanya pada TPS penugasan; data TPS yang dikirim aplikasi tidak menjadi sumber otorisasi. Referensi DPT dan master TPS diprovisikan secara terkontrol dari induk dan selanjutnya dibaca dari database Team, bukan dari dataset operasional induk.

Pilihan calon 01–05 adalah simulasi internal, bukan pernyataan atau inferensi preferensi politik pemilih. Jangan menyimpan label preferensi politik individual atau membuat profil politik individual.

## Data aplikasi Pemantau Pemenangan

Database Pemantau menyimpan ringkasan agregat, status seluruh TPS, dan aktivitas yang diperlukan untuk pemantauan. Aplikasi ini bersifat read-only. Data ringkasan dan aktivitas diterima melalui alur satu arah bertanda tangan HMAC dari layanan Team. Pemantau tidak memperoleh akses tulis ke database Team.

## Infrastruktur sasaran

Implementasi kode menggunakan Cloudflare Workers + D1 dengan tiga database terpisah: satu database identitas pusat, satu database kerja Team, dan satu database agregat Pemantau. D1 Team dan D1 Pemantau tidak saling berbagi database atau kredensial. Worker Team mengirim replikasi satu arah ke Worker Pemantau melalui outbox dan HMAC. Tidak ada resource cloud yang dibuat atau dideploy oleh perubahan kode ini; batas layanan gratis harus diverifikasi saat provisioning. Pada dokumentasi Cloudflare saat ini, Workers Free memberi kuota 100.000 request/hari; D1 Free mencakup sampai 10 database per akun, 500 MB per database, 5 GB total, 5 juta row read/hari, dan 100.000 row write/hari. Jika batas harian D1 tercapai, query ditolak sampai kuota reset; karena itu endpoint daftar memakai indeks TPS, impor menggunakan batch, dan ringkasan dihitung ulang hanya saat snapshot impor lalu diperbarui secara inkremental.

## Urutan implementasi dan gerbang keselamatan

1. Fondasi Worker identitas dan D1 identitas telah ditambahkan secara aditif; login induk tidak diubah.
2. Skema dan API Team terpisah telah ditambahkan, termasuk pembatasan TPS, masking NIK, dan penyimpanan pilihan simulasi.
3. Skema dan API Pemantau terpisah telah ditambahkan dengan operasi baca saja.
4. Outbox sinkronisasi akun dan dispatcher disiapkan; belum aktif sebelum proposal SQL dan Edge Function diterapkan.
5. Publisher snapshot DPT/master TPS dan replikasi Team→Pemantau telah ditambahkan; belum dijalankan di produksi.
6. CI memeriksa tipe Worker, kontrak, isolasi SQLite, dan build kedua APK. Uji perilaku aktif/nonaktif Android ditunda sesuai arahan.
7. Setelah CI lulus, ajukan Pull Request untuk ditinjau. Tidak ada merge, perubahan secret produksi, pembuatan resource cloud, atau deployment tanpa persetujuan eksplisit pemilik.

## Kriteria penerimaan

- Empat aplikasi terlindungi tidak berubah.
- Tidak ada permintaan runtime Team/Pemantau ke dataset operasional induk.
- Akun tetap dikelola dari aplikasi induk.
- Perubahan peran/wilayah/status/username/password/penghapusan dipropagasikan secara aman.
- Sesi yang dicabut ditolak backend; aplikasi aktif mengunci fitur setelah pemeriksaan gagal sesuai kebijakan.
- Team hanya dapat membaca dan mengubah data sesuai cakupannya.
- Pemantau hanya dapat membaca ringkasan yang diprovisikan.
- Kegagalan salah satu backend tidak mengganggu backend lainnya atau aplikasi induk.
