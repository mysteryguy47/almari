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

# Eczar's Devanagari and Greek are four fifths of its file, and most screens show only English.
# The web loads this Latin part first (16 KB instead of 80) and the whole font only for text that
# needs it (re-test N30). Everything Eczar has outside LATIN must be in MORE_RANGE in
# src/lib/app-fonts.web.ts; the check below fails if a character falls in neither.
LATIN='U+0000-02FF,U+0300-036F,U+2000-200B,U+200E-206F,U+2070-209F,U+20A0-20CF,U+2100-214F,U+2190-21FF,U+2200-22FF,U+25CA'
MORE='U+0370-03FF,U+0900-097F,U+1F00-1FFF,U+200C-200D,U+25CC,U+534D,U+A8E0-A8FF'
for f in eczar/600SemiBold/Eczar_600SemiBold eczar/700Bold/Eczar_700Bold; do
  name=$(basename "$f")
  "$PY" -m fontTools.subset "node_modules/@expo-google-fonts/$f.ttf" --unicodes="$LATIN" \
    --layout-features='*' --flavor=woff2 --output-file="assets/fonts/web/$name.latin.woff2"
  "$PY" - "node_modules/@expo-google-fonts/$f.ttf" "$LATIN,$MORE" <<'EOF'
import sys
from fontTools.ttLib import TTFont
covered = set()
for part in sys.argv[2].split(','):
    a, _, b = part.replace('U+', '').partition('-')
    covered.update(range(int(a, 16), int(b or a, 16) + 1))
missing = sorted(c for c in TTFont(sys.argv[1]).getBestCmap() if c not in covered)
if missing:
    sys.exit('Not in LATIN or MORE: ' + ', '.join('U+%04X' % c for c in missing))
EOF
  echo "$name.latin.woff2"
done
