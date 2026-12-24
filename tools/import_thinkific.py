"""Import jednego kursu z eksportu Thinkific do content/<slug>/.

Użycie:
  python3 -I tools/import_thinkific.py <folder eksportu> <slug Thinkific> [--jako <slug>] [--tresc] [--onedrive <katalog OneDrive>]

  --jako   slug na nowej stronie, gdy inny niż w Thinkific (np. ebm-302-systematic-reviews-kons --jako ebm-302):
           eksport i mapa-wideo.tsv są czytane pod slugiem Thinkific, a content/, poprawki, zrodla- i "slug"
           w course.json, tak samo jak sprawdzenie produkty.json, dostają nowy. Stare adresy przekierowuje 404.html.

  --tresc  kurs zamknięty (płatny albo po zalogowaniu): zapis do prywatnego repo kursy-tresc (TRESC=…, domyślnie ../kursy-tresc), a nie do
           publicznego content/. Kurs z worker/produkty.json → platne albo logowanie bez --tresc import odrzuca.

<folder eksportu> to „Thinkific export 2026-12-13” (surowe/*.json, kursy/NN slug/obrazy, mapa-wideo.tsv).
Wynik:
  content/<slug>/course.json   program kursu z oczyszczonym HTML lekcji i quizami (publiczne)
  content/<slug>/img/          obrazki lekcji (publiczne), z wymiarami w <img width height>, żeby tekst nie skakał
  content/<slug>/pliki/        załączniki do pobrania (lekcja: "files": [{"name", "file", "size"}])
  media/zrodla-<slug>.json     które pliki z OneDrive są oryginałami wideo (lokalne, w .gitignore)
Ankiety i lekcje live (Zoom) są pomijane. Poprawki ręczne, osobny plik na kurs (każda sesja kursu zmienia tylko swój):
  kurs darmowy: tools/poprawki/<slug>.json      kurs płatny: kursy-tresc/poprawki/<slug>.json
  "title", "summary", "outcomes"   strona kursu
  "video": {"NN-NN": ścieżka}       brakujące oryginały wideo w OneDrive (także wplecione, np. "03-02-w1")
  "ukryj": ["NN-NN", …]             lekcje pominięte w kursie (pozostałe zachowują id, a z nimi postęp i wideo.json)
  "quiz": {"NN-NN": {"4": {"why": "<p>…</p>"}}}   pola pytania quizu (numer od 1; pola: why, prompt)
  "tekst": [[szukaj, zamień], …]    na tytułach, HTML lekcji i quizach (literówki, nieaktualne linki), po "quiz"
  "pliki": {"NN-NN": [plik, …]}     dodatkowe materiały do pobrania: nazwa z zalaczniki/ eksportu, plik obok poprawek albo ścieżka względem
                                    OneDrive (jak "video"), także {"plik": …, "nazwa": "podpis"}
  "lekcje": {"NN-NN": {"type": "text", "title": …, "html": …}}   nadpisanie lekcji z Thinkific (np. „Video” bez filmu
                                    → tekst: bez czasu i bez źródła wideo)
  "lekcje": {"NN-NN": {"duration": 127}}                         sama poprawka długości filmu w sekundach (np. po nagraniu
                                    go od nowa); tylko dla lekcji wideo
  "dodaj": {"NN-NN": {"title": …, "type": "text", "html": …}}     nowa lekcja; rozdział = NN w numeracji Thinkific
                                    (także pusty rozdział, który wtedy zostaje, albo nowy za ostatnim), kolejność wg klucza
     "html": plik .html obok pliku poprawek (np. "ebm-302/05-02.html" → kursy-tresc/poprawki/ebm-302/05-02.html)
             albo sam HTML; przechodzi przez to samo czyszczenie co eksport (p, h2–h4, listy, tabele, strong, em, a);
             obrazki w takim HTML: <img src="ebm-201/claude-panel.png"> = plik względem katalogu poprawek;
             nowy film w tekście: <video class="wplecione" data-media="NN-NN-wN"></video> + źródło w "video"
  "dodaj": {"NN-NN": {"title": …, "type": "quiz", "quiz": [{"prompt", "multi", "choices": [{"text", "ok"}], "why"}]}}
                                    nowy quiz (format jak w course.json; tylko w "dodaj"); lekcja z "dodaj" może zająć
                                    numer pominiętej ankiety z Thinkific
  "zalaczniki": {"NN-NN": {"nazwa.png": źródło}}  podmiana ZAWARTOŚCI załącznika z eksportu (nazwa jak w Thinkific,
                                    np. zamienione AND/NOT): źródło = plik obok pliku poprawek (np. "ebm-101/AND.png"),
                                    ścieżka względem OneDrive albo nazwa innego załącznika z zalaczniki/ (zamiana dwóch:
                                    {"AND.png": "NOT.png", "NOT.png": "AND.png"}); nazwa i podpis zostają z Thinkific
  "rozdzialy": {"NN": "tytuł"}       tytuł rozdziału (wymagany dla nowego rozdziału za ostatnim z Thinkific)
  "alt": {"plik.png": "opis"}        tekst alternatywny obrazka z img/, gdy w Thinkific go nie ma
Poprawiony obrazek: plik <slug>/obrazki/<nazwa jak w img/> obok pliku poprawek zastępuje obrazek z eksportu.
Linki w treści do plików na serwerze Thinkific (files.cdn.thinkific.com, zginą po jego wyłączeniu) import przepina na
kopię w materiałach lekcji, jeśli plik o tej nazwie jest w "pliki" lekcji albo w zalaczniki/; inaczej ostrzeżenie.
Wpis bez trafienia (para, lekcja, pytanie) daje ostrzeżenie. Ręcznych zmian w course.json import nie zachowuje,
więc każda poprawka treści idzie do pliku poprawek.
"""
import base64
import glob
import html
import json
import os
import re
import shutil
import sys
import urllib.parse
from html.parser import HTMLParser

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
args = sys.argv[1:]
if len(args) < 2 or args[0].startswith("-"):
    sys.exit(__doc__)
