#!/bin/sh
# Remakes assets/fonts/web/*.woff2 from the TrueType fonts in @expo-google-fonts (report M12).
# Needs Python with fonttools and brotli:  python3 -m venv .venv && .venv/bin/pip install fonttools brotli
# usage: sh scripts/make-web-fonts.sh [path/to/python]
set -e
PY="${1:-python3}"
cd "$(dirname "$0")/.."
mkdir -p assets/fonts/web
for f in anek-latin/400Regular/AnekLatin_400Regular anek-latin/500Medium/AnekLatin_500Medium \
         anek-latin/600SemiBold/AnekLatin_600SemiBold anek-latin/700Bold/AnekLatin_700Bold \
         eczar/600SemiBold/Eczar_600SemiBold eczar/700Bold/Eczar_700Bold; do
  name=$(basename "$f")
  "$PY" -c "from fontTools.ttLib import TTFont; t = TTFont('node_modules/@expo-google-fonts/$f.ttf'); t.flavor = 'woff2'; t.save('assets/fonts/web/$name.woff2')"
  echo "$name.woff2"
done
