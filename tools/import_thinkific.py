"""Import jednego kursu z eksportu Thinkific do content/<slug>/.

Użycie:
  python3 -I tools/import_thinkific.py <folder eksportu> <slug> [--onedrive <katalog OneDrive>]

<folder eksportu> to „Thinkific export 2026-12-13” (surowe/*.json, kursy/NN slug/obrazy, mapa-wideo.tsv).
Wynik:
  content/<slug>/course.json   program kursu z oczyszczonym HTML lekcji i quizami (publiczne)
  content/<slug>/img/          obrazki lekcji (publiczne)
  media/zrodla-<slug>.json     które pliki z OneDrive są oryginałami wideo (lokalne, w .gitignore)
Ankiety i lekcje live (Zoom) są pomijane. Poprawki ręczne: tools/poprawki.json.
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
EXP, SLUG = args[0], args[1]
ONEDRIVE = args[args.index("--onedrive") + 1] if "--onedrive" in args else os.path.expanduser("~/Library/CloudStorage/OneDrive-Personal")

raw = json.load(open(glob.glob(os.path.join(EXP, "surowe", "*.json"))[0], encoding="utf-8"))
course = next(c for c in raw["courses"] if c["slug"] == SLUG)
cdir = next(d for d in glob.glob(os.path.join(EXP, "kursy", "*")) if d.endswith(" " + SLUG))
fixes = json.load(open(os.path.join(ROOT, "tools", "poprawki.json"), encoding="utf-8")).get(SLUG, {})

OUT = os.path.join(ROOT, "content", SLUG)
IMG = os.path.join(OUT, "img")
shutil.rmtree(IMG, ignore_errors=True)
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


def local_image(key, url):
    base = os.path.basename(urllib.parse.urlparse(url).path) or "img"
    cand = img_files.get(key, {})
    src = cand.get(base) or next((v for k, v in cand.items() if base.startswith(k) and len(k) >= 20), None)
    if not src:
        return None
    stem, ext = os.path.splitext(urllib.parse.unquote(base))
    name = f"{key}-{slugify(stem, 40)}{ext.lower()}"
    i = 2
    while name in used_names:
        name = f"{key}-{slugify(stem, 40)}-{i}{ext.lower()}"
        i += 1
    used_names.add(name)
    shutil.copyfile(src, os.path.join(IMG, name))
    return name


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
        if tag == "iframe":
            if "videoproxy" in cls or "/play/" in (a.get("src") or ""):
                self.inline_videos += 1
                vid = f"{self.key}-w{self.inline_videos}"
                self.out.append(f'<video class="wplecione" data-media="{vid}"></video>')
                self.report["inline"].append((vid, a.get("title", "")))
            else:
                self.report["dropped"].append(f"{self.key}: iframe {a.get('src', '')[:60]}")
            self.skip = True
            return
        if "fr-inner" in cls:          # podpis pod obrazkiem
            self.out.append('<span class="podpis">')
            self.stack.append(("span", True))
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
            if href.startswith(("http://", "https://")):
                attr = f' href="{html.escape(href)}" target="_blank" rel="noopener"'
            elif href.startswith(("#", "mailto:")):
                attr = f' href="{html.escape(href)}"'
        elif tag == "img":
            name = local_image(self.key, a.get("src", ""))
            if not name:
                self.report["dropped"].append(f"{self.key}: brak obrazka {a.get('src', '')[:60]}")
                return
            side = "prawo" if "fr-fir" in cls else "lewo" if "fr-fil" in cls else ""
            style = a.get("style", "") or ""
            if not side and re.search(r"margin[^;]*auto", style) and "text-align: right" in style:
                side = "prawo"
            alt = a.get("alt") or ""
            attr = f' src="img/{name}" alt="{html.escape(alt)}" loading="lazy"' + (f' class="{side}"' if side else "")
        elif tag in ("td", "th") and a.get("colspan"):
            attr = f' colspan="{int(a["colspan"])}"'
        self.out.append(f"<{tag}{attr}>")
        if tag not in VOID:
            self.stack.append((tag, True))

    def handle_endtag(self, tag):
        if self.skip:
            if tag == "iframe":
                self.skip = False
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
    s = re.sub(r"[ \t]{2,}", " ", s)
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
    if k == SLUG:
        mapa[key.split(" ")[0]] = {"path": path, "status": status}

out = {"slug": SLUG, "title": fixes.get("title", info["name"]), "lang": fixes.get("lang", "pl"),
       "summary": fixes.get("summary", ""), "outcomes": fixes.get("outcomes", []), "chapters": []}
sources = {}
for chi, ch in enumerate(chapters, 1):
    ids = ch.get("content_ids") or [c["id"] for c in contents.values() if c["chapter_id"] == ch["id"]]
    lessons = []
    for ii, it in enumerate(sorted((contents[i] for i in ids if i in contents), key=lambda c: c["position"]), 1):
        key = f"{chi:02d}-{ii:02d}"
        typ = it["contentable_type"]
        data = (items.get(str(it["id"])) or {}).get("data") or {}
        if typ in ("Survey", "LiveLesson"):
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
        lessons.append(les)
    if lessons:
        out["chapters"].append({"title": ch["name"].strip(), "lessons": lessons})

for vid, title in report["inline"]:
    src = fixes.get("video", {}).get(vid)
    if src:
        sources[vid] = src
    else:
        report["dropped"].append(f"{vid}: wplecione wideo „{title}” bez oryginału (dodaj w tools/poprawki.json)")

os.makedirs(OUT, exist_ok=True)
json.dump(out, open(os.path.join(OUT, "course.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
os.makedirs(os.path.join(ROOT, "media"), exist_ok=True)
json.dump({k: {"onedrive": v} for k, v in sorted(sources.items())}, open(os.path.join(ROOT, "media", f"zrodla-{SLUG}.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)

n = sum(len(c["lessons"]) for c in out["chapters"])
print(f"{SLUG}: rozdziały {len(out['chapters'])}, lekcje {n}, obrazki {len(used_names)}, wideo ze źródłem {len(sources)}")
for k in ("skipped", "dropped"):
    for x in report[k]:
        print(f"  {'pominięte' if k == 'skipped' else 'uwaga'}: {x}")
