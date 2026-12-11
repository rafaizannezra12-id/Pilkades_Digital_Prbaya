# Aplikasi Android KPPS Pilkades Pringgabaya

Proyek Android terpisah untuk menyediakan pintasan aplikasi KPPS yang dapat dipasang pada perangkat petugas.

## Cara kerja

- Aplikasi membuka portal resmi Pilkades Digital melalui Android WebView.
- Petugas tetap login menggunakan akun KPPS yang sudah dikelola panitia.
- Halaman portal meneruskan sesi ke aplikasi utama yang sudah ada.
- Penugasan TPS, daftar pemilih, dan pencatatan kehadiran tetap menggunakan layanan pusat Supabase.
- Koneksi internet diperlukan untuk penggunaan dan penyimpanan data pusat.
- Izin kamera hanya diminta saat fitur kamera digunakan.

## Build APK debug

Build dilakukan otomatis oleh GitHub Actions melalui workflow `.github/workflows/build-kpps-android.yml`. Workflow menyiapkan Android command-line tools resmi secara langsung pada runner GitHub dan menerima lisensi SDK secara non-interaktif.

APK debug ditandatangani dengan debug key otomatis dari Android Gradle Plugin dan hanya ditujukan untuk pengujian internal. Sebelum distribusi publik, alur rilis APK bertanda tangan produksi perlu disiapkan dengan kunci rilis yang disimpan sebagai GitHub Actions secrets.
