# Isolasi Data Team Pemenangan per Calon

Status: implementasi draft pada branch `feature/candidate-team-data-isolation`. Dokumen ini bukan persetujuan deployment.

## Keputusan yang dipertahankan

- Tidak membuat aplikasi baru dan tidak mengubah desain/alur kerja APK Team.
- Admin mengatur akun dan assignment dari menu Kelola Akun Petugas.
- Setiap akun Team baru memiliki tepat satu calon dan satu TPS.
- Username otomatis per calon: `team01-1`, `team01-2`, ...; calon lain memakai urutan sendiri. Nomor tidak digunakan ulang.
- Akun lama `team01` dan `team02` tetap legacy; tidak diberi assignment baru dan tidak dapat masuk ke workspace APK Team yang baru.
- 288 record legacy tidak dipindahkan, diubah, atau dihapus.
- Data baru dipisahkan dari dataset legacy `team_pemenangan_data`.

## Sumber aplikasi dan arsitektur yang benar

APK build workflow menggunakan Supabase Edge Functions:
- `login-username` — login dan pengelolaan akun.
- `pemenangan-team-api` — session, daftar DPT, baca hasil pendataan, dan simpan pilihan.

APK mengirim action JSON dan publishable key melalui header `apikey`. Service-role key hanya digunakan server-side. Cloudflare Worker/D1 Team adalah jalur lama dan tidak menjadi penyimpanan operasional untuk build APK yang memakai URL Edge Function pada workflow.

Temuan data Supabase:
- DPT aktif: **11.187** record unik setelah filter `is_deleted=false`.
- Master TPS: 23 record.
- Calon aktif yang dipakai dalam penomoran: 5.
- Angka 55.935 yang sempat terlihat pada hitungan awal mencakup baris terhapus; bukan jumlah DPT aktif.

## Implementasi draft pada branch

1. **Assignment dan nomor akun**
   - Migration menambah tabel assignment calon/TPS, counter nomor username per calon, tabel record Team, dan tabel audit.
   - RPC Admin `pilkades_admin_create_team_account` membuat akun, mengalokasikan username, mengatur password, dan membuat assignment dalam satu transaksi.
   - RPC `pilkades_admin_update_team_assignment` menutup assignment lama dan membuat assignment baru tanpa memindahkan histori.
   - Source `login-username` mengembalikan assignment terbaru pada daftar akun dan menonaktifkan assignment sebelum akun dihapus. Akun legacy `team01` dan `team02` ditolak dari penghapusan.

2. **API Team**
   - Source `pemenangan-team-api` memvalidasi token, status akun, role, dan assignment aktif.
   - DPT dibatasi pada `tps_id` dari assignment dan NIK dimasking sebelum dikirim ke APK.
   - Data baru dibaca berdasarkan `calon_id + tps_id`.
   - Penulisan menggunakan RPC `pilkades_team_pemenangan_save_record`, yang memvalidasi ulang assignment dan keanggotaan DPT, menggunakan optimistic version, serta mencatat audit.

3. **APK**
   - Pemanggilan APK diselaraskan dengan kontrak action JSON Edge Function.
   - APK mengirim publishable key pada header `apikey`; tidak ada service-role key di aplikasi.
   - Tampilan dan alur pendataan tetap dipertahankan.

## Hal yang belum selesai

- Project Supabase produksi belum memiliki Edge Function `pemenangan-team-api` (pemeriksaan terakhir mengembalikan Function not found). Source tersedia di repositori, tetapi belum dideploy.
- Migration belum diterapkan. Karena itu tabel dan RPC assignment/penyimpanan baru belum tersedia di database produksi.
- Source `login-username` di branch perlu dideploy setelah migration tersedia; source produksi saat ini belum disamakan dengan perubahan draft.
- Form assignment Koordinator Team Pemenangan belum menyediakan penetapan calon yang dibutuhkan untuk akses baca seluruh TPS calon tersebut. API sudah memiliki validasi read-only, tetapi alur Admin dan aplikasi Monitor belum terintegrasi.
- Otorisasi foto/media Team dan Saksi belum selesai.
- Pengujian build APK, SQL migration, konflik versi, isolasi lintas calon/TPS, akun nonaktif, dan histori assignment masih wajib.
- Akses arsip legacy hanya boleh dibuka Admin Panitia; jalur legacy harus diuji terpisah sebelum perubahan akses atau cutover.

## Gerbang rilis

- Jangan deploy migration atau Edge Function sebelum diff SQL dan fungsi ditinjau serta pengujian staging lulus.
- Jangan publikasikan APK baru sebelum kedua Edge Function yang diperlukan tersedia dan uji end-to-end berhasil.
- Pastikan 288 record legacy tetap identik.
- Jangan menghapus Cloudflare D1 lama atau mengubah akses monitor/arsip sebelum pengganti tervalidasi.

Tidak ada migration yang diterapkan, Edge Function yang dideploy, APK yang dipublikasikan, atau data produksi yang diubah selama pekerjaan draft ini.


## Koordinator Team Pemenangan yang sudah ada

- `koord01` ditetapkan untuk Calon 01.
- `koord02` ditetapkan untuk Calon 02.
- Migration `20261215210000_assign_existing_team_coordinators.sql` menambahkan assignment aktif untuk akun yang aktif, tanpa mengganti username/password dan tanpa membuat akun baru.
- Kedua akun mendapat cakupan seluruh TPS untuk calon masing-masing dan hanya-baca melalui API Team. Tidak ada hak menulis data Team.
- Migration menolak assignment aktif yang bertentangan; data/penugasan yang sudah ada tidak ditimpa diam-diam.

