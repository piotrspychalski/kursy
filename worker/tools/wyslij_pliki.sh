#!/bin/sh
# Wgrywa obrazki i załączniki zamkniętych lekcji (lista z tools/tresc.cjs) do KV DOSTEP pod kluczami
# plik:<slug>/img|pliki/<nazwa>, jednym poleceniem zbiorczym (wrangler kv bulk put, wartości base64).
# Tylko nowe i zmienione pliki: skróty SHA-256 wgranych plików są w KV pod kluczem „pliki-manifest”
# (darmowy plan Cloudflare: 1000 zapisów KV dziennie, a kursy mają kilkaset plików).
# Użycie: sh tools/wyslij_pliki.sh            (produkcja; wymaga wrangler login albo CLOUDFLARE_API_TOKEN)
#         sh tools/wyslij_pliki.sh --local    (lokalne KV dla `wrangler dev`)
#         WSZYSTKIE=1 sh tools/wyslij_pliki.sh (wgraj wszystko, np. po ręcznym czyszczeniu KV)
set -e
cd "$(dirname "$0")/.."
node tools/tresc.cjs
GDZIE="${1:---remote}"
KAT="$(mktemp -d "${TMPDIR:-/tmp}/kursy-pliki.XXXXXX")"
trap 'rm -rf "$KAT"' EXIT
# Manifest z poprzedniego wgrania (brak klucza = pusty; błąd odczytu przerywa, żeby nie wgrać wszystkiego przez pomyłkę)
if [ "${WSZYSTKIE:-}" = "1" ]; then echo '{}' > "$KAT/stary.json"
elif ! npx --yes wrangler@4 kv key get --binding DOSTEP pliki-manifest $GDZIE --text > "$KAT/stary.json" 2> "$KAT/blad.txt"; then
  if grep -qi "not found" "$KAT/blad.txt"; then echo '{}' > "$KAT/stary.json"; else cat "$KAT/blad.txt"; exit 1; fi
fi
node -e '
const fs = require("fs"), crypto = require("crypto"), [stary, paczka, nowy] = process.argv.slice(1);
let m = {}; try { m = JSON.parse(fs.readFileSync(stary, "utf8") || "{}"); } catch (e) { m = {}; }
const wiersze = fs.readFileSync("src/pliki.txt", "utf8").split("\n").filter(Boolean).map(w => w.split("\t"));
const man = {}, do_wgrania = [];
for (const [p, k] of wiersze) {
  const b = fs.readFileSync(p), h = crypto.createHash("sha256").update(b).digest("hex");
  man[k] = h;
  if (m[k] !== h) do_wgrania.push({ key: "plik:" + k, value: b.toString("base64"), base64: true });
}
fs.writeFileSync(paczka, JSON.stringify(do_wgrania));
fs.writeFileSync(nowy, JSON.stringify(man));
console.log(`plików: ${wiersze.length}, do wgrania: ${do_wgrania.length}`);
if (!do_wgrania.length && JSON.stringify(m) === JSON.stringify(man)) process.exit(3);
' "$KAT/stary.json" "$KAT/paczka.json" "$KAT/nowy.json" || { [ $? -eq 3 ] && echo "KV aktualne, nic do wgrania." && exit 0; exit 1; }
if [ "$(cat "$KAT/paczka.json")" != "[]" ]; then npx --yes wrangler@4 kv bulk put --binding DOSTEP "$KAT/paczka.json" $GDZIE; fi
# Manifest dopiero po udanym wgraniu plików
npx --yes wrangler@4 kv key put --binding DOSTEP pliki-manifest --path "$KAT/nowy.json" $GDZIE
