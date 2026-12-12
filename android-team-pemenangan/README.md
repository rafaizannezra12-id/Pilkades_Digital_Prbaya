# Aplikasi Android Team Pemenangan

Package: `id.pilkades.pringgabaya.teampemenangan`.

Aplikasi menggunakan layanan identitas pusat dan API/database Team yang terpisah. Login memakai akun Tim Pemenangan dari Kelola Akun Petugas. Data pemilih hanya menampilkan TPS penugasan akun. NIK disamarkan; pilihan Calon 01–05 merupakan simulasi internal.

## Build APK

Worker Identity dan Team API harus sudah dideploy sebelum APK digunakan. Saat build, isi URL yang benar melalui Gradle properties:

```bash
gradle -p android-team-pemenangan assembleDebug \
  -PIDENTITY_API_URL=https://<identity-worker>.workers.dev \
  -PTEAM_API_URL=https://<team-worker>.workers.dev
```

Build CI di branch pengembangan memakai URL placeholder untuk memverifikasi kompilasi saja; APK tersebut belum dapat login sampai URL Worker produksi/staging dimasukkan.