EXP, ZRODLO = args[0], args[1]          # ZRODLO: slug w eksporcie Thinkific; SLUG: slug na nowej stronie
SLUG = args[args.index("--jako") + 1] if "--jako" in args else ZRODLO
if not re.fullmatch(r"[a-z0-9][a-z0-9-]*", SLUG):
    sys.exit(f"import: zły slug „{SLUG}” (małe litery, cyfry i myślniki)")
ONEDRIVE = args[args.index("--onedrive") + 1] if "--onedrive" in args else os.path.expanduser("~/Library/CloudStorage/OneDrive-Personal")

raw = json.load(open(glob.glob(os.path.join(EXP, "surowe", "*.json"))[0], encoding="utf-8"))
course = next((c for c in raw["courses"] if c["slug"] == ZRODLO), None)
cdir = next((d for d in glob.glob(os.path.join(EXP, "kursy", "*")) if d.endswith(" " + ZRODLO)), None)
if not course or not cdir:
    sys.exit(f"import: w eksporcie nie ma kursu „{ZRODLO}” (slugi: {', '.join(sorted(c['slug'] for c in raw['courses']))})")
TRESC = "--tresc" in args
CEL = (os.environ.get("TRESC") or os.path.join(os.path.dirname(ROOT), "kursy-tresc")) if TRESC else ROOT
if TRESC and not os.path.isdir(CEL):
    sys.exit(f"import: brak katalogu prywatnego repo {CEL} (TRESC=…)")
_prod = os.path.abspath(os.environ.get("PRODUKTY") or os.path.join(ROOT, "worker", "produkty.json"))  # jak w build.js
_zamk = json.load(open(_prod, encoding="utf-8")) if os.path.exists(_prod) else {}
if not TRESC and SLUG in _zamk.get("platne", []) + _zamk.get("logowanie", []):
    _jak = "płatny" if SLUG in _zamk.get("platne", []) else "dostępny po zalogowaniu"
    sys.exit(f"import: {SLUG} jest {_jak} ({os.path.relpath(_prod, ROOT)}), jego treść nie może trafić do publicznego content/; użyj --tresc")
POPRAWKI = os.path.join(CEL, "poprawki", SLUG + ".json") if TRESC else os.path.join(ROOT, "tools", "poprawki", SLUG + ".json")
fixes = json.load(open(POPRAWKI, encoding="utf-8")) if os.path.exists(POPRAWKI) else {}

OUT = os.path.join(CEL, "content", SLUG)
IMG = os.path.join(OUT, "img")
PLIKI = os.path.join(OUT, "pliki")
shutil.rmtree(IMG, ignore_errors=True)
shutil.rmtree(PLIKI, ignore_errors=True)
os.makedirs(IMG, exist_ok=True)


def slugify(s, n=60):
    s = s.lower().translate(str.maketrans("ąćęłńóśźż", "acelnoszz"))
    s = re.sub(r"[^a-z0-9]+", "-", s).strip("-")
    return s[:n].strip("-") or "x"


# --- obrazki: eksport zapisał je jako „<klucz> - <nazwa z URL>” w kursy/NN slug/obrazy/
img_files = {}
for f in glob.glob(os.path.join(cdir, "obrazy", "*")):
    m = re.match(r"^(\d\d-\d\d) \S+ - (.*)$", os.path.basename(f))
    if m:
        img_files.setdefault(m.group(1), {})[m.group(2)] = f
used_names = set()
OBRAZKI = os.path.join(os.path.dirname(POPRAWKI), SLUG, "obrazki")   # obrazki poprawione ręcznie, pod nazwą z img/


