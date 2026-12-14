# Backend Android Team Pemenangan

Worker API dan D1 database ini hanya untuk data kerja Team Pemenangan. Tidak membaca atau menulis tabel operasional induk saat aplikasi dipakai sehari-hari.

## Data yang disimpan

- Snapshot DPT aktif minimal: nama, NIK tersamarkan, dusun/alamat, dan TPS.
- Pilihan Calon 01–05 yang secara eksplisit merupakan **simulasi internal**, bukan preferensi politik pemilih.
- Referensi TPS untuk memvalidasi penugasan akun.
- Aktivitas kerja Team Pemenangan.

Record key sumber berupa kunci acak/hash; NIK disamarkan di Edge Function induk sebelum dikirim ke Cloudflare, lalu Worker Team memvalidasi ulang masking. NIK mentah tidak dikirim ke Worker Team atau disimpan di D1. Field selain yang diizinkan dibuang saat impor.

## Konfigurasi

1. Buat D1 database terpisah bernama `pilkades-team-pemenangan`.
2. Salin `wrangler.toml.example` menjadi `wrangler.toml`, isi ID D1, dan URL Worker Identity serta Monitor.
3. Terapkan migrasi dengan `wrangler d1 migrations apply DB --remote`.
4. Set secrets:
   - `TEAM_IMPORT_SECRET` — harus sama dengan Supabase Edge Function publisher DPT.
   - `MONITOR_EVENT_SECRET` — harus sama dengan Worker Monitor.
5. Deploy Worker.
6. Terapkan migrasi snapshot-guard terbaru sebelum deploy kode Worker yang memakai kolom expected_count.
7. Atur URL Worker di Gradle property `IDENTITY_API_URL` dan `TEAM_API_URL` ketika membangun APK.

## Impor DPT

Supabase Edge Function `pemenangan-team-data-dispatch` mengirim snapshot DPT aktif ke endpoint internal HMAC. Edge Function meminta jumlah tepat DPT dari PostgREST (`Prefer: count=exact`) sebelum mulai mengirim. Jumlah DPT dan TPS yang diharapkan disimpan pada metadata batch. Impor menggunakan halaman 250 record dan D1 batch berukuran 50 statement. TPS dan pemilih baru ditampung di tabel staging; snapshot lama tetap dapat dibaca selama impor berlangsung. Sebelum finalisasi, Worker membandingkan jumlah yang diterima, jumlah kunci unik di staging, jumlah DPT yang diharapkan, dan jumlah TPS yang diharapkan. Jika ada selisih, snapshot baru ditolak, staging dibersihkan, dan snapshot lama tetap utuh. Hanya snapshot yang lulus pemeriksaan yang mengganti DPT dan master TPS dalam satu batch transaksional.

Untuk menjalankan publisher, set secret Supabase:
- `TEAM_WORKER_URL`
- `TEAM_IMPORT_SECRET`
- `TEAM_IMPORT_TRIGGER_SECRET`

Panggil Edge Function dengan autentikasi service-role dan header `x-team-import-trigger`. Jangan pernah menaruh service-role key atau trigger secret di APK/browser. Jalankan ulang publisher setelah ada perubahan DPT yang perlu disalin.

## Endpoint

- `POST /v1/team/list` — daftar DPT minimal atau pilihan simulasi.
- `POST /v1/team/upsert` — simpan pilihan simulasi dengan optimistic version check.
- `POST /internal/import/tps` — staging master TPS bertanda tangan HMAC.
- `POST /internal/import/voters` — staging dan finalisasi snapshot DPT bertanda tangan HMAC.

Semua endpoint aplikasi memvalidasi scope `team` pada Worker Identity. Server membaca `wilayah` akun (format `TPS 001`) dan membatasi daftar serta penyimpanan hanya pada TPS tersebut; TPS dari payload aplikasi tidak dipakai untuk menentukan otorisasi.
