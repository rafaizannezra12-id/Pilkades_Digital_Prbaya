# Aplikasi Android Pemantau Pemenangan

Aplikasi read-only untuk Admin Pusat, Calon Kepala Desa, dan Koordinator Team Pemenangan. Ketiga peran memiliki cakupan seluruh TPS.

## Build APK

Worker Identity dan Monitor API harus sudah dideploy dan memiliki snapshot awal sebelum APK digunakan. Saat build, isi URL yang benar melalui Gradle properties:

```bash
gradle -p android-pemantau-pemenangan assembleDebug \
  -PIDENTITY_API_URL=https://<identity-worker>.workers.dev \
  -PMONITOR_API_URL=https://<monitor-worker>.workers.dev
```

Build CI di branch pengembangan memakai URL placeholder untuk memverifikasi kompilasi saja; APK tersebut belum dapat login sampai URL Worker produksi/staging dimasukkan.
