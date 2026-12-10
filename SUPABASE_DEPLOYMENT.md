# Deployment Supabase melalui GitHub Actions

Repository ini menyiapkan jalur deployment Supabase agar migrasi dan Edge Function tidak perlu ditempel manual ke SQL Editor.

## Pengamanan yang berlaku

- Workflow hanya berjalan saat diminta melalui GitHub Actions.
- Job memakai GitHub Environment bernama `supabase-production`; aktifkan required reviewers pada environment tersebut agar deployment menunggu persetujuan.
- Tahap awal selalu menjalankan `supabase db push --dry-run`.
- Migrasi database dan deployment masing-masing Edge Function default-nya NONAKTIF. Aktifkan hanya setelah rencana migrasi dan kode ditinjau.
- Tidak ada service-role key di frontend atau repository.

## Pengaturan satu kali di GitHub

Tambahkan tiga Repository Secrets:

1. `SUPABASE_ACCESS_TOKEN`: Personal Access Token Supabase.
2. `SUPABASE_PROJECT_ID`: project reference, yaitu bagian ID dari URL proyek Supabase.
3. `SUPABASE_DB_PASSWORD`: password database proyek, bukan password akun petugas.

Lalu buat GitHub Environment `supabase-production` dan aktifkan Required reviewers.

## Menjalankan

GitHub → Actions → Supabase Deploy → Run workflow.

Untuk pemeriksaan pertama, biarkan ketiga pilihan deployment bernilai `false`. Workflow hanya memeriksa rencana migrasi dan tidak mengubah database atau Edge Function.

## Catatan sebelum deployment pertama

Migrasi yang sudah pernah dijalankan manual di Supabase mungkin belum tercatat dalam tabel histori migrasi Supabase CLI. Jangan memilih `apply_migrations=true` sebelum histori migrasi remote dicocokkan dengan kondisi database produksi. Workflow ini adalah fondasi deployment; workflow ini belum memindahkan penyimpanan aplikasi browser ke tabel pusat.


## Fondasi sinkronisasi data pusat (tahap awal)

Ditambahkan migrasi `20261210_create_pilkades_operational_data.sql` dan Edge Function `pilkades-data-sync`.

- Tabel pusat `pilkades_operational_data` menyimpan record JSONB per dataset dan kunci record; migrasi tidak menyalin, menghapus, atau mengubah data browser yang sudah ada.
- RLS aktif dan akses tabel dicabut dari `anon`/ `authenticated`; hanya Edge Function dengan service role yang dapat mengakses tabel.
- Edge Function memeriksa token sesi custom dari `petugas_sesi`, memastikan akun aktif, dan pada tahap awal hanya mengizinkan Admin/Panitia.
- Mendukung baca berhalaman, baca satu record, upsert batch (maksimal 200), dan hapus batch (maksimal 200).
- Deployment fungsi tersedia melalui input `deploy_sync_function`, default `false`.

**Peringatan:** ini belum mengaktifkan sinkronisasi otomatis di HTML dan belum memigrasikan data lokal. Jangan aktifkan sinkronisasi publik atau akun Pantarlih/KPPS sebelum pemetaan izin dusun/TPS, strategi konflik versi, dan uji pemulihan data selesai. Untuk migrasi pertama, cocokkan histori migrasi Supabase terlebih dahulu.