def local_image(key, url):
    base = os.path.basename(urllib.parse.urlparse(url).path) or "img"
    cand = img_files.get(key, {})
    src = cand.get(base) or next((v for k, v in cand.items() if base.startswith(k) and len(k) >= 20), None)
    if not src and "://" not in url and not url.startswith("/"):      # obrazek lekcji z "dodaj": plik obok poprawek
        c = os.path.normpath(os.path.join(os.path.dirname(POPRAWKI), urllib.parse.unquote(url)))
        if c.startswith(os.path.dirname(POPRAWKI) + os.sep) and os.path.isfile(c):
            src = c
    if not src:
        return None
    stem, ext = os.path.splitext(urllib.parse.unquote(base))
    name = f"{key}-{slugify(stem, 40)}{ext.lower()}"
    i = 2
    while name in used_names:
        name = f"{key}-{slugify(stem, 40)}-{i}{ext.lower()}"
        i += 1
    used_names.add(name)
    poprawiony = os.path.join(OBRAZKI, name)
    shutil.copyfile(poprawiony if os.path.isfile(poprawiony) else src, os.path.join(IMG, name))
    return name


def img_size(path):
    """Wymiary PNG/JPEG/GIF/WebP z nagłówka pliku (bez zależności); None, gdy format nieznany."""
    import struct
    with open(path, "rb") as f:
        b = f.read(64)
        if b[:8] == b"\x89PNG\r\n\x1a\n":
            return struct.unpack(">II", b[16:24])
        if b[:6] in (b"GIF87a", b"GIF89a"):
            return struct.unpack("<HH", b[6:10])
        if b[:4] == b"RIFF" and b[8:12] == b"WEBP":
            if b[12:16] == b"VP8X":
                return (int.from_bytes(b[24:27], "little") + 1, int.from_bytes(b[27:30], "little") + 1)
            if b[12:16] == b"VP8 ":
                w, h = struct.unpack("<HH", b[26:30])
                return (w & 0x3FFF, h & 0x3FFF)
            if b[12:16] == b"VP8L":
                v = int.from_bytes(b[21:25], "little")
                return ((v & 0x3FFF) + 1, ((v >> 14) & 0x3FFF) + 1)
            return None
        if b[:2] == b"\xff\xd8":
            f.seek(2)
            while True:
                m = f.read(2)
                if len(m) < 2 or m[0] != 0xFF:
                    return None
                if m[1] in (0xD8, 0x01) or 0xD0 <= m[1] <= 0xD7:
                    continue
                n = struct.unpack(">H", f.read(2))[0]
                if 0xC0 <= m[1] <= 0xCF and m[1] not in (0xC4, 0xC8, 0xCC):
                    h, w = struct.unpack(">xHH", f.read(5))
                    return (w, h)
                f.seek(n - 2, 1)
    return None


# Podmiana zawartości załącznika z eksportu (poprawki → "zalaczniki"); źródła czytane przed kopiowaniem, więc zamiana
# dwóch plików miejscami działa
PODMIEN = fixes.get("zalaczniki", {})
UZYTE_PODMIANY = set()


def zrodlo_podmiany(wpis):
    for c in (os.path.join(os.path.dirname(POPRAWKI), wpis), os.path.join(ONEDRIVE, wpis) if "/" in wpis else None):
        if c and os.path.isfile(c):
            return c
    return None if "/" in wpis else w_zalacznikach(wpis)


# --- załączniki: eksport zapisał je jako „<klucz> <slug lekcji> - <nazwa pliku>” w kursy/NN slug/zalaczniki/
def attachments(key, data, report):
    files = data.get("download_files") or (data.get("lesson") or {}).get("download_files") or (data.get("html_item") or {}).get("download_files") or []
    out = []
    for f in files:
        name = f.get("file_name") or ""
        cand = glob.glob(os.path.join(cdir, "zalaczniki", f"{key} * - {glob.escape(name)}"))
        if not cand:
            report["dropped"].append(f"{key}: brak załącznika {name}")
            continue
        zrodlo = cand[0]
        if name in PODMIEN.get(key, {}):
            UZYTE_PODMIANY.add((key, name))
            zrodlo = zrodlo_podmiany(PODMIEN[key][name])
            if not zrodlo:
                report["dropped"].append(f"{key}: zalaczniki: nie ma {PODMIEN[key][name]} (dla {name}); zostaje plik z eksportu")
                zrodlo = cand[0]
        stem, ext = os.path.splitext(name)
        dst = f"{key}-{slugify(stem, 40)}{ext.lower()}"
        os.makedirs(PLIKI, exist_ok=True)
        shutil.copyfile(zrodlo, os.path.join(PLIKI, dst))
        label = (f.get("label") or stem).strip()
        if label.lower().endswith(ext.lower()):
            label = label[: -len(ext)]
        out.append({"name": label, "file": dst, "size": os.path.getsize(os.path.join(PLIKI, dst)), "_oryginal": name})
    return out


