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
