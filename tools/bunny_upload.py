"""Wgrywa filmy kursu do Bunny Stream i zapisuje ich id w <katalog kursu>/wideo.json.

Użycie:
  python3 -I tools/bunny_upload.py <kurs> [--tresc] [--biblioteka ID] [--tylko 01-01,03-02-w1] [--czekaj] [--proba]
  python3 -I tools/bunny_upload.py <kurs> --nowe KATALOG [--tylko …] [--czekaj] [--proba]

Skąd co:
  kurs           content/<kurs>/ (kurs otwarty) albo prywatne kursy-tresc/content/<kurs>/ (kurs zamknięty: płatny albo
                 po zalogowaniu; TRESC=…, domyślnie ../kursy-tresc, jak w build.js); wybór sam, --tresc wymusza prywatny
  lista filmów   media/zrodla-<kurs>.json  {"01-01": {"onedrive": "<ścieżka względem OneDrive>"}, …} (z import_thinkific.py)
  plik           kopia media/pliki/<kurs>/<id>.<rozszerzenie>, jeśli ma ten sam rozmiar; inaczej oryginał z OneDrive
                 (plik tylko w chmurze najpierw ściąga się w całości, potem idzie do Bunny)
  tytuł w Bunny  „<kod> · <id> · <tytuł lekcji>”, np. „EBM 001 · 03-02-w1 · PubMed” (kod: tytuł kursu przed „ – ”,
                 albo --kod; wideo wplecione w tekst, np. 03-02-w1, dostaje tytuł lekcji 03-02); kolekcja = kod
  biblioteka     --biblioteka albo content/site.json → "bunnyLibrary"
  klucz API      klucz biblioteki (Stream → biblioteka → API → API Key), nigdy w repozytorium ani na ekranie:
                 zmienna BUNNY_STREAM_KEY albo pęk kluczy macOS, zapisany raz poleceniem
                 security add-generic-password -s bunny-stream -a kursy -w
Wynik: wideo.json obok course.json kursu {"01-01": {"bunny": "<guid>"}, …}, zapisywany po każdym filmie, dopiero gdy
plik dotarł do Bunny. Ponowne uruchomienie pomija filmy już wgrane.
Przerwane wgrywanie zawsze zaczyna od NOWEGO wpisu w Bunny: ponowienie na tym samym id potrafi skończyć się filmem, który
najpierw działa, a potem pokazuje „Processing”. Uszkodzone wpisy skrypt wypisuje do ręcznego skasowania.
--nowe KATALOG: podmiana filmów nagranych od nowa. Pliki KATALOG/<id>.mp4 (albo inne rozszerzenie) idą do Bunny jako
                NOWE filmy, a wideo.json dostaje ich guid; stary film zostaje w Bunny (skrypt wypisuje jego guid do
                ręcznego skasowania). Film w wideo.json utworzony po dacie zmiany pliku uznaje za już podmieniony,
                więc ponowne uruchomienie niczego nie dubluje. media/zrodla-<kurs>.json nie jest wtedy potrzebny.
--czekaj: po wgraniu czeka, aż Bunny skończy kodowanie, porównuje długość z course.json i ostrzega, gdy film nie ma rozdzielczości. --proba: tylko plan, bez API.
"""
import http.client
import json
import os
import re
import subprocess
import sys
import time
import urllib.parse
from datetime import datetime, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TRESC = os.path.abspath(os.environ.get("TRESC") or os.path.join(os.path.dirname(ROOT), "kursy-tresc"))
ONEDRIVE = os.environ.get("ONEDRIVE") or os.path.expanduser("~/Library/CloudStorage/OneDrive-Personal")
HOST = "video.bunnycdn.com"
SF_DATALESS = 0x40000000  # macOS: plik tylko w chmurze (File Provider), treść ściąga się przy odczycie
STATUS = {0: "utworzony", 1: "wgrany", 2: "przetwarzanie", 3: "kodowanie", 4: "gotowy", 5: "błąd kodowania",
          6: "wgrywanie nieudane", 7: "kodowanie", 8: "kodowanie"}