def skopiuj_plik(key, zrodlo, nazwa, podpis=None):
    stem, ext = os.path.splitext(nazwa)
    dst = f"{key}-{slugify(stem, 40)}{ext.lower()}"
    os.makedirs(PLIKI, exist_ok=True)
    shutil.copyfile(zrodlo, os.path.join(PLIKI, dst))
    return {"name": (podpis or stem).strip(), "file": dst, "size": os.path.getsize(os.path.join(PLIKI, dst)), "_oryginal": nazwa}


def w_zalacznikach(nazwa):
    cand = [os.path.join(cdir, "zalaczniki", nazwa)] + glob.glob(os.path.join(cdir, "zalaczniki", f"* - {glob.escape(nazwa)}"))
    return next((c for c in cand if os.path.isfile(c)), None)


def pliki_z_poprawek(key, report):
    out = []
    for wpis in fixes.get("pliki", {}).get(key, []):
        plik, podpis = (wpis.get("plik", ""), wpis.get("nazwa")) if isinstance(wpis, dict) else (wpis, None)
        zrodlo = zrodlo_podmiany(plik)      # najpierw plik obok poprawek, potem OneDrive albo zalaczniki/
        if not zrodlo or not os.path.isfile(zrodlo):
            report["dropped"].append(f"{key}: pliki: nie ma {plik}")
            continue
        out.append(skopiuj_plik(key, zrodlo, os.path.basename(plik), podpis))
    return out


def lokalne_pliki(key, h, files, report):
    """Linki do plików na serwerze Thinkific → kopia w materiałach lekcji (data-plik: odtwarzacz podstawia adres podpisany)."""
    def zamien(m):
        nazwa = html.unescape(m.group(2))
        f = next((f for f in files if f["_oryginal"] == nazwa), None)
        if not f:
            zrodlo = w_zalacznikach(nazwa)
            if zrodlo:
                f = skopiuj_plik(key, zrodlo, nazwa)
                files.append(f)
        if not f:
            report["dropped"].append(f"{key}: link do pliku na serwerze Thinkific bez kopii: {nazwa} (dodaj w poprawkach → \"pliki\")")
            return m.group(1) + ">"
        return f'<a href="pliki/{SLUG}/{html.escape(f["file"])}" data-plik="{html.escape(f["file"])}" download>'
    return re.sub(r'(<a href="[^"]*" target="_blank" rel="noopener") data-thinkific="([^"]*)">', zamien, h)


# --- czyszczenie HTML z edytora Froala
ALLOWED = {"p", "br", "strong", "em", "u", "ul", "ol", "li", "a", "img", "table", "thead", "tbody", "tr", "td", "th",
           "h2", "h3", "h4", "hr", "blockquote", "sup", "sub"}
RENAME = {"b": "strong", "i": "em", "h1": "h2"}
VOID = {"br", "img", "hr"}


