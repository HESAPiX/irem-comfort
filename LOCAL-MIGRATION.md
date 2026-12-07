# İrem Comfort — Yerel Sunucu Veri Geçişi

## Kesin mimari

İrem Comfort'un tek çalışma/veri merkezi kendi Ubuntu sunucusudur. Tüm kalıcı veriler `/var/lib/irem-comfort` altında tutulur. GitHub yalnızca kaynak kodu ve sürüm geçmişi içindir. Uygulama çalışma zamanında GitHub API, Vercel, otomatik senkronizasyon, arka plan veri yenileme veya GitHub yedeklemesi kullanmaz.

## Yerel veri dizinleri

- `db/`: SQLite veritabanı ve WAL dosyaları (site ayarları, CRM müşteri/ziyaretçi kayıtları, sohbet geçmişleri, AI öğrenme verileri, randevular, aboneler ve katalog metaverileri)
- `uploads/`: yönetim paneli görselleri ve yüklemeler
- `katalog-assets/`: genel katalog varlıkları
- `pdf-library/`: PDF kütüphanesi
- `private-catalogs/`: AES-256-GCM şifreli özel katalog PDF parçaları
- `backups/`: yalnızca bu Ubuntu sunucusuna yazılan yedek arşivleri
- `logs/`: yerel uygulama günlükleri

## Ayarları taşıma

İlk SQLite kaydı boşken, mevcut Ubuntu sunucusundan korunan `site_settings.server.json` içeri aktarılır. İçe aktarma yalnızca boş ayar kaydına yapılır; mevcut SQLite ayarının üzerine yazmaz. SMTP parolaları ve eski GitHub/Vercel kimlik bilgileri SQLite'a alınmaz.

```sh
sudo -u kadir env NODE_ENV=production IREM_DATA_DIR=/var/lib/irem-comfort \
  node scripts/import-settings.mjs /var/lib/irem-comfort/migration/site_settings.server.json \
  /var/lib/irem-comfort/migration/public.server
```

## Özel kataloglar

Yeni özel katalog yüklemeleri doğrudan yerel diske şifreli olarak yazılır; grup ve dosya metaverileri SQLite'ta tutulur. Yeni çalışma sistemi için GitHub token'ı gerekmez.

Eski sürümde özel kataloglar GitHub'daki `private-catalog-data` dalında kalmışsa, bunları ilk kurulumda yerel sunucuya taşımak için sağlanan migrasyon scripti geçici ve salt-okunur kaynak erişimi kullanabilir. Bu işlem yalnızca tek seferlik veri kurtarma/taşıma içindir; normal uygulama çalışma zamanında kullanılmaz, eski kaynağa yazmaz ve yedek oluşturmaz. Eski anahtar mevcut değilse veri çözümlenemez; eski verinin taşındığı iddia edilmez. Yerel kopya doğrulandıktan sonra eski uzak veri kaynağı ayrıca onayla kaldırılabilir.

## Yerel yedek ve geri yükleme

```sh
sudo -u kadir npm run backup
sudo -u kadir npm run restore-backup -- \
  /var/lib/irem-comfort/backups/irem-comfort-<tarih>.tar.gz \
  /var/lib/irem-comfort/restore-check
```

Yedekler yalnızca `/var/lib/irem-comfort/backups` içinde kalır. GitHub'a, Vercel'e veya harici depolamaya gönderilmez. Geri yükleme aracı boş staging klasörünü şart koşar ve canlı verinin üzerine doğrudan yazmaz.

## Dağıtım kapıları

Mevcut `irem-comfort.service` 3101 portunda çalışır. Yeni sürüm ancak Node 22 Linux derlemesi, lint, yerel API sağlık kontrolü ve temel katalog/medya/randevu testleri başarılı olduktan sonra yalnızca bu servis için devreye alınır. HESAPiX, PostgreSQL, CasaOS, Cloudflare ve diğer servisler değiştirilmez.

## Kaynak kodunu GitHub'a hazırlama

Yerel veri geçişi ve dosya sunumu doğrulandıktan sonra `scripts/prepare-source-only-git.sh` daha önce Git tarafından izlenen operasyonel dosyaları indeks dışına çıkarır. Bu komut yerel dosyaları silmez; yalnızca Git indeksini günceller. Ardından commit öncesi `git status` ve `git diff --cached --stat` gözden geçirilmelidir.