OK = {1, 2, 3, 4, 7, 8}  # plik dotarł do Bunny
KONIEC = {4, 5, 6}         # Bunny już nic z filmem nie zrobi


def blad(msg):
    print("bunny_upload: " + msg, file=sys.stderr)
    sys.exit(1)


def wczytaj(sciezka, domyslne=None):
    if domyslne is not None and not os.path.exists(sciezka):
        return domyslne
    with open(sciezka, encoding="utf-8") as f:
        return json.load(f)


def zapisz(sciezka, dane):
    tmp = sciezka + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(dane, f, ensure_ascii=False, indent=1, sort_keys=True)
        f.write("\n")
    os.replace(tmp, sciezka)


def mb(n):
    return f"{n / 1048576:.0f} MB" if n >= 1048576 else f"{n / 1024:.0f} KB"


def klucz():
    k = os.environ.get("BUNNY_STREAM_KEY", "").strip()
    if k:
        return k
    r = subprocess.run(["security", "find-generic-password", "-s", "bunny-stream", "-a", "kursy", "-w"],
                       capture_output=True, text=True)
    if r.returncode == 0 and r.stdout.strip():
        return r.stdout.strip()
    blad("brak klucza API. Zapisz klucz biblioteki w pęku kluczy:\n"
         "  security add-generic-password -s bunny-stream -a kursy -w\n"
         "(polecenie zapyta o klucz) albo ustaw zmienną BUNNY_STREAM_KEY.")


class Bunny:
    def __init__(self, biblioteka, api_key):
        self.lib = str(biblioteka)
        self.key = api_key

    def _req(self, metoda, sciezka, dane=None, cialo=None, dlugosc=None, timeout=60):
        naglowki = {"AccessKey": self.key, "Accept": "application/json"}
        if dane is not None:
            cialo = json.dumps(dane).encode()
            naglowki["Content-Type"] = "application/json"
        elif cialo is not None:
            naglowki["Content-Type"] = "application/octet-stream"
        if dlugosc is not None:
            naglowki["Content-Length"] = str(dlugosc)
        c = http.client.HTTPSConnection(HOST, timeout=timeout, blocksize=1 << 20)
        try:
            c.request(metoda, f"/library/{self.lib}{sciezka}", body=cialo, headers=naglowki)
            r = c.getresponse()
            tekst = r.read().decode("utf-8", "replace")
        finally:
            c.close()
        if r.status == 404:
            return None
        if r.status >= 300:
            raise RuntimeError(f"{metoda} {sciezka}: HTTP {r.status} {tekst[:300]}")
        return json.loads(tekst) if tekst.strip() else {}

    def wideo(self, guid):
        return self._req("GET", f"/videos/{guid}")

    def szukaj(self, tytul):
        q = urllib.parse.urlencode({"page": 1, "itemsPerPage": 100, "search": tytul})
        wynik = self._req("GET", f"/videos?{q}")
        if wynik is None:
            blad(f"biblioteka {self.lib} nie istnieje albo klucz API jest z innej biblioteki")
        return [v for v in wynik.get("items", []) if v.get("title") == tytul]

    def kolekcja(self, nazwa):
        q = urllib.parse.urlencode({"page": 1, "itemsPerPage": 100, "search": nazwa})
        for k in (self._req("GET", f"/collections?{q}") or {}).get("items", []):
            if k.get("name") == nazwa:
                return k["guid"]
        return self._req("POST", "/collections", {"name": nazwa})["guid"]

    def utworz(self, tytul, kolekcja):
        dane = {"title": tytul}
        if kolekcja:
            dane["collectionId"] = kolekcja
        return self._req("POST", "/videos", dane)["guid"]

    def zmien_tytul(self, guid, tytul):
        self._req("POST", f"/videos/{guid}", {"title": tytul})

    def wgraj(self, guid, plik, rozmiar):
        with open(plik, "rb") as f:
            self._req("PUT", f"/videos/{guid}", cialo=Postep(f, rozmiar, "wgrywanie"), dlugosc=rozmiar, timeout=600)


