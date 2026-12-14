# Aplikasi Android KPPS Pilkades Pringgabaya

Proyek Android native terpisah untuk petugas KPPS. Aplikasi ini **tidak membuka halaman index.html dan tidak menggunakan WebView**. Saat ikon aplikasi dibuka, Android menjalankan `MainActivity` dan menampilkan layar login KPPS native.

## Cara kerja

- Ikon aplikasi bernama **KPPS ANDROID PRINGGABAYA** agar mudah dibedakan dari pintasan situs/halaman web Pilkades.
- Layar login dan menu aplikasi dibuat native di Android.
- Login menggunakan username dan password akun KPPS yang dikelola panitia.
- Penugasan TPS, daftar pemilih, kehadiran, dan perhitungan suara menggunakan layanan pusat Supabase.
- Koneksi internet diperlukan untuk login, memuat data, dan menyimpan perubahan.
- Izin kamera hanya digunakan saat fitur kamera dipanggil.

## Build APK debug

Build dilakukan otomatis oleh GitHub Actions melalui workflow `.github/workflows/build-kpps-android.yml`. Workflow menyiapkan Android command-line tools resmi pada runner GitHub.

APK debug ditandatangani dengan debug key otomatis dari Android Gradle Plugin dan ditujukan untuk pengujian internal. Sebelum distribusi publik, alur rilis APK bertanda tangan produksi perlu disiapkan dengan kunci rilis yang disimpan sebagai GitHub Actions secrets.
