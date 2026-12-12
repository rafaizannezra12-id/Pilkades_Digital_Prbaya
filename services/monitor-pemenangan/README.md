# Backend Android Pemantau Pemenangan

Worker API dan D1 database ini khusus penyimpanan replikasi ringkasan. Database ini tidak menyimpan data pemilih individual dan tidak memiliki akses tulis ke database Team Pemenangan.

## Data yang disimpan

- Snapshot agregat seluruh TPS.
- Jumlah pendataan dan ringkasan simulasi Calon 01–05.
- Riwayat aktivitas Team Pemenangan yang direplikasi satu arah.

## Konfigurasi

1. Buat D1 database terpisah bernama `pilkades-monitor-pemenangan`.
2. Salin `wrangler.toml.example` menjadi `wrangler.toml`, isi ID D1 dan URL Worker Identity.
3. Terapkan migrasi: `wrangler d1 migrations apply DB --remote`.
4. Set secret `MONITOR_EVENT_SECRET` dengan nilai yang sama pada Worker Team.
5. Deploy Worker.
6. Atur URL Worker di Gradle property `IDENTITY_API_URL` dan `MONITOR_API_URL` ketika membangun APK.

## Endpoint

- `POST /v1/monitor` action `monitor_summary`.
- `POST /v1/monitor` action `monitor_activity`.
- `POST /internal/replicate` hanya menerima event bertanda tangan HMAC dari Worker Team.

Aplikasi Monitor hanya memiliki operasi baca. Tidak ada endpoint untuk mengubah data Team atau data induk.
