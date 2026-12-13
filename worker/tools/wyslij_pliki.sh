#!/bin/sh
# Wgrywa obrazki i załączniki zamkniętych lekcji (lista z tools/tresc.cjs) do KV DOSTEP pod kluczami
# plik:<slug>/img|pliki/<nazwa>, jednym poleceniem zbiorczym (wrangler kv bulk put, wartości base64).
# Użycie: sh tools/wyslij_pliki.sh            (produkcja; wymaga wrangler login albo CLOUDFLARE_API_TOKEN)
#         sh tools/wyslij_pliki.sh --local    (lokalne KV dla `wrangler dev`)
set -e
cd "$(dirname "$0")/.."
node tools/tresc.cjs
GDZIE="${1:---remote}"
PACZKA="$(mktemp "${TMPDIR:-/tmp}/kursy-pliki.XXXXXX")"
node -e '
const fs = require("fs");
const wiersze = fs.readFileSync("src/pliki.txt", "utf8").split("\n").filter(Boolean).map(w => w.split("\t"));
fs.writeFileSync(process.argv[1], JSON.stringify(wiersze.map(([p, k]) => ({ key: "plik:" + k, value: fs.readFileSync(p).toString("base64"), base64: true }))));
console.log("plików:", wiersze.length);
' "$PACZKA"
npx --yes wrangler@4 kv bulk put --binding DOSTEP "$PACZKA" $GDZIE
rm -f "$PACZKA"
