# İrem Comfort — Yalnızca Ubuntu Yerel Sunucu Dağıtımı

Bu sürümün çalışma ortamı mevcut Ubuntu sunucusudur (`irem-comfort.service`, port `3101`). Vercel dağıtımı, GitHub çalışma zamanı entegrasyonu veya bulut veri deposu kullanılmaz.

## Veri sahipliği

- SQLite: `/var/lib/irem-comfort/db/irem-comfort.sqlite`
- Görseller: `/var/lib/irem-comfort/uploads` ve `/var/lib/irem-comfort/katalog-assets`
- PDF kütüphanesi: `/var/lib/irem-comfort/pdf-library`
- Özel kataloglar: `/var/lib/irem-comfort/private-catalogs` (AES-256-GCM şifreli)
- Yerel yedekler: `/var/lib/irem-comfort/backups`

Uygulama istekleri bu dizinlerden hizmet alır. GitHub'a içerik, görsel, PDF, katalog, ayar, veritabanı veya yedek gönderilmez. GitHub yalnızca kaynak kodunun sürüm geçmişi için kullanılır; çalışma anında GitHub API çağrısı yapılmaz.

## Kurulum ön koşulları

- Node.js 22.x ve npm
- `/opt/irem-comfort/.env` dosyası (0600, `kadir:kadir`)
- `ADMIN_SESSION_SECRET` en az 32 bayt
- İlk kurulumda `ADMIN_PASSWORD` en az 12 karakter
- `PRIVATE_CATALOG_ENCRYPTION_KEY`: Base64 biçiminde 32 bayt
- SMTP gerekiyorsa `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_SECURE`
- `IREM_DATA_DIR=/var/lib/irem-comfort`, `PORT=3101`, `NODE_ENV=production`

## Derleme ve çalıştırma

```bash
npm ci
npm run lint
npm run build
sudo systemctl restart irem-comfort.service
curl -fsS http://127.0.0.1:3101/api/health
```

Canlıya alma öncesinde mevcut site yedeği alınmalı ve yeni sürüm Node 22 üzerinde test edilmelidir. HESAPiX, PostgreSQL, CasaOS ve Cloudflare servisleri değiştirilmez.

## Yedekleme

`npm run backup` yerel arşivi yalnızca `/var/lib/irem-comfort/backups` altına yazar. Sağlanan systemd timer günlük yerel yedekleme içindir; GitHub veya başka bir harici hedefe aktarım yapmaz. Şifreleme anahtarının güvenli sunucu dışı saklanması ayrı bir işletim sistemi güvenlik sorumluluğudur; uygulama bu anahtarı GitHub'a yüklemez.

## Eski özel katalog verisinin tek seferlik taşınması

` scripts/migrate-private-catalogs.mjs ` yalnızca eski sistemdeki özel katalogları ilk kez yerel diske aktarmak için tasarlanmış geçiş aracıdır. Normal uygulama rotaları bu aracı çağırmaz ve GitHub'a bağlanmaz. Taşıma tamamlanıp yerel kataloglar doğrulanınca eski kaynağın kaldırılması ayrıca ve açık onayla yapılır.
