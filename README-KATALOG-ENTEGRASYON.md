# Katalog arşivi — yerel sunucu entegrasyonu

Katalog arayüzü ana React/Vite uygulamasının `/katalog` yolu altında çalışır. Katalog metaverileri SQLite `catalog_metadata` tablosunda, PDF kayıtları `pdf_library` tablosunda tutulur. PDF ve kapak dosyaları Ubuntu sunucusunun yerel dosya sistemine yazılır.

Yönetim paneli ve katalog API'leri aynı yerel Express sunucusunu kullanır. GitHub, Vercel veya ayrı katalog bulut projesi kullanılmaz.
