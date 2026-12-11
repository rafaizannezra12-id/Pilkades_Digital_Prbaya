# Aplikasi Android KPPS Pilkades Pringgabaya

Aplikasi Android khusus petugas KPPS dengan antarmuka native Jetpack Compose.

## Fitur

- Login username dan password melalui layanan autentikasi petugas Supabase.
- Verifikasi penugasan TPS dari server sebelum data ditampilkan.
- Beranda dengan identitas petugas, lokasi TPS, jumlah pemilih, dan progres kehadiran.
- Daftar pemilih DPT aktif dan DPTb, pencarian nama/NIK, serta pencatatan kehadiran.
- Rekap jumlah pemilih, hadir, belum hadir, dan persentase kehadiran.

## Penyimpanan dan keamanan akses

- Aplikasi menggunakan Edge Function `login-username` dan `pilkades-data-sync`.
- Data dibaca dan ditulis ke Supabase pusat; aplikasi tidak membuat salinan database lokal.
- Setiap permintaan data membawa sesi petugas. Server tetap memvalidasi status akun dan TPS penugasan.
- Aplikasi hanya menerima akun KPPS. Akun non-KPPS ditolak.
- Koneksi internet diperlukan untuk login, membaca data, dan menyimpan kehadiran.
- Token sesi hanya disimpan selama aplikasi berjalan dan tidak ditulis ke penyimpanan lokal perangkat.

## Build dan distribusi

Build APK dilakukan otomatis oleh GitHub Actions melalui `.github/workflows/build-kpps-android.yml`.

APK debug ditandatangani dengan debug key otomatis Android Gradle Plugin dan ditujukan untuk pengujian. Sebelum digunakan secara luas, siapkan APK release dengan kunci penandatanganan produksi yang disimpan sebagai GitHub Actions secrets.
