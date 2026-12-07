# İrem Comfort yerel entegrasyon notları

- Katalog metaverileri: SQLite
- PDF/kapak dosyaları: `/var/lib/irem-comfort` altındaki yerel dizinler
- Özel kataloglar: yerel AES-256-GCM şifreli dosyalar + SQLite metaverileri
- Yönetim paneli ayarları: SQLite
- Randevu, CRM ve bülten kayıtları: SQLite
- Yedekleme: yalnızca Ubuntu sunucusundaki `backups/` dizini

Uygulama çalışma zamanında GitHub/Vercel API çağrısı yapmaz. Eski GitHub veri kaynağına yönelik tek seferlik taşıma aracı normal istek rotalarından bağımsızdır.
