#!/bin/sh
# Obrazy podglądu linków (og:image, 1200×630) do src/publiczne/. Wymaga Google Chrome. Użycie: sh tools/og/generuj.sh
set -e
cd "$(dirname "$0")"
CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
zrob() { # plik etykieta tytuł opis
  sed -e "s|%ETYK%|$2|" -e "s|%TYTUL%|$3|" -e "s|%OPIS%|$4|" szablon.html > _tmp.html
  "$CHROME" --headless=new --disable-gpu --hide-scrollbars --force-device-scale-factor=1 --virtual-time-budget=4000 \
    --window-size=1200,630 --screenshot="$PWD/../../src/publiczne/$1" "file://$PWD/_tmp.html" 2>/dev/null
  rm _tmp.html
}
zrob og-dom.png "houseofebm.com" "Kursy EBM, doradztwo naukowe i granty" "Kursy on-line z pracy naukowej, pomoc w badaniach i wnioski do Horizon Europe i ABM."
zrob og-kursy.png "Kursy on-line" "Medycyna oparta na faktach i praca naukowa" "EBM 001, 101, 201, 302 i kursy o AI: krótkie lekcje wideo, teksty i quizy."
zrob og-courses.png "Online courses" "Evidence-based medicine and research methods" "EBM 001, 101 and 201 in English: lessons, figures and quizzes."