class Clean(HTMLParser):
    def __init__(self, key, report):
        super().__init__(convert_charrefs=True)
        self.key, self.report = key, report
        self.out, self.stack, self.inline_videos = [], [], 0
        self.skip = 0

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        cls = a.get("class", "") or ""
        if self.skip:
            return
        if tag in ("script", "style"):  # bez treści skryptu/stylu w tekście (HTML z eksportu i z plików poprawek)
            self.skip = tag
            return
        if tag == "video":              # wstawka z poprawek: <video class="wplecione" data-media="NN-NN-wN">, źródło w "video"
            vid = a.get("data-media") or ""
            if "wplecione" in cls and vid.startswith(self.key + "-w") and re.fullmatch(r"\d\d-\d\d-w\d+", vid):
                self.out.append(f'<video class="wplecione" data-media="{vid}"></video>')
                self.report["inline"].append((vid, "z poprawek"))
            else:
                self.report["dropped"].append(f"{self.key}: <video> bez class=\"wplecione\" i data-media=\"{self.key}-wN\" ({vid or 'brak'})")
            self.skip = "video"
            return
        if tag == "iframe":
            if "videoproxy" in cls or "/play/" in (a.get("src") or ""):
                self.inline_videos += 1
                vid = f"{self.key}-w{self.inline_videos}"
                self.out.append(f'<video class="wplecione" data-media="{vid}"></video>')
                self.report["inline"].append((vid, a.get("title", "")))
            else:
                self.report["dropped"].append(f"{self.key}: iframe {a.get('src', '')[:60]}")
            self.skip = "iframe"
            return
        if "fr-inner" in cls:          # podpis pod obrazkiem
            self.out.append('<span class="podpis">')
            self.stack.append(("span", True))
            return
        if tag == "pre" and "kopiuj" in cls.split():   # tekst do skopiowania: ramkę z przyciskiem dodaje odtwarzacz
            self.out.append('<pre class="kopiuj">')
            self.stack.append(("pre", True))
            return
        tag = RENAME.get(tag, tag)
        if tag not in ALLOWED:
            self.stack.append((tag, False))
            return
        attr = ""
        if tag == "a":
            href = (a.get("href") or "").strip()
            m = re.match(r"https?://courses\.houseofebm\.com/courses/([\w-]+)", href)
            if m:
                href = f"#/{m.group(1)}"
            plik_tk = re.match(r"https?://[\w.-]*thinkific\.com/(?:[^\s\"]*/)?file_uploads/[^\s\"]*/([^/?#\s\"]+)", href)
            if plik_tk:                 # plik na serwerze Thinkific: przepina go lokalne_pliki() po załącznikach lekcji
                attr = f' href="{html.escape(href)}" target="_blank" rel="noopener" data-thinkific="{html.escape(urllib.parse.unquote(plik_tk.group(1)))}"'
            elif href.startswith(("http://", "https://")):
                attr = f' href="{html.escape(href)}" target="_blank" rel="noopener"'
            elif href.startswith(("#", "mailto:")):
                attr = f' href="{html.escape(href)}"'
            else:                       # <a> bez adresu (kotwice z edytora): zostaje sam tekst
                self.stack.append((tag, False))
                return
        elif tag == "img":
            name = local_image(self.key, a.get("src", ""))
            if not name:
                self.report["dropped"].append(f"{self.key}: brak obrazka {a.get('src', '')[:60]}")
                return
            side = "prawo" if "fr-fir" in cls else "lewo" if "fr-fil" in cls else ""
            style = a.get("style", "") or ""
            if not side and re.search(r"margin[^;]*auto", style) and "text-align: right" in style:
                side = "prawo"
            alt = a.get("alt") or fixes.get("alt", {}).get(name, "")
            wh = img_size(os.path.join(IMG, name))
            attr = f' src="img/{name}" alt="{html.escape(alt)}"' + (f' width="{wh[0]}" height="{wh[1]}"' if wh else "") + ' loading="lazy"' + (f' class="{side}"' if side else "")
        elif tag in ("td", "th") and a.get("colspan"):
            attr = f' colspan="{int(a["colspan"])}"'
        self.out.append(f"<{tag}{attr}>")
        if tag not in VOID:
            self.stack.append((tag, True))

    def handle_endtag(self, tag):
        if self.skip:
            if tag == self.skip:
                self.skip = 0
            return
        tag = RENAME.get(tag, tag)
        for i in range(len(self.stack) - 1, -1, -1):
            t, kept = self.stack[i]
            if t == tag:
                self.stack.pop(i)
                if kept:
                    self.out.append(f"</{t}>")
                return

    def handle_data(self, data):
        if not self.skip:
            self.out.append(html.escape(data, quote=False))


def clean_html(h, key, report):
    p = Clean(key, report)
    p.feed(h or "")
    s = "".join(p.out)
    s = s.replace("\xa0", " ")
    s = re.sub(r"(\s*<br>\s*)+(</(?:li|p|td|th)>)", r"\2", s)       # <br> przed końcem akapitu/punktu
    s = re.sub(r"(<(?:li|p|td|th)>)(\s*<br>\s*)+", r"\1", s)
    s = re.sub(r"<p>\s*</p>|<strong>\s*</strong>|<em>\s*</em>|<u>\s*</u>", "", s)
    s = re.sub(r"<p>\s*</p>", "", s)
    s = re.sub(r"<pre.*?</pre>|[ \t]{2,}", lambda m: m[0] if m[0].startswith("<") else " ", s, flags=re.S)  # w ramce „Kopiuj” wcięcia zostają
    s = s.replace("<table>", '<div class="tabela"><table>').replace("</table>", "</table></div>")  # przewijanie na telefonie
    return s.strip()


def credited(c):
    try:
        return "true" in base64.b64decode(c).decode("utf-8", "ignore")
    except Exception:
        return False


def text_only(h):
    return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", h or ""))).strip()


# --- kurs
info = course["raw"]["course"]
chapters = sorted(course["raw"]["chapters"], key=lambda c: c.get("position", 0))
contents = {c["id"]: c for c in course["raw"]["contents"]}
items = course["items"]
report = {"inline": [], "dropped": [], "skipped": []}
mapa = {}
for line in open(os.path.join(EXP, "mapa-wideo.tsv"), encoding="utf-8").read().splitlines()[1:]:
    k, key, name, d, path, pd, status = line.split("\t")
    if k == ZRODLO:
        mapa[key.split(" ")[0]] = {"path": path, "status": status}

ukryj = set(fixes.get("ukryj", []))   # klucze NN-NN lekcji, które nie trafiają do kursu (pozostałe zachowują id)
znane = set()
ankiety = set()     # ankiety i lekcje live z Thinkific: pomijane, ich miejsce może zająć lekcja z "dodaj"
out = {"slug": SLUG, "title": fixes.get("title", info["name"]), "lang": fixes.get("lang", "pl"),
       "summary": fixes.get("summary", ""), "outcomes": fixes.get("outcomes", []), "chapters": []}
