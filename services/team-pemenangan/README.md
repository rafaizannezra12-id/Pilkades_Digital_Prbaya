# Backend Android Team Pemenangan

Worker ini menjadi gerbang API kompatibilitas untuk APK Team Pemenangan. **Sumber data operasional baru adalah Supabase Postgres**, bukan salinan D1.

## Batas penyimpanan

- Supabase menyimpan DPT aktif, penugasan calon/TPS, pilihan simulasi Team, versi record, dan audit.
- Worker Identity tetap memverifikasi sesi akun; token sesi tidak berisi otorisasi calon yang dipercaya klien.
- Setiap permintaan Team membaca ulang assignment aktif dari Supabase. Data calon/TPS diambil dari assignment server, bukan dari payload APK.
- NIK mentah tidak dikirim ke APK. Worker memproyeksikan DPT ke field minimal dan menyamarkan NIK sebelum merespons.
- D1 lama tidak menjadi sumber baca/tulis untuk endpoint operasional Team yang baru. Tabel lama dan jalur impor/monitor D1 dipertahankan sementara sebagai legacy sampai pengganti monitor dan arsip diverifikasi; jangan menghapus database atau menjalankan publisher lama untuk kebutuhan operasional baru.

## Konfigurasi Worker

1. Salin `wrangler.toml.example` menjadi `wrangler.toml`.
2. Isi ID D1 lama yang masih dibutuhkan oleh komponen legacy dan pastikan binding Identity/Monitor tersedia.
3. Pastikan `SUPABASE_URL` mengarah ke project Supabase Pilkades.
4. Set secret Worker:
   - `SUPABASE_SERVICE_ROLE_KEY` — hanya di secret Worker; tidak boleh masuk APK, browser, atau repositori.
   - `TEAM_IMPORT_SECRET` dan `MONITOR_EVENT_SECRET` hanya untuk endpoint internal legacy yang masih dipertahankan.
5. APK menggunakan endpoint:
   - Identity: `POST /v1/login`, `/v1/session/check`, `/v1/logout`.
   - Team API: `POST /v1/team/session`, `/v1/team/list`, `/v1/team/upsert`.

## Kontrak data

- `/v1/team/session` — memerlukan satu assignment aktif jenis `team_pemenangan`, mengembalikan identitas dan scope calon/TPS.
- `/v1/team/list` dengan dataset `dpt_aktif` — membaca DPT pusat berdasarkan `data.tpsId`, menyamarkan NIK, dan membatasi hasil ke TPS penugasan.
- `/v1/team/list` dengan dataset `team_pemenangan_data` — membaca record baru berdasarkan pasangan `calon_id + tps_id`.
- `/v1/team/upsert` — menyimpan satu record melalui RPC transaksional yang memvalidasi assignment aktif, keanggotaan pemilih dalam DPT dan TPS, serta optimistic version. Setiap perubahan menambah audit.

Pilihan `calon` (01–05) pada record tetap merupakan simulasi internal yang sudah ada di APK. Itu berbeda dari `calon_id`, yang menentukan calon pemilik ruang kerja Team dan berasal dari assignment Admin.

## Hal yang belum menjadi rilis

- Pengelolaan assignment dari formulir Kelola Akun Petugas belum terhubung.
- Alur Koordinator Team Pemenangan / aplikasi Monitor belum dipindahkan dari D1.
- Upload media Team belum dibatasi dengan assignment baru.
- Build APK dan uji integrasi lintas calon/TPS belum selesai.
- Migration Supabase masih draft di PR; belum diterapkan pada project produksi.

Karena itu, jangan deploy Worker baru sebelum migration dan assignment admin selesai diuji. Jangan menghapus D1 lama atau 288 record legacy.
