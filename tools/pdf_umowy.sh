#!/bin/sh
# PDF-y dołączane do e-maila potwierdzenia zakupu (trwały nośnik): Regulamin i wzór formularza odstąpienia.
# Użycie (po zmianie src/strony/regulamin.html): sh tools/pdf_umowy.sh [RRRR-MM-DD]
#   1. buduje stronę do katalogu tymczasowego (TRESC jak w build.js),
#   2. drukuje /regulamin/ i sam Załącznik nr 2 (#formularz) headless Chrome,
#   3. zapisuje src/publiczne/umowa/regulamin-<data>.pdf i formularz-odstapienia.pdf.
# Potem: nowy adres REGULAMIN_PDF w worker/wrangler.toml. Starych wersji Regulaminu nie usuwamy.
set -e
cd "$(dirname "$0")/.."
DATA=${1:-$(date +%F)}
CHROME=${CHROME:-"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"}
TMP=$(mktemp -d "${TMPDIR:-/tmp}/pdf-umowy.XXXXXX")
DIST=$TMP/dist ONEDRIVE=/nonexistent node build.js >/dev/null
node -e '
const fs = require("fs"), s = fs.readFileSync(process.argv[1], "utf8");
const i = s.indexOf("<h2 class=\"zal\" id=\"formularz\">"), j = s.indexOf("</main>");
if (i < 0 || j < 0) throw new Error("brak Załącznika nr 2 (#formularz) w regulaminie");
fs.writeFileSync(process.argv[2], s.slice(0, s.indexOf("<body")) + "<body><main class=\"strona\">" + s.slice(i, j).replace("class=\"zal\" ", "") + "</main></body></html>");
' "$TMP/dist/regulamin/index.html" "$TMP/formularz.html"
mkdir -p src/publiczne/umowa
"$CHROME" --headless=new --disable-gpu --no-pdf-header-footer --print-to-pdf="src/publiczne/umowa/regulamin-$DATA.pdf" "file://$TMP/dist/regulamin/index.html" 2>/dev/null
"$CHROME" --headless=new --disable-gpu --no-pdf-header-footer --print-to-pdf="src/publiczne/umowa/formularz-odstapienia.pdf" "file://$TMP/formularz.html" 2>/dev/null
rm -rf "$TMP"
ls -la src/publiczne/umowa
