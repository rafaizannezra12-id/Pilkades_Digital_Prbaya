# Layanan Identitas Pemenangan

Layanan identitas terpisah untuk dua aplikasi Pemenangan. Sumber kebenaran akun tetap tabel `petugas` dan `petugas_kredensial` di aplikasi induk Supabase.

## Keamanan dan tanggung jawab

- Login memakai username/password dan RPC `verifikasi_password_petugas` pada Supabase induk.
- Password/hash/Vault secret tidak disalin ke D1 identitas atau ke dua database aplikasi.
- Token acak 256-bit disimpan sebagai SHA-256 hash, dibatasi 12 jam sejak aktivitas terakhir (sliding expiry), dan dibatasi scope `team` atau `monitor`.
- Login dibatasi maksimal 8 kegagalan per kombinasi username dan IP dalam jendela 15 menit; setelah ambang tercapai, percobaan berikutnya ditahan 15 menit. Catatan kegagalan dibersihkan setelah login berhasil.
- Setiap API aplikasi memvalidasi token ke layanan identitas.
- Perubahan role, wilayah, username, status, password, atau penghapusan akun diteruskan lewat outbox.
- Worker memiliki cron satu menit untuk menjalankan dispatcher; cron hanya aktif setelah `IDENTITY_DISPATCH_ENABLED=true`.
- Jika perangkat sedang offline, pencabutan tidak bisa diterima sampai perangkat tersambung kembali. Penguncian UI Android saat offline/aktif akan diuji pada tahap terpisah sesuai arahan.

## D1 dan konfigurasi

1. Buat D1 database khusus bernama `pilkades-pemenangan-identity`.
2. Salin `wrangler.toml.example` menjadi `wrangler.toml`, lalu isi `database_id`.
3. Terapkan migrasi: `wrangler d1 migrations apply DB --remote`.
4. Set secret Worker:
   - `SUPABASE_SERVICE_ROLE_KEY`
   - `IDENTITY_EVENT_SECRET` (nilai acak panjang; harus sama dengan secret pada Supabase Edge Function dispatcher).
5. Deploy Worker.
6. Terapkan proposal `supabase/proposals/pemenangan-identity-outbox.sql` dan deploy `supabase/functions/pemenangan-identity-dispatch` hanya setelah review dan persetujuan pemilik sistem.
7. Setelah keduanya siap, set `IDENTITY_DISPATCH_ENABLED=true`.

## Endpoint

- `POST /v1/login` — login dan pilih scope aplikasi.
- `POST /v1/session/check` — cek token, masa berlaku, status, dan role.
- `POST /v1/logout` — cabut token aktif.
- `POST /internal/account-sync` — endpoint internal HMAC untuk event akun.

Tidak ada endpoint untuk membaca password atau hash password.
