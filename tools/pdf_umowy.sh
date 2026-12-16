#!/bin/sh
# PDF-y dołączane do e-maila potwierdzenia zakupu (trwały nośnik): Regulamin i wzór formularza odstąpienia,
# po polsku (wiążące) i w tłumaczeniu angielskim (Terms, model withdrawal form).
# Użycie (po zmianie src/strony/regulamin.html lub terms.html): sh tools/pdf_umowy.sh [RRRR-MM-DD]
#   1. buduje stronę do katalogu tymczasowego (TRESC jak w build.js),
#   2. drukuje /regulamin/ i /terms/ oraz sam Załącznik nr 2 (#formularz) obu wersji headless Chrome,
#   3. zapisuje src/publiczne/umowa/regulamin-<data>.pdf, terms-<data>.pdf,
#      formularz-odstapienia.pdf i withdrawal-form.pdf.
# Istniejących plików nie rusza, bo mogły już trafić do kupujących; świadoma podmiana (np. zmieniony formularz): NADPISZ=1.
# Potem: nowe adresy REGULAMIN_PDF (i TERMS_PDF) w worker/wrangler.toml. Starych wersji nie usuwamy.
set -e
cd "$(dirname "$0")/.."
DATA=${1:-$(date +%F)}
CHROME=${CHROME:-"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"}
TMP=$(mktemp -d "${TMPDIR:-/tmp}/pdf-umowy.XXXXXX")
DIST=$TMP/dist ONEDRIVE=/nonexistent node build.js >/dev/null
mkdir -p src/publiczne/umowa
druk() {
  [ -e "src/publiczne/umowa/$2" ] && [ -z "$NADPISZ" ] && { echo "pominięty, już istnieje: $2 (NADPISZ=1 zastępuje)"; return 0; }
  "$CHROME" --headless=new --disable-gpu --no-pdf-header-footer --print-to-pdf="src/publiczne/umowa/$2" "file://$1" 2>/dev/null
}
for para in "regulamin regulamin-$DATA.pdf formularz-odstapienia.pdf" "terms terms-$DATA.pdf withdrawal-form.pdf"; do
  set -- $para
  [ -f "$TMP/dist/$1/index.html" ] || continue
  node -e '
const fs = require("fs"), s = fs.readFileSync(process.argv[1], "utf8");
const i = s.indexOf("<h2 class=\"zal\" id=\"formularz\">"), j = s.indexOf("</main>");
if (i < 0 || j < 0) throw new Error("brak Załącznika nr 2 (#formularz) w " + process.argv[1]);
fs.writeFileSync(process.argv[2], s.slice(0, s.indexOf("<body")) + "<body><main class=\"strona\">" + s.slice(i, j).replace("class=\"zal\" ", "") + "</main></body></html>");
' "$TMP/dist/$1/index.html" "$TMP/$1-formularz.html"
  druk "$TMP/dist/$1/index.html" "$2"
  druk "$TMP/$1-formularz.html" "$3"
done
rm -rf "$TMP"
ls -la src/publiczne/umowa