class Postep:
    """Plik do wysłania, który co kilka procent pisze, ile już poszło."""

    def __init__(self, f, rozmiar, co):
        self.f, self.rozmiar, self.co = f, rozmiar, co
        self.n, self.t0, self.ostatni = 0, time.time(), -1

    def read(self, ile=-1):
        b = self.f.read(ile)
        self.n += len(b)
        proc = int(100 * self.n / max(self.rozmiar, 1))
        if proc // 10 != self.ostatni // 10 or self.n >= self.rozmiar:
            if proc != self.ostatni:
                v = self.n / max(time.time() - self.t0, 0.001)
                print(f"      {self.co} {proc:3d}%  {mb(self.n)}/{mb(self.rozmiar)}  {mb(v)}/s", flush=True)
            self.ostatni = proc
        return b


def sciagnij_z_chmury(plik, rozmiar):
    """Plik OneDrive tylko w chmurze: czyta go raz w całości, żeby macOS ściągnął treść przed wysyłką."""
    with open(plik, "rb") as f:
        p = Postep(f, rozmiar, "OneDrive")
        while p.read(8 << 20):
            pass


def utworzony(v):
    """Chwila utworzenia filmu w Bunny (dateUploaded, UTC) jako znacznik czasu, 0 gdy brak."""
    d = (v or {}).get("dateUploaded") or ""
    try:
        t = datetime.fromisoformat(d.rstrip("Z")[:26])
    except ValueError:
        return 0
    return (t if t.tzinfo else t.replace(tzinfo=timezone.utc)).timestamp()


def pusty(v):
    """Status „gotowy”, ale Bunny nie ma żadnej rozdzielczości do odtworzenia."""
    return v.get("status") == 4 and not v.get("availableResolutions")


def katalog_kursu(kurs, wymus_tresc):
    """content/<kurs> albo kursy-tresc/content/<kurs> — tam, gdzie jest course.json (jak w build.js: nie w obu)."""
    publiczny = os.path.join(ROOT, "content", kurs)
    prywatny = os.path.join(TRESC, "content", kurs)
    jest = lambda d: os.path.exists(os.path.join(d, "course.json"))
    if jest(publiczny) and jest(prywatny):
        blad(f"kurs {kurs} jest i w publicznym content/, i w {prywatny}")
    if wymus_tresc or not jest(publiczny):
        if jest(prywatny):
            return prywatny
        blad(f"brak {os.path.join(prywatny, 'course.json')}" + ("" if wymus_tresc else f" ani content/{kurs}/course.json")
             + ("" if os.path.isdir(TRESC) else f" (nie ma katalogu {TRESC}: TRESC=…)"))
    return publiczny


def wypisz_uszkodzone(lista):
    if lista:
        print("\nUszkodzone wpisy po przerwanym wgrywaniu (nieużywane, do ręcznego skasowania w Bunny):")
        for id_, guid in lista:
            print(f"  {id_:9} {guid}")


def dlugosc_wplecionego(wideo, id_, v):
    """Film w tekście lekcji (<id>-wN) nie ma duration w course.json: długość do minut wideo trafia do wideo.json jako „s”."""
    if re.search(r"-w\d+$", id_) and v.get("length"):
        wideo[id_]["s"] = v["length"]