sources = {}
NADPISZ, DODAJ, ROZDZIALY = fixes.get("lekcje", {}), fixes.get("dodaj", {}), fixes.get("rozdzialy", {})
KAT_POPRAWEK = os.path.dirname(os.path.abspath(POPRAWKI))
TYPY_POPRAWEK = ("text", "video")


def html_z_poprawki(key, wartosc, report):
    """"html" w "lekcje"/"dodaj": plik .html obok pliku poprawek albo sam HTML; zawsze przez clean_html."""
    if wartosc.strip().lower().endswith(".html") and "<" not in wartosc:
        sciezka = os.path.normpath(os.path.join(KAT_POPRAWEK, wartosc))
        if not sciezka.startswith(KAT_POPRAWEK + os.sep) or not os.path.isfile(sciezka):
            report["dropped"].append(f"{key}: nie ma pliku {wartosc} (obok {os.path.relpath(POPRAWKI, ROOT)})")
            return None
        wartosc = open(sciezka, encoding="utf-8").read()
    return clean_html(wartosc, key, report)


def quiz_z_poprawki(key, wpis, les, report):
    """Nowy quiz z "dodaj": pytania w formacie course.json, HTML przez clean_html."""
    if les.get("type") not in ("text", "quiz") or key in NADPISZ or wpis.get("type", "quiz") != "quiz":
        report["dropped"].append(f"{key}: quiz tylko jako nowa lekcja w \"dodaj\" (type: quiz)")
        return les
    for pole in ("html", "duration"):
        if pole in wpis:
            report["dropped"].append(f"{key}: quiz bez pola {pole}")
    qs = []
    for nr, q in enumerate(wpis.get("quiz") or [], 1):
        cs = q.get("choices") if isinstance(q, dict) else None
        if not isinstance(q, dict) or not q.get("prompt") or not isinstance(cs, list) or len(cs) < 2 \
                or not all(isinstance(c, dict) and c.get("text") and isinstance(c.get("ok"), bool) for c in cs) \
                or not any(c["ok"] for c in cs):
            report["dropped"].append(f"{key}: quiz, pytanie {nr}: zły format (prompt, choices ≥ 2 z text i ok, ≥ 1 ok)")
            continue
        multi = q.get("multi", sum(c["ok"] for c in cs) > 1)
        if not isinstance(multi, bool) or (not multi and sum(c["ok"] for c in cs) != 1):
            report["dropped"].append(f"{key}: quiz, pytanie {nr}: multi false wymaga dokładnie jednej poprawnej")
            continue
        qs.append({"prompt": clean_html(q["prompt"], key, report), "multi": multi,
                   "choices": [{"text": clean_html(c["text"], key, report), "ok": c["ok"]} for c in cs],
                   "why": clean_html(q.get("why") or "", key, report)})
    if not qs:
        report["dropped"].append(f"{key}: quiz bez pytań")
        return les
    les["type"] = "quiz"
    les.pop("html", None)
    les["quiz"] = qs
    if wpis.get("title"):
        les["title"] = wpis["title"].strip()
    return les


def lekcja_z_poprawki(key, wpis, les, report):
    for pole in sorted(set(wpis) - {"type", "title", "html", "duration", "quiz"}):
        report["dropped"].append(f"{key}: nieznane pole {pole} (są: type, title, html, duration, quiz)")
    typ = wpis.get("type", les.get("type"))
    if typ == "quiz" or "quiz" in wpis:
        return quiz_z_poprawki(key, wpis, les, report)
    if typ not in TYPY_POPRAWEK and typ != les.get("type"):
        report["dropped"].append(f"{key}: typ {typ} (w poprawkach: {', '.join(TYPY_POPRAWEK)})")
        typ = les.get("type")
    if typ != "video":                  # np. „Video” w Thinkific bez filmu → lekcja tekstowa
        les.pop("duration", None)
        sources.pop(key, None)
        if f"{key}: brak oryginału wideo" in report["dropped"]:
            report["dropped"].remove(f"{key}: brak oryginału wideo")
    elif key not in sources and les.get("type") != "video":     # nowa lekcja wideo albo zmiana typu na wideo
        if fixes.get("video", {}).get(key):
            sources[key] = fixes["video"][key]
        else:
            report["dropped"].append(f"{key}: brak oryginału wideo (dodaj w \"video\")")
    les["type"] = typ
    if "duration" in wpis:              # np. film nagrany od nowa: długość w Thinkific jest już nieaktualna
        d = wpis["duration"]
        if typ != "video":
            report["dropped"].append(f"{key}: duration tylko dla lekcji wideo")
        elif isinstance(d, bool) or not isinstance(d, int) or d <= 0:
            report["dropped"].append(f"{key}: duration {d!r} (liczba sekund > 0)")
        else:
            les["duration"] = d
    if wpis.get("title"):
        les["title"] = wpis["title"].strip()
    if "html" in wpis:                  # nowy HTML zastępuje stary razem z jego wstawkami wideo
        report["inline"][:] = [x for x in report["inline"] if not x[0].startswith(key + "-w")]
        h = html_z_poprawki(key, wpis["html"], report)
        if h is not None:
            les["html"] = h
    return les


