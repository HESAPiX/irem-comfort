# Özel kataloglar — yerel ve şifreli depolama

Özel katalog grupları ve PDF metaverileri SQLite'ta tutulur. PDF içerikleri Ubuntu sunucusundaki `/var/lib/irem-comfort/private-catalogs` dizinine AES-256-GCM ile şifrelenmiş parçalar halinde yazılır.

Çalışma zamanı GitHub veya Vercel kullanmaz. Yeni özel katalog oluşturmak, paylaşmak, devre dışı bırakmak veya PDF yüklemek için GitHub token'ı gerekmez.

Gerekli anahtar: `PRIVATE_CATALOG_ENCRYPTION_KEY` — Base64 biçiminde tam 32 bayt. Anahtar `.env` içinde tutulur ve Git'e eklenmez. Anahtar kaybolursa şifreli özel katalog dosyaları çözülemez.

Eski sürümden bir defalık katalog aktarımı gerekiyorsa `LOCAL-MIGRATION.md` içindeki geçiş notlarını izleyin. Eski veri kaynağına normal çalışma sırasında erişilmez.
