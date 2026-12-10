# Deployment Supabase melalui GitHub Actions

Repository ini menyiapkan jalur deployment Supabase agar migrasi dan Edge Function tidak perlu ditempel manual ke SQL Editor.

## Pengamanan deployment

- Workflow hanya berjalan saat diminta melalui GitHub Actions dan job produksi menolak eksekusi dari branch selain `main`.
- Job memakai GitHub Environment bernama `supabase-production`; aktifkan required reviewers agar deployment menunggu persetujuan.
- Tahap awal selalu menjalankan `supabase db push --dry-run`.
- Migrasi database dan deployment Edge Function default-nya NONAKTIF. Aktifkan hanya setelah rencana migrasi dan kode ditinjau.
- Service-role key hanya digunakan server-side, tidak ditanam dalam HTML atau repository.

## Pengaturan satu kali di GitHub

Tambahkan tiga Repository Secrets:

1. `SUPABASE_ACCESS_TOKEN`: Personal Access Token Supabase.
2. `SUPABASE_PROJECT_ID`: project reference, yaitu bagian ID dari URL proyek Supabase.
3. `SUPABASE_DB_PASSWORD`: password database proyek, bukan password akun petugas.

Lalu buat GitHub Environment `supabase-production` dan aktifkan Required reviewers.

## Menjalankan pemeriksaan

GitHub → Actions → Supabase Deploy → Run workflow.

Untuk pemeriksaan pertama, biarkan seluruh pilihan deployment bernilai `false`. Workflow hanya memeriksa rencana migrasi dan tidak mengubah database atau Edge Function.

## Fondasi sinkronisasi data pusat

Migrasi `20261210190000_create_pilkades_operational_data.sql` dan Edge Function `pilkades-data-sync` menyiapkan penyimpanan pusat tanpa memindahkan atau menghapus data browser.

- Tabel pusat menyimpan JSONB per dataset dan kunci record.
- Setiap record memiliki `version` dan `is_deleted`.
- Setiap insert, update, dan penghapusan lunak dicatat pada `pilkades_operational_data_audit` dengan data sebelum/sesudah, versi, aktor, dan waktu.
- Penulisan menggunakan fungsi database atomik `pilkades_sync_write`. Klien wajib mengirim `expected_version`; record baru memakai versi 0. Versi yang tidak cocok dikembalikan sebagai konflik, bukan ditimpa.
- Penghapusan adalah soft delete: record ditandai tidak aktif, bukan dihapus permanen. Riwayat audit tetap tersimpan.
- Edge Function memeriksa hash token pada `petugas_sesi`, masa berlaku sesi, status akun, dan peran yang cocok persis. Tahap awal hanya Admin/Panitia.
- Batas permintaan 1 MB dan batch 200 record. Pembacaan daftar mengecualikan record yang sudah dihapus lunak.

## Catatan keselamatan sebelum produksi

1. Migrasi bernama dengan versi timestamp unik; dua migrasi lama di repository menggunakan prefix `20261210`, sehingga migrasi penyimpanan pusat memakai prefix berbeda `20261210190000`.
2. Migrasi remote harus diperiksa/dicocokkan dahulu. Jangan memilih `apply_migrations=true` jika histori migrasi Supabase belum diverifikasi.
3. Fondasi ini belum mengaktifkan sinkronisasi otomatis di HTML dan belum memigrasikan data lokal.
4. Belum ada akses Pantarlih/KPPS. Pemetaan izin dusun/TPS dan uji pemulihan harus diselesaikan sebelum peran tersebut dibuka.
5. Sebelum HTML memakai API ini, implementasikan penanganan konflik versi: muat versi terbaru, bandingkan, dan minta keputusan jika ada konflik. Jangan otomatis mengulang penulisan dengan versi baru karena dapat menimpa perubahan perangkat lain.
6. Jangan deploy fungsi atau migrasi ke proyek produksi sebelum dry-run dan pemeriksaan histori migrasi selesai.
