#!/usr/bin/env bash
set -euo pipefail

ROOT="$(git rev-parse --show-toplevel)"
DATA_ROOT="${IREM_DATA_DIR:-/var/lib/irem-comfort}"

for required in uploads katalog-assets pdf-library private-catalogs db; do
  if [[ ! -d "$DATA_ROOT/$required" ]]; then
    echo "Eksik yerel veri dizini: $DATA_ROOT/$required" >&2
    echo "Önce veri geçişini tamamlayın; hiçbir Git dosyası değiştirilmedi." >&2
    exit 1
  fi
done

cd "$ROOT"
# --cached removes operational data from Git's index only; local working files stay intact.
git rm -r --cached --ignore-unmatch \
  public/uploads \
  public/katalog-assets \
  public/pdf-library \
  public/site_settings.json \
  public/catalog_settings.json \
  public/pdf_library.json

echo "Operasyonel veriler Git indeksinden çıkarıldı; çalışma kopyasındaki dosyalar korunmuştur."
echo "Değişiklikleri gözden geçirip yalnızca kaynak kodunu commit edin."
