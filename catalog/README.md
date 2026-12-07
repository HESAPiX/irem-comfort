# Katalog arşivi

Bu katalog arayüzü ana React/Vite uygulamasının `/katalog` yolu altında sunulur. Ayrı Vercel projesi veya katalog alt alan adı gerekmez.

Katalog metaverileri yerel SQLite `catalog_metadata` tablosunda tutulur. PDF ve kapak dosyaları Ubuntu sunucusunun `/var/lib/irem-comfort` altındaki yerel dosya alanlarında saklanır. Özel kataloglar ayrı AES-256-GCM şifreli yerel depolamayı kullanır.

GitHub çalışma zamanı veri deposu değildir; katalog kaydı, dosya yükleme, paylaşım veya okuma sırasında GitHub API çağrısı yapılmaz.
