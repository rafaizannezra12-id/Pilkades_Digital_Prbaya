# Provisioning dan aktivasi layanan Pemenangan

Dokumen ini adalah tahap aktivasi setelah kode dan CI ditinjau. Tidak ada resource cloud atau secret yang dibuat oleh commit pengembangan ini.

## 0. Siapkan API token Cloudflare untuk GitHub Actions

Buat **Custom API Token** pada akun Cloudflare dan batasi resource ke akun yang dipakai untuk proyek ini. Workflow membuat tiga Worker baru dan tiga database D1, jadi izin untuk mengelola Worker yang sudah ada saja tidak cukup.

Pilih izin berikut pada cakupan Account untuk akun proyek:
- **Workers Scripts → Write** (mengunggah dan menerbitkan script Worker).
- **D1 → Read** (membaca daftar database yang sudah ada).
- **D1 → Edit** (membuat database dan menjalankan migrasi).
- **Account Settings → Read** (pemeriksaan akun oleh Wrangler).
- **User Details → Read** dan **User Memberships → Read** bila diperlukan oleh `wrangler whoami` untuk token pengguna.

Pembuatan Worker baru memerlukan izin Workers pada cakupan produk/account, bukan hanya izin pada Worker tertentu. Jangan beri izin Zone/Routes karena workflow hanya memakai alamat `workers.dev` dan tidak membuat custom domain atau route.

Tidak diperlukan izin Zone/Pages karena layanan memakai alamat `workers.dev`. Simpan token sebagai GitHub Environment Secret `CLOUDFLARE_API_TOKEN`; jangan masukkan token ke source code atau percakapan. Simpan Account ID sebagai `CLOUDFLARE_ACCOUNT_ID`.

Pada GitHub **Settings → Environments → cloudflare-production → Environment secrets**, nantinya isi enam nama berikut (nilai rahasia jangan dikirim lewat chat):

| Secret | Isi |
|---|---|
| `CLOUDFLARE_API_TOKEN` | API Token Cloudflare di atas |
| `CLOUDFLARE_ACCOUNT_ID` | Account ID Cloudflare |
| `PILKADES_SUPABASE_SERVICE_ROLE_KEY` | Service role key project Supabase induk |
| `PILKADES_IDENTITY_EVENT_SECRET` | Rahasia HMAC acak khusus sinkronisasi akun |
| `PILKADES_TEAM_IMPORT_SECRET` | Rahasia HMAC acak khusus impor DPT/TPS |
| `PILKADES_MONITOR_EVENT_SECRET` | Rahasia HMAC acak khusus replikasi Team ke Monitor |

Buat tiga rahasia HMAC yang berbeda satu sama lain (minimal 32 byte acak). Jangan gunakan password akun petugas sebagai secret.

## 1. Buat tiga D1 database terpisah

Gunakan Cloudflare Workers Free terlebih dahulu. Dari terminal dengan Wrangler login:

```bash
npx wrangler d1 create pilkades-pemenangan-identity --location apac
npx wrangler d1 create pilkades-team-pemenangan --location apac
npx wrangler d1 create pilkades-monitor-pemenangan --location apac
```

Masukkan masing-masing `database_id` ke salinan `wrangler.toml` berdasarkan file `wrangler.toml.example`. Jangan commit file `wrangler.toml` yang berisi ID/konfigurasi pribadi ke branch publik jika tidak diinginkan.

## 2. Deploy Worker Identity

Dari `services/pemenangan-identity`:

```bash
npx wrangler d1 migrations apply DB --remote
npx wrangler secret put SUPABASE_SERVICE_ROLE_KEY
npx wrangler secret put IDENTITY_EVENT_SECRET
npx wrangler deploy
```

Simpan URL Worker Identity untuk konfigurasi dua Worker aplikasi.

## 3. Deploy Worker Monitor, lalu Team

Di konfigurasi Monitor, isi URL Identity Worker dan database ID Monitor. Dari `services/monitor-pemenangan`:

```bash
npx wrangler d1 migrations apply DB --remote
npx wrangler secret put MONITOR_EVENT_SECRET
npx wrangler deploy
```

Di konfigurasi Team, isi URL Identity Worker, URL Monitor Worker, dan database ID Team. Dari `services/team-pemenangan`:

```bash
npx wrangler d1 migrations apply DB --remote
npx wrangler secret put TEAM_IMPORT_SECRET
npx wrangler secret put MONITOR_EVENT_SECRET
npx wrangler deploy
```

Nilai `MONITOR_EVENT_SECRET` pada Worker Team dan Monitor harus sama. `TEAM_IMPORT_SECRET` harus sama dengan secret pada Supabase Edge Function publisher.

## 4. Aktifkan sinkronisasi akun dari aplikasi induk

Setelah review dan persetujuan eksplisit:

1. Terapkan `supabase/proposals/pemenangan-identity-outbox.sql` ke project Supabase induk.
2. Deploy Edge Function `pemenangan-identity-dispatch`.
3. Set secret Supabase `IDENTITY_WORKER_URL` dan `IDENTITY_EVENT_SECRET`.
4. Set secret Cloudflare Identity `SUPABASE_SERVICE_ROLE_KEY` dan `IDENTITY_EVENT_SECRET`.
5. Ubah `IDENTITY_DISPATCH_ENABLED` menjadi `true` pada Worker Identity.

Worker Identity kemudian menjalankan dispatcher outbox setiap menit. Perubahan akun tetap berasal dari Kelola Akun Petugas pada aplikasi induk.

### Deployment Edge Functions dispatcher

Gunakan workflow **Deploy Pemenangan Supabase Dispatchers** secara manual dari branch `main`. Pilih hanya function yang sudah siap. Workflow ini hanya deploy kode; tidak menerapkan SQL, tidak mengimpor data, dan tidak mengaktifkan cron.

Sebelum deploy:
- Untuk Identity, pastikan SQL outbox sudah direview dan diterapkan secara terpisah. Edge Function `pemenangan-identity-dispatch` memeriksa header Authorization yang harus sama dengan service-role bearer yang dikirim Worker Identity saat cron berjalan.
- Untuk Team, workflow deploy akan mengatur `TEAM_WORKER_URL` dan `TEAM_IMPORT_SECRET` dari GitHub Environment secrets. Pemanggilan publisher wajib memakai `Authorization: Bearer <SUPABASE_SERVICE_ROLE_KEY>`; jangan menaruh service-role key di APK atau browser.
- Untuk Identity, workflow deploy akan mengatur `IDENTITY_WORKER_URL` dan `IDENTITY_EVENT_SECRET` dari GitHub Environment secrets.
- `SUPABASE_URL` dan `SUPABASE_SERVICE_ROLE_KEY` disediakan otomatis oleh Supabase untuk Edge Functions.


Untuk workflow deploy dispatcher, environment `supabase-production` harus memiliki `SUPABASE_ACCESS_TOKEN` dan `SUPABASE_PROJECT_ID`. Jika rahasia `PILKADES_IDENTITY_EVENT_SECRET` dan `PILKADES_TEAM_IMPORT_SECRET` saat ini hanya ada di environment `cloudflare-production`, tambahkan kedua nilai yang sama ke environment `supabase-production` sebagai secrets dengan nama identik. Workflow memvalidasi keberadaannya dan tidak mencetak nilainya.

Rahasia disimpan melalui **Supabase Dashboard → Edge Functions → Secrets** atau perintah `supabase secrets set`; jangan simpan nilainya di GitHub source, APK, atau chat.

## 5. Impor awal DPT dan master TPS

1. Set secret Supabase untuk Edge Function publisher: `TEAM_WORKER_URL`, `TEAM_IMPORT_SECRET`, dan `TEAM_IMPORT_TRIGGER_SECRET`.
2. Deploy Edge Function `pemenangan-team-data-dispatch`.
3. Jalankan function menggunakan service-role JWT dan header `x-team-import-trigger` yang nilainya sama dengan secret trigger.
4. Function mengambil master TPS dan DPT aktif dari induk, menyamarkan NIK sebelum pengiriman, lalu mengirim snapshot bertanda tangan HMAC ke Team D1. Snapshot Monitor dibuat otomatis setelah impor selesai.

Jangan menaruh service-role key, HMAC secret, atau trigger secret di APK, source Android, GitHub commit, atau percakapan.

## 6. Build APK dengan endpoint sebenarnya

```bash
gradle -p android-team-pemenangan assembleRelease \
  -PIDENTITY_API_URL=https://<identity-worker>.workers.dev \
  -PTEAM_API_URL=https://<team-worker>.workers.dev

gradle -p android-pemantau-pemenangan assembleRelease \
  -PIDENTITY_API_URL=https://<identity-worker>.workers.dev \
  -PMONITOR_API_URL=https://<monitor-worker>.workers.dev
```

APK CI pada branch pengembangan menggunakan URL placeholder dan hanya membuktikan bahwa kode dapat dikompilasi. APK itu belum boleh dibagikan ke pengguna. Setelah endpoint live, build release, uji alur dasar, lalu terbitkan APK dan tautan unduh di halaman induk.

## Batas aktivasi

- Jangan mengaktifkan dispatcher sebelum SQL outbox dan Edge Function siap.
- Jangan menerbitkan APK sebelum URL Worker benar dan snapshot DPT awal tersedia.
- Jangan mengubah empat aplikasi terlindungi.
- Uji aktivasi/nonaktif dan pencabutan akses saat Android terbuka tetap ditunda sesuai arahan pengguna.