for key in sorted(set(DODAJ) | set(NADPISZ)):
    if not re.fullmatch(r"\d\d-\d\d", key):
        report["dropped"].append(f"lekcje/dodaj: zły klucz {key} (NN-NN)")
ile_rozdz = max([len(chapters)] + [int(k[:2]) for k in DODAJ if re.fullmatch(r"\d\d-\d\d", k)])
for chi in range(1, ile_rozdz + 1):
    ch = chapters[chi - 1] if chi <= len(chapters) else {"name": "", "id": None, "content_ids": []}
    ids = ch.get("content_ids") or [c["id"] for c in contents.values() if c["chapter_id"] == ch["id"]]
    lessons = []
    for ii, it in enumerate(sorted((contents[i] for i in ids if i in contents), key=lambda c: c["position"]), 1):
        key = f"{chi:02d}-{ii:02d}"
        znane.add(key)
        typ = it["contentable_type"]
        if key in ukryj:            # przed obrazkami, załącznikami i wideo: z ukrytej lekcji nic nie jest kopiowane
            report["skipped"].append(f"{key} {it['name']} (ukryta w poprawkach)")
            continue
        data = (items.get(str(it["id"])) or {}).get("data") or {}
        if typ in ("Survey", "LiveLesson"):
            ankiety.add(key)
            report["skipped"].append(f"{key} {it['name']} ({typ})")
            continue
        les = {"id": key, "title": it["name"].strip(), "type": {"Lesson": "video", "HtmlItem": "text", "Quiz": "quiz"}.get(typ, typ)}
        if it.get("is_free_trial"):
            les["preview"] = True
        if typ == "Lesson":
            les["duration"] = (it.get("meta_data") or {}).get("duration_in_seconds")
            body = (data.get("lesson") or {}).get("html_text")
            fix = fixes.get("video", {}).get(key)
            src = fix or (mapa.get(key) or {}).get("path")
            if src:
                sources[key] = src
            else:
                report["dropped"].append(f"{key}: brak oryginału wideo")
        elif typ == "HtmlItem":
            body = (data.get("html_item") or {}).get("html_text")
        elif typ == "Quiz":
            body = None
            choices = data.get("choices") or []
            qs = []
            for q in sorted(data.get("questions") or [], key=lambda q: q.get("position", 0)):
                cs = sorted([c for c in choices if c["question_id"] == q["id"]], key=lambda c: c.get("position", 0))
                qs.append({"prompt": clean_html(q.get("prompt"), key, report),
                           "multi": q.get("display_type") == "checkbox" or sum(credited(c.get("credited", "")) for c in cs) > 1,
                           "choices": [{"text": clean_html(c.get("text"), key, report), "ok": credited(c.get("credited", ""))} for c in cs],
                           "why": clean_html(q.get("text_explanation"), key, report)})
            les["quiz"] = qs
        if body and text_only(body):
            les["html"] = clean_html(body, key, report)
        if key in NADPISZ:
            lekcja_z_poprawki(key, NADPISZ[key], les, report)
        files = attachments(key, data, report) + pliki_z_poprawek(key, report)
        if les.get("html"):
            les["html"] = lokalne_pliki(key, les["html"], files, report)
        for q in les.get("quiz") or []:
            for pole in ("prompt", "why"):
                q[pole] = lokalne_pliki(key, q[pole], files, report)
        for f in files:
            f.pop("_oryginal", None)
        if files:
            les["files"] = files
        lessons.append(les)
    for key in sorted(k for k in DODAJ if k.startswith(f"{chi:02d}-")):   # nowe lekcje z poprawek
        if key in znane and key not in ankiety:
            report["dropped"].append(f"dodaj: {key} już jest w Thinkific (zmień ją w \"lekcje\")")
            continue
        znane.add(key)
        if not DODAJ[key].get("title"):
            report["dropped"].append(f"dodaj: {key} bez tytułu")
            continue
        les = lekcja_z_poprawki(key, DODAJ[key], {"id": key, "type": "text"}, report)
        files = pliki_z_poprawek(key, report)
        if les.get("html"):
            les["html"] = lokalne_pliki(key, les["html"], files, report)
        for f in files:
            f.pop("_oryginal", None)
        if files:
            les["files"] = files
        lessons.append({"id": les.pop("id"), "title": les.pop("title"), **les})
    lessons.sort(key=lambda l: l["id"])
    tytul = (ROZDZIALY.get(f"{chi:02d}") or ch["name"]).strip()
    if lessons and not tytul:
        report["dropped"].append(f"rozdział {chi:02d}: nowy rozdział bez tytułu (dodaj w \"rozdzialy\")")
        continue
    if lessons:
        out["chapters"].append({"title": tytul, "lessons": lessons})

