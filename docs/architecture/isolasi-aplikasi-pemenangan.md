# Arsitektur Isolasi Aplikasi Pemenangan

Status: rancangan pengembangan — belum diaktifkan di produksi  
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

Database Team hanya menyimpan referensi pemilih minimum yang diperlukan dan hasil kerja Team. NIK disamarkan. Cakupan data mengikuti wilayah/penugasan akun. Referensi DPT diprovisikan secara terkontrol dari induk dan selanjutnya dibaca dari database Team, bukan dari dataset operasional induk.

Pilihan calon 01–05 adalah simulasi internal, bukan pernyataan atau inferensi preferensi politik pemilih. Jangan menyimpan label preferensi politik individual atau membuat profil politik individual.

## Data aplikasi Pemantau Pemenangan

Database Pemantau menyimpan ringkasan agregat, status TPS, dan aktivitas yang diperlukan untuk pemantauan. Aplikasi ini bersifat read-only. Data ringkasan diterima melalui alur satu arah yang terautentikasi dari layanan Team atau proses rekap yang disetujui. Pemantau tidak memperoleh akses tulis ke database Team.

## Infrastruktur sasaran

Gunakan database PostgreSQL dan API serverless terpisah untuk masing-masing aplikasi, dengan opsi paket gratis yang kelayakan dan batas terkininya harus diverifikasi sebelum pembuatan resource. Tidak ada resource cloud yang dibuat oleh dokumen ini.

## Urutan implementasi dan gerbang keselamatan

1. Tambahkan layanan identitas secara aditif dan terisolasi; jangan mengubah perilaku login induk yang sudah berjalan.
2. Tambahkan skema dan API Team di ruang lingkup terpisah.
3. Tambahkan skema dan API Pemantau di ruang lingkup terpisah.
4. Implementasikan sinkronisasi akun dari induk dengan retry/idempotensi dan audit.
5. Implementasikan provisioning referensi DPT serta alur rekap Team ke Pemantau.
6. Uji isolasi, hak akses, pencabutan sesi, dan kegagalan jaringan.
7. Ajukan Pull Request untuk ditinjau. Tidak ada merge, perubahan secret produksi, pembuatan resource cloud, atau deployment tanpa persetujuan eksplisit pemilik.

## Kriteria penerimaan

- Empat aplikasi terlindungi tidak berubah.
- Tidak ada permintaan runtime Team/Pemantau ke dataset operasional induk.
- Akun tetap dikelola dari aplikasi induk.
- Perubahan peran/wilayah/status/username/password/penghapusan dipropagasikan secara aman.
- Sesi yang dicabut ditolak backend; aplikasi aktif mengunci fitur setelah pemeriksaan gagal sesuai kebijakan.
- Team hanya dapat membaca dan mengubah data sesuai cakupannya.
- Pemantau hanya dapat membaca ringkasan yang diprovisikan.
- Kegagalan salah satu backend tidak mengganggu backend lainnya atau aplikasi induk.
