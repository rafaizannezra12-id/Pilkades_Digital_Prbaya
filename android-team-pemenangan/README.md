# Aplikasi Android Team Pemenangan

Package: `id.pilkades.pringgabaya.teampemenangan`.

APK menggunakan dua Supabase Edge Functions pada project Pilkades yang sama:
- `login-username` untuk login akun petugas dan token sesi.
- `pemenangan-team-api` untuk membaca DPT, membaca hasil pendataan, dan menyimpan pilihan simulasi.

Semua data operasional Team yang baru disimpan di Supabase Postgres. DPT dibaca langsung dari `pilkades_operational_data`; tidak perlu menyalin snapshot DPT ke D1 untuk APK ini. Worker/D1 Team yang lama tidak menjadi sumber data untuk build APK berbasis konfigurasi default pada workflow.

## Build APK

Workflow `.github/workflows/build-team-pemenangan-android.yml` menggunakan URL Edge Function dan publishable key:
- `IDENTITY_API_URL=https://ynvxmbxkxqsrwtnrdyhp.supabase.co/functions/v1/login-username`
- `TEAM_API_URL=https://ynvxmbxkxqsrwtnrdyhp.supabase.co/functions/v1/pemenangan-team-api`
- `SUPABASE_ANON_KEY` dikirim sebagai header `apikey`; bukan service-role key.

Untuk build manual:

```bash
gradle -p android-team-pemenangan assembleDebug \
  -PIDENTITY_API_URL=https://<project-ref>.supabase.co/functions/v1/login-username \
  -PTEAM_API_URL=https://<project-ref>.supabase.co/functions/v1/pemenangan-team-api \
  -PSUPABASE_ANON_KEY=<publishable-key>
```

Jangan pernah memasukkan service-role key ke APK, browser, atau repositori.

## Pembatasan akses

- Login memverifikasi akun melalui Supabase.
- Setiap permintaan API memeriksa token, status akun, dan assignment aktif di Supabase.
- Akun Team harus memiliki tepat satu assignment `team_pemenangan` dengan satu calon dan satu TPS. Akun legacy `team01` dan `team02` tetap disimpan sebagai arsip, tetapi tidak dapat masuk ke workspace Team baru.
- API mengambil `calon_id` dan `tps_id` dari assignment server, bukan dari payload APK.
- DPT yang dikirim ke APK hanya berisi field minimal dan NIK tersamarkan.
- Data hasil pendataan dipisahkan berdasarkan `calon_id + tps_id`; versi dan audit disimpan di Supabase.
- Koordinator hanya boleh membaca data calon yang ditetapkan; tidak boleh menyimpan perubahan.

## Status implementasi

- APK tetap memakai tampilan dan alur yang sudah ada.
- Source Edge Function `pemenangan-team-api` diarahkan ke RPC tulis baru yang memvalidasi assignment dan DPT dalam transaksi.
- Source `login-username` sudah memiliki alur Admin untuk membuat akun Team dengan username otomatis `teamNN-n`.
- Migration untuk assignment, counter username, record baru, audit, dan RPC masih draft di PR.
- Edge Function `pemenangan-team-api` belum tersedia di project produksi; source perlu dideploy setelah migration disetujui dan pengujian lulus.
- Penugasan akun Koordinator melalui formulir Admin dan pemindahan monitor dari penyimpanan lama masih menjadi pekerjaan terpisah.

Jangan publikasikan APK baru sebelum migration dan Edge Function sudah diterapkan dan lolos uji integrasi.
