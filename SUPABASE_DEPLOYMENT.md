# Deployment Supabase melalui GitHub Actions

Repository menyiapkan jalur deployment database dan Edge Functions melalui GitHub Actions. Kode pada branch kerja belum otomatis menjadi aplikasi produksi.

## Keamanan deployment
- Workflow produksi hanya berjalan dari branch `main`.
- Job memakai GitHub Environment `supabase-production`; aktifkan Required reviewers.
- Migrasi dijalankan dengan pemeriksaan dry-run sebelum penerapan.
- Service-role key hanya digunakan server-side dan tidak ditanam pada HTML.
- Token sesi petugas khusus diverifikasi pada Edge Function melalui `petugas_sesi`.

## Secrets dan Environment
Repository Secrets yang diperlukan:
1. `SUPABASE_ACCESS_TOKEN`
2. `SUPABASE_PROJECT_ID`
3. `SUPABASE_DB_PASSWORD`

Buat GitHub Environment `supabase-production` dan atur reviewer wajib.

## Data operasional pusat
Dataset pada `pilkades_operational_data` meliputi DPS, DPT aktif/arsip/riwayat/jurnal, DPTb, daftar TPS, penugasan petugas, data calon, hasil pendataan, dan Quick Count. Setiap record memakai versi optimistis, penghapusan lunak, dan audit perubahan.

Modul yang pada branch kerja sudah diarahkan ke Supabase:
- Daftar TPS dan DPT aktif, termasuk jalur impor, arsip, riwayat, dan jurnal.
- DPTb dan absensi.
- DPS 13 kolom.
- Data calon kepala desa; foto dan dokumen disimpan pada bucket privat `pilkades-media`.
- Hasil Quick Count dan jadwal monitoring per TPS.
- Pengajuan koreksi DPT dan konfigurasi publikasi aplikasi.
- Polling publik calon; penyimpanan Google Apps Script telah diganti tabel Supabase khusus.
- KPPS dibatasi oleh Edge Function pada data TPS penugasannya; Admin/Panitia memiliki akses operasional penuh.

API membaca data per halaman (maksimal 500 record per permintaan) dan menulis batch (maksimal 200 record). UI besar yang masih memerlukan pemuatan dataset lengkap tetap perlu pengujian beban dan penyempurnaan pagination sebelum dinyatakan optimal.

## Migrasi dan deployment
Migrasi tambahan:
- `20261211200000_optimize_operational_data_indexes.sql`
- `20261211210000_create_private_pilkades_media_bucket.sql`
- `20261211220000_add_app_config_dataset.sql`
- `20261211230000_add_dpt_koreksi_dataset.sql`
- `20261211240000_create_public_poll_votes.sql`

Edge Function:
- `pilkades-data-sync`
- `pilkades-media-storage`
- `pilkades-public-vote`

Di GitHub Actions → Supabase Deploy → Run workflow:
1. Jalankan dry-run terlebih dahulu dengan `apply_migrations=false`.
2. Setelah histori migrasi remote cocok dan dry-run bersih, jalankan dengan `apply_migrations=true`.
3. Aktifkan `deploy_sync_function=true` dan `deploy_media_function=true` untuk fungsi yang telah ditinjau.
4. Aktifkan `deploy_public_vote_function=true` untuk mengganti polling Google Apps Script dengan Supabase.
5. Login dan kelola akun tidak perlu di-deploy ulang jika tidak ada perubahan pada fungsi tersebut.

Jangan menghapus database lokal atau data operasional lama sebelum data pusat diverifikasi dan proses impor ulang disiapkan. Pengaturan akun, sesi, dan preferensi UI bukan dataset pemilih dan tidak boleh ikut terhapus.

## Status verifikasi
Commit pada branch kerja belum berarti migrasi telah diterapkan ke proyek Supabase, Edge Function telah dideploy, atau aplikasi telah diuji di perangkat produksi. Verifikasi tersebut harus dilakukan setelah workflow berhasil dan build aplikasi terbaru dipublikasikan.
