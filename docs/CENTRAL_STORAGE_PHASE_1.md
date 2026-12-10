# Fondasi penyimpanan pusat — tahap 1

Migrasi `20261210_create_pilkades_central_storage.sql` menambahkan dua tabel baru:

- `pilkades_data_pusat_v1`: data per koleksi dan record, dengan ruang lingkup global/TPS/dusun serta nomor versi.
- `pilkades_data_pusat_riwayat_v1`: catatan perubahan sebelum/sesudah, operasi, petugas, dan waktu.

## Batas tahap ini

- Tidak mengubah atau menghapus tabel/data lama.
- Tidak mengimpor data browser.
- Tidak mengubah HTML aplikasi.
- Tidak mengaktifkan akses langsung dari browser; akses `anon` dan `authenticated` dicabut. Akses hanya untuk `service_role` melalui Edge Function.
- Belum ada sinkronisasi aktif.

## Syarat sebelum tahap API dan pemindahan data

1. Edge Function harus memvalidasi token sesi dari `petugas_sesi` dan status akun.
2. Panitia dapat mengelola semua ruang lingkup; petugas hanya boleh membaca/menulis sesuai TPS atau dusun yang ditugaskan. Penentuan dusun harus mengikuti data penugasan yang sebenarnya, bukan teks bebas dari browser.
3. Identitas record harus stabil dan deduplikasi diuji.
4. Migrasi awal harus idempotent dan menghitung rekonsiliasi per koleksi.
5. Data lama tetap menjadi sumber cadangan sampai uji lintas perangkat lulus.

## Pemetaan data yang wajib dipisahkan

- Database DPS/master pemilih.
- Hasil pendataan petugas.
- Koreksi/perbaikan.
- Data duplikat.
- DPT hasil generate (penggantian hasil generate lama, bukan penumpukan).
- DPTb/pemilih tambahan manual.
- Akun dan penugasan petugas.
- Jurnal/riwayat perubahan.

Jangan menggabungkan koleksi tersebut menjadi satu kumpulan tanpa penanda sumber dan jenis data.
