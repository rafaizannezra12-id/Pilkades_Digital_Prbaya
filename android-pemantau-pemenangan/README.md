# Aplikasi Android Pemantau Pemenangan

Aplikasi read-only untuk Admin Pusat, Calon Kepala Desa, dan Koordinator Team Pemenangan. Cakupan akses ditentukan oleh penugasan akun di Supabase: Admin Pusat dapat melihat seluruh calon, sedangkan Calon Kepala Desa dan Koordinator hanya dapat melihat calon yang ditugaskan kepadanya. Koordinator bersifat baca-saja untuk seluruh TPS pada calon tersebut.

## Backend Supabase

Aplikasi menggunakan `login-username` untuk login, pemeriksaan sesi, dan logout; serta `pemantau-pemenangan-api` untuk ringkasan, daftar TPS, daftar Team, rekap hasil, riwayat aktivitas, dan daftar pemilih. Sumber data berasal dari penyimpanan operasional Supabase yang sama dengan aplikasi Pilkades. APK tidak mengakses Cloudflare D1 atau Worker Team/Monitor lama.

## Build APK

```bash
gradle -p android-pemantau-pemenangan assembleDebug \
  -PSUPABASE_ANON_KEY=<SUPABASE_PUBLISHABLE_OR_ANON_KEY>
```

URL Supabase untuk login dan Monitor sudah menjadi nilai default pada konfigurasi Gradle. Kunci yang dimasukkan adalah publishable/anon key, bukan service-role key. Jangan pernah memasukkan service-role key ke APK.

Backend harus disiapkan dan dideploy melalui workflow Supabase secara manual setelah migrasi terkait disetujui. Build APK pada pull request hanya memverifikasi kompilasi; tidak mempublikasikan APK.