for nr in sorted(ROZDZIALY):
    if not re.fullmatch(r"\d\d", nr) or not 1 <= int(nr) <= ile_rozdz:
        report["dropped"].append(f"rozdzialy: nie ma rozdziału {nr}")
for key in sorted(set(NADPISZ) - znane):
    report["dropped"].append(f"lekcje: nie ma lekcji {key} (nową dodaj w \"dodaj\")")

# Wplecione filmy: tylko te, które są w końcowym HTML (lekcja nadpisana w "lekcje" gubi wstawki z eksportu)
w_html = set()
for ch in out["chapters"]:
    for l in ch["lessons"]:
        for h in [l.get("html") or ""] + [q.get(p) or "" for q in l.get("quiz") or [] for p in ("prompt", "why")]:
            w_html |= set(re.findall(r'data-media="([^"]+)"', h))
widziane = set()
for vid, title in list(report["inline"]):
    if vid not in w_html or vid in widziane:
        if vid in widziane:
            report["dropped"].append(f"{vid}: wplecione wideo dwa razy w lekcji (numeruj wstawki z poprawek dalej)")
        report["inline"].remove((vid, title))
        continue
    widziane.add(vid)
for vid in sorted(k for k in fixes.get("video", {}) if "-w" in k and k not in w_html):
    report["dropped"].append(f"video: {vid} nie ma w HTML lekcji (dodaj <video class=\"wplecione\" data-media=\"{vid}\"></video>)")
for vid, title in report["inline"]:
    src = fixes.get("video", {}).get(vid)
    if src:
        sources[vid] = src
    else:
        report["dropped"].append(f"{vid}: wplecione wideo „{title}” bez oryginału (dodaj w {os.path.relpath(POPRAWKI, ROOT)})")

# Poprawki tekstu: każda para musi coś zmienić, inaczej ostrzeżenie (tekst w eksporcie już inny albo literówka w parze)
def popraw(x, old, new, n):
    if isinstance(x, dict):
        for k, v in x.items():
            if isinstance(v, str) and k not in ("id", "type", "file"):
                n[0] += v.count(old)
                x[k] = v.replace(old, new)
            else:
                popraw(v, old, new, n)
    elif isinstance(x, list):
        for v in x:
            popraw(v, old, new, n)


for key in sorted(ukryj - znane):
    report["dropped"].append(f"ukryj: nie ma lekcji {key}")

# Pola pytań quizu: {"08-01": {"4": {"why": "<p>…</p>"}}}, numer pytania od 1; przed parami „tekst”
lekcje = {l["id"]: l for ch in out["chapters"] for l in ch["lessons"]}
for key, pytania in sorted(fixes.get("quiz", {}).items()):
    qs = (lekcje.get(key) or {}).get("quiz")
    if not qs:
        report["dropped"].append(f"quiz: {key} nie jest quizem w kursie")
        continue
    for nr, pola in sorted(pytania.items(), key=lambda x: int(x[0])):
        if not 1 <= int(nr) <= len(qs):
            report["dropped"].append(f"quiz: {key} nie ma pytania {nr} (pytań: {len(qs)})")
            continue
        for pole, wartosc in sorted(pola.items()):
            if pole not in ("why", "prompt"):
                report["dropped"].append(f"quiz: {key} pytanie {nr}: nieznane pole {pole} (są: why, prompt)")
                continue
            qs[int(nr) - 1][pole] = clean_html(wartosc, key, report)

for key, wpisy in sorted(PODMIEN.items()):
    for nazwa in sorted(wpisy):
        if (key, nazwa) not in UZYTE_PODMIANY:
            report["dropped"].append(f"zalaczniki: {key} nie ma załącznika {nazwa} z eksportu")

for nazwa in sorted(set(os.listdir(OBRAZKI)) - used_names if os.path.isdir(OBRAZKI) else []):
    if not nazwa.startswith("."):
        report["dropped"].append(f"obrazki: kurs nie używa {nazwa}")

for old, new in fixes.get("tekst", []):
    n = [0]
    popraw(out["chapters"], old, new, n)
    if not n[0]:
        report["dropped"].append(f"poprawka bez trafienia: {old[:60]}")

os.makedirs(OUT, exist_ok=True)
json.dump(out, open(os.path.join(OUT, "course.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
os.makedirs(os.path.join(ROOT, "media"), exist_ok=True)
json.dump({k: {"onedrive": v} for k, v in sorted(sources.items())}, open(os.path.join(ROOT, "media", f"zrodla-{SLUG}.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)

n = sum(len(c["lessons"]) for c in out["chapters"])
print(f"{SLUG}{f' (z Thinkific: {ZRODLO})' if ZRODLO != SLUG else ''}: rozdziały {len(out['chapters'])}, lekcje {n}, obrazki {len(used_names)}, wideo ze źródłem {len(sources)}")
for k in ("skipped", "dropped"):
    for x in report[k]:
        print(f"  {'pominięte' if k == 'skipped' else 'uwaga'}: {x}")