def main():
    args = sys.argv[1:]
    if not args or args[0].startswith("-"):
        print(__doc__)
        sys.exit(2)
    kurs = args[0]
    opcja = lambda n: args[args.index(n) + 1] if n in args else None

    katalog = katalog_kursu(kurs, "--tresc" in args)
    course = wczytaj(os.path.join(katalog, "course.json"))
    nowe = opcja("--nowe")
    if nowe:
        if not os.path.isdir(nowe):
            blad(f"--nowe: nie ma katalogu {nowe}")
        pliki = {os.path.splitext(n)[0]: os.path.join(os.path.abspath(nowe), n) for n in sorted(os.listdir(nowe))
                 if os.path.splitext(n)[1].lower() in (".mp4", ".mov", ".m4v", ".webm", ".mkv")}
        zrodla = {k: {"plik": v} for k, v in pliki.items()}
    else:
        zrodla = wczytaj(os.path.join(ROOT, "media", f"zrodla-{kurs}.json"))
    plik_wideo = os.path.join(katalog, "wideo.json")
    wideo = wczytaj(plik_wideo, {})
    biblioteka = opcja("--biblioteka") or wczytaj(os.path.join(ROOT, "content", "site.json")).get("bunnyLibrary")
    kod = opcja("--kod") or re.split(r"\s+[–-]\s+", course["title"])[0].strip()
    tylko = set(opcja("--tylko").split(",")) if opcja("--tylko") else None
    proba, czekaj = "--proba" in args, "--czekaj" in args

    lekcje = {l["id"]: l for ch in course["chapters"] for l in ch["lessons"]}
    plan = []
    for id_ in sorted(zrodla):
        if tylko and id_ not in tylko:
            continue
        lekcja = lekcje.get(id_) or lekcje.get(id_[:5])
        if not lekcja:
            blad(f"{id_}: nie ma takiej lekcji w course.json")
        oryginal = zrodla[id_].get("plik") or os.path.join(ONEDRIVE, zrodla[id_]["onedrive"])
        if not os.path.exists(oryginal):
            blad(f"{id_}: brak pliku {oryginal}")
        rozmiar = os.stat(oryginal).st_size
        kopia = os.path.join(ROOT, "media", "pliki", kurs, id_ + os.path.splitext(oryginal)[1].lower())
        plik = oryginal if nowe else (kopia if os.path.exists(kopia) and os.path.getsize(kopia) == rozmiar else oryginal)
        plan.append({"nowy": bool(nowe), "mtime": os.stat(oryginal).st_mtime, "id": id_, "tytul": f"{kod} · {id_} · {lekcja['title']}", "plik": plik, "rozmiar": rozmiar,
                     "chmura": bool(getattr(os.stat(plik), "st_flags", 0) & SF_DATALESS), "dlugosc": lekcja.get("duration") if id_ in lekcje else None})   # wpleciony (NN-NN-wN) nie ma długości w course.json
    if tylko and tylko - {p["id"] for p in plan}:
        blad("nieznane id w --tylko: " + ", ".join(sorted(tylko - {p["id"] for p in plan})))

    print(f"{kurs} ({os.path.relpath(katalog, ROOT)}): liczba filmów {len(plan)}, {mb(sum(p['rozmiar'] for p in plan))}, biblioteka {biblioteka or '(brak)'}, kolekcja „{kod}”")
    for p in plan:
        skad = "OneDrive, tylko w chmurze" if p["chmura"] else ("nowy plik" if p["nowy"] else ("kopia lokalna" if p["plik"].startswith(ROOT) else "OneDrive"))
        stan = f"  [{'zastąpi' if p['nowy'] else 'jest'}: {wideo[p['id']]['bunny']}]" if wideo.get(p["id"], {}).get("bunny") else ""
        print(f"  {p['id']:9} {mb(p['rozmiar']):>7}  {skad:25} {p['tytul']}{stan}")
    if proba:
        return
    if not biblioteka:
        blad('brak id biblioteki: --biblioteka ID albo "bunnyLibrary" w content/site.json')

    api = Bunny(biblioteka, klucz())
    kolekcja = api.kolekcja(kod)
    zastapione, uszkodzone = [], []
    for p in plan:
        id_ = p["id"]
        print(f"\n{id_}  {p['tytul']}")
        guid = wideo.get(id_, {}).get("bunny")
        v = api.wideo(guid) if guid else None
        if guid and v is None:
            print(f"   {guid} nie ma już w Bunny, tworzę od nowa")
        if p["nowy"] and v is not None and utworzony(v) < p["mtime"]:
            # film starszy niż nowy plik: zostaje w Bunny, lekcja dostaje nowy
            zastapione.append((id_, guid))
            print(f"   stary film {guid} zostaje w Bunny, tworzę nowy")
            v = None
        elif v is None and not p["nowy"]:
            # Film mógł powstać w przerwanym przebiegu, zanim id trafiło do wideo.json
            istniejace = api.szukaj(p["tytul"])
            v = max(istniejace, key=lambda x: x.get("status") in OK) if istniejace else None
        if v is not None and v.get("status") in OK:
            if v.get("title") != p["tytul"]:
                api.zmien_tytul(v["guid"], p["tytul"])
                print("   poprawiony tytuł")
            wideo.setdefault(id_, {})["bunny"] = v["guid"]
            dlugosc_wplecionego(wideo, id_, v)
            zapisz(plik_wideo, wideo)
            print(f"   już w Bunny ({STATUS.get(v['status'], v['status'])}), pomijam")
            continue
        if v is not None:
            # wpis po przerwanym wgrywaniu: nie używamy go ponownie
            uszkodzone.append((id_, v["guid"]))
            print(f"   {v['guid']}: {STATUS.get(v.get('status'), v.get('status'))}, tworzę nowy wpis")
        if p["chmura"]:
            sciagnij_z_chmury(p["plik"], p["rozmiar"])
        for proba_nr in range(1, 4):
            guid = None
            try:
                guid = api.utworz(p["tytul"], kolekcja)
                print(f"   utworzony {guid}")
                api.wgraj(guid, p["plik"], p["rozmiar"])
                break
            except (OSError, RuntimeError, http.client.HTTPException) as e:
                print(f"   wgrywanie nieudane ({proba_nr}/3): {e}")
                if guid:
                    uszkodzone.append((id_, guid))
                if proba_nr == 3:
                    wypisz_uszkodzone(uszkodzone)
                    blad(f"{id_}: nie udało się wgrać; uruchom skrypt ponownie, dokończy od tego filmu")
                time.sleep(10 * proba_nr)
        wideo.setdefault(id_, {})["bunny"] = guid
        wideo[id_].pop("s", None)   # długość starego filmu; nową wpisuje dlugosc_wplecionego
        zapisz(plik_wideo, wideo)
        print(f"   wgrany {guid}")

    wypisz_uszkodzone(uszkodzone)
    if zastapione:
        print("\nStare filmy (zostały w Bunny, do ręcznego skasowania po sprawdzeniu nowych):")
        for id_, guid in zastapione:
            print(f"  {id_:9} {guid}")

    if czekaj:
        print("\nCzekam na kodowanie w Bunny…")
        bez_plikow = 0      # ile razy z rzędu wszystko „gotowe”, ale któryś film nie ma żadnej rozdzielczości
        while True:
            try:
                stany = {p["id"]: api.wideo(wideo[p["id"]]["bunny"]) or {} for p in plan}
            except (OSError, RuntimeError, http.client.HTTPException) as e:
                print(f"   chwilowy błąd połączenia ({e}), ponawiam", flush=True)
                time.sleep(30)
                continue
            if all(s.get("status") in KONIEC for s in stany.values()):
                if bez_plikow >= 10 or not any(pusty(s) for s in stany.values()):
                    break
                bez_plikow += 1
            print("   " + ", ".join(f"{i}: {s.get('encodeProgress', 0)}%" + (", brak rozdzielczości" if pusty(s) else "")
                                    for i, s in stany.items() if pusty(s) or s.get("status") not in KONIEC), flush=True)
            time.sleep(30)
        for p in plan:
            dlugosc_wplecionego(wideo, p["id"], stany[p["id"]])
        zapisz(plik_wideo, wideo)
        for p in plan:
            s = stany[p["id"]]
            roznica = abs((s.get("length") or 0) - (p["dlugosc"] or 0)) if p["dlugosc"] else 0
            uwaga = f"  ≠ {p['dlugosc']} s w course.json" if roznica > 2 else ""
            if s.get("status") in (5, 6):
                uwaga += "  UWAGA: film się nie odtworzy; uruchom skrypt ponownie, wgra go jako nowy wpis"
            if pusty(s):
                uwaga += "  UWAGA: brak rozdzielczości, film się nie odtworzy; sprawdź go w Bunny"
            print(f"  {p['id']:9} {STATUS.get(s.get('status'), s.get('status')):15} {s.get('length', 0):>5} s{uwaga}")
    print(f"\nZapisane: {os.path.relpath(plik_wideo, ROOT)}")


if __name__ == "__main__":
    main()
