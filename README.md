# İrem Comfort — Kendi Sunucusunda Çalışan Site ve Yönetim Paneli

İrem Comfort React/Vite arayüzü ve Express backend ile yalnızca işletmeye ait sunucuda çalışır.

## Mimari kuralı
- GitHub yalnızca kaynak kodunun tutulduğu ve sunucuya aktarılmasında kullanılan depodur.
- Uygulama çalışma zamanında GitHub API'sine bağlanmaz.
- Site içeriği, ürünler, fotoğraflar, medya, PDF katalogları, gizli katalog grupları, e-bülten kayıtları ve yönetim ayarları sunucunun kalıcı diskinde tutulur.
- Vercel kullanılmaz. Uygulama Express sunucusunda doğrudan başlatılır.
- Uygulama verileri GitHub'a commit edilmez ve GitHub'a yedeklenmez.

## Sunucu kurulumu
Node.js desteklenen güncel LTS sürümü kullanılmalıdır.

```bash
npm install
npm run build
NODE_ENV=production PORT=3101 IREM_DATA_DIR=/var/lib/irem-comfort npm start
```

`IREM_DATA_DIR` uygulama kodundan ayrı, kalıcı ve yedeklemesi sunucu yöneticisi tarafından yapılan bir disk dizini olmalıdır. Uygulama kullanıcısının bu dizine yazma/okuma izni bulunmalıdır.

## Sunucuda tutulan veriler
`IREM_DATA_DIR` altında:
- `site-settings.json` — yönetim paneli ve site ayarları
- `uploads/` — ürün, ana sayfa, marka, atölye ve diğer görseller
- `media-library.json` — medya kütüphanesi kayıtları
- `newsletter-subscribers.json` — e-bülten aboneleri
- `private-catalog-groups.json` — gizli katalog grupları
- `catalog-pdfs/`, `pdf-library/`, `catalog-covers/`, `catalog-metadata/` — katalog modülünün dosya ve metadata alanları

Bu dizin uygulama güncellendiğinde silinmemelidir. Yeni sürüm yalnızca uygulama kodunu günceller; mevcut sunucu verilerini taşımaz veya temizlemez.

## Çalıştırma
```bash
npm run dev
```
Üretimde `npm run build` sonrasında `npm start` kullanılır. Express aynı origin üzerinden `/api` ve `/uploads` isteklerini sunar.

## Önemli
Bu depo, canlı sunucudaki verilerin kaynağı değildir. Kod deposunun silinmesi veya değiştirilmesi, sunucudaki içerik dosyalarını değiştirmemelidir. Sunucu veri dizini uygulama dağıtım klasörünün dışında tutulmalıdır.
