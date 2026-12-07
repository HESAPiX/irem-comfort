# İrem Comfort — Yerel Ubuntu Sunucusu

## Tek veri merkezi

İrem Comfort'un çalışma zamanı ve bütün kalıcı işletme verileri kendi Ubuntu sunucusunda tutulur. Üretim veri kökü:

`/var/lib/irem-comfort`

- `db/`: SQLite veritabanı (site ayarları, CRM, sohbet geçmişi, AI öğrenme kayıtları, randevular ve aboneler)
- `uploads/`: yüklenen görseller ve medya
- `katalog-assets/`: genel katalog dosyaları
- `pdf-library/`: PDF kütüphanesi
- `private-catalogs/`: AES-256-GCM ile şifrelenmiş özel kataloglar
- `backups/`: yalnızca sunucuda tutulan yedek arşivleri

## GitHub'ın sınırı

GitHub yalnızca kaynak kodunun sürüm kontrolü içindir. İlk kaynak-kod-only commit öncesi, yerel veri geçişi doğrulandıktan sonra `scripts/prepare-source-only-git.sh` çalıştırılarak daha önce izlenen operasyonel dosyalar Git indeksinden çıkarılır; çalışma kopyasındaki yerel dosyalar korunur. Uygulama çalışma zamanında GitHub API'sine bağlanmaz. İçerik, ayar, müşteri, randevu, görsel, PDF, katalog, özel katalog veya yedek GitHub'a gönderilmez. Otomatik senkronizasyon, arka plan yenilemesi, GitHub yedeklemesi ve Vercel dağıtımı yoktur. Kod güncellemesi ayrı ve yönetici kontrollü bir bakım işlemidir.

## Çalıştırma

```bash
npm ci
npm run lint
npm run build
npm start
```

Üretim servisi `irem-comfort.service` üzerinden 3101 portunda çalışır. Ortam değişkenleri `/opt/irem-comfort/.env` içinde tutulur; dosya Git'e eklenmez.

Gerekli değişkenler:

- `NODE_ENV=production`
- `PORT=3101`
- `IREM_DATA_DIR=/var/lib/irem-comfort`
- `ADMIN_SESSION_SECRET` (en az 32 bayt)
- `ADMIN_PASSWORD` (ilk kurulumda en az 12 karakter)
- `PRIVATE_CATALOG_ENCRYPTION_KEY` (Base64 kodlu 32 bayt)
- SMTP için isteğe bağlı `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_SECURE`

## Yerel yedek

`npm run setup-local-secrets` ilk kurulumda eksik yerel şifreleme anahtarını üretir ve varsa korunmuş sunucu ayarlarından SMTP bilgilerini `.env` içine gizli değerleri göstermeden aktarır. `npm run backup` yedeği yalnızca `/var/lib/irem-comfort/backups` altına yazar. Günlük systemd timer da yalnızca aynı sunucu diskine yedek alır. Hiçbir yedek GitHub'a veya harici bulut depoya gönderilmez.

Ayrıntılar: `LOCAL-MIGRATION.md` ve `DEPLOY-HAZIR-V14.md`.
