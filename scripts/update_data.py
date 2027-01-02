#!/usr/bin/env python3
"""Kinoteka – nocna aktualizacja danych.

Źródła:
  * Filmweb (nieoficjalne API publicznego profilu) – Twoje oceny i „Chcę zobaczyć",
    oceny Filmwebu dla tytułów z katalogu.
  * TMDB – katalog filmów i seriali, opisy PL, obsada, słowa kluczowe,
    dostępność w serwisach VOD w Polsce (dane JustWatch).
  * IMDb – oficjalny zrzut ocen (datasets.imdbws.com).
  * OMDb (opcjonalnie) – Rotten Tomatoes i Metacritic.
  * Wikidata – nagrody i powiązanie IMDb ↔ Filmweb.

Używa wyłącznie biblioteki standardowej. Konfiguracja przez zmienne środowiskowe:
  TMDB_KEY (wymagany), OMDB_KEY (opcjonalny), FILMWEB_USER (domyślnie Bojryk),
  MIN_VOTES_MOVIE, MIN_VOTES_TV, OMDB_DAILY.
"""
import gzip, io, json, os, re, sys, time, threading, urllib.parse, urllib.request, urllib.error
from concurrent.futures import ThreadPoolExecutor

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "data")
STATE_PATH = os.path.join(ROOT, "state", "state.json.gz")

TMDB_KEY = os.environ.get("TMDB_KEY", "").strip()
_ok = re.findall(r"[A-Za-z0-9]{6,}", os.environ.get("OMDB_KEY", ""))
OMDB_KEY = _ok[-1] if _ok else ""   # odporne na spacje / dopiski przy wklejaniu
FW_USER = os.environ.get("FILMWEB_USER", "Bojryk").strip()
FW_USER_ID = os.environ.get("FILMWEB_USER_ID", "2570815").strip()   # numer konta Filmweb (Bojryk)
MIN_VOTES_MOVIE = int(os.environ.get("MIN_VOTES_MOVIE", "700"))
MIN_VOTES_TV = int(os.environ.get("MIN_VOTES_TV", "250"))
OMDB_DAILY = int(os.environ.get("OMDB_DAILY", "950"))
FW_RATING_DAILY = int(os.environ.get("FW_RATING_DAILY", "4000"))
FW_SEARCH_DAILY = int(os.environ.get("FW_SEARCH_DAILY", "700"))
FW_DESC_DAILY = int(os.environ.get("FW_DESC_DAILY", "1500"))
FW_PREV_DAILY = int(os.environ.get("FW_PREV_DAILY", "2500"))
POSTER_DAILY = int(os.environ.get("POSTER_DAILY", "4000"))
TMDB_REFRESH_DAYS = 7
NOW = int(time.time())
START = time.time()
BUDGET_MIN = float(os.environ.get("TIME_BUDGET_MIN", "70"))   # cały skrypt; reszta czeka na kolejną noc

def time_left():
    """Minuty pozostałe z budżetu czasu."""
    return BUDGET_MIN - (time.time() - START) / 60
UA = "Mozilla/5.0 (Kinoteka personal app; github.com/fbojdo/kinoteka)"

def log(*a):
    print(time.strftime("%H:%M:%S"), *a, flush=True)

# ---------------------------------------------------------------- HTTP
_lock = threading.Lock()
_last = {}
STATUS = {"http": {}, "notes": []}

def _err(host, code, url):
    h = STATUS["http"].setdefault(host, {})
    h[str(code)] = h.get(str(code), 0) + 1
    h.setdefault("last_" + str(code), re.sub(r"(api_key|apikey)=[^&]+", r"\1=***", url)[:160])

def http_json(url, headers=None, min_interval=0.0, retries=4, data=None, timeout=30):
    host = urllib.parse.urlparse(url).netloc
    if time_left() < 3:          # twardy bezpiecznik: nie zaczynaj nowych zapytań pod koniec budżetu
        return None
    h = {"User-Agent": UA, "Accept": "application/json"}
    if headers:
        h.update(headers)
    for attempt in range(retries):
        if time_left() < 3:
            return None
        if min_interval:
            with _lock:
                slot = max(time.time(), _last.get(host, 0) + min_interval)
                _last[host] = slot
            wait = slot - time.time()
            if wait > 0:
                time.sleep(wait)
        try:
            req = urllib.request.Request(url, headers=h, data=data)
            with urllib.request.urlopen(req, timeout=timeout) as r:
                raw = r.read()
                if r.headers.get("Content-Encoding") == "gzip":
                    raw = gzip.decompress(raw)
                if not raw.strip():
                    return None
                return json.loads(raw)
        except urllib.error.HTTPError as e:
            _err(host, e.code, url)
            if e.code == 404:
                return None
            if e.code in (429, 500, 502, 503, 504):
                if e.code == 429:
                    STATUS.setdefault("rate_limited", {})[host] = STATUS.get("rate_limited", {}).get(host, 0) + 1
                time.sleep(min(20, 2 * (attempt + 1) + (int(e.headers.get("Retry-After", "0") or 0))))
                continue
            log("HTTP", e.code, url[:120])
            return None
        except Exception as e:  # noqa
            time.sleep(1.5 * (attempt + 1))
            if attempt == retries - 1:
                _err(host, type(e).__name__, url)
                log("ERR", type(e).__name__, url[:120])
    return None

def pmap(fn, items, workers=8):
    with ThreadPoolExecutor(workers) as ex:
        return list(ex.map(fn, items))

# ---------------------------------------------------------------- state
def load_state():
    if os.path.exists(STATE_PATH):
        try:
            with gzip.open(STATE_PATH, "rt", encoding="utf-8") as f:
                return json.load(f)
        except Exception as e:
            print("Uszkodzony stan – zaczynam od zera:", e, flush=True)
    return {}

def _jsonable(o):   # typy numpy z MovieLens
    if hasattr(o, "item"):
        return o.item()
    raise TypeError(type(o).__name__)

def save_state(st):
    os.makedirs(os.path.dirname(STATE_PATH), exist_ok=True)
    tmp = STATE_PATH + ".tmp"
    with gzip.open(tmp, "wt", encoding="utf-8") as f:   # zapis atomowy: błąd nie niszczy poprzedniego stanu
        json.dump(st, f, ensure_ascii=False, separators=(",", ":"), default=_jsonable)
    os.replace(tmp, STATE_PATH)

def write_json(name, obj):
    with open(os.path.join(DATA, name), "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, separators=(",", ":"), default=_jsonable)

# ---------------------------------------------------------------- Filmweb
FW = "https://www.filmweb.pl/api/v1"
FW_H = {"x-locale": "pl_PL"}

def fw_get(path):
    return http_json(FW + path, FW_H, min_interval=0.12, retries=2, timeout=20)

def fw_user_list(kind, typ):
    """kind: votes | want2see; zwraca [(filmwebId, timestamp)] – pierwsza strona bez parametru page."""
    out, seen, page = [], set(), 1
    key = "votes" if kind == "votes" else "want2Sees"
    while page < 100:
        res = fw_get(f"/users/{FW_USER_ID}/{kind}/{typ}" + ("" if page == 1 else f"?page={page}"))
        items = (res or {}).get(key) or []
        new = 0
        for it in items:
            fid = (it.get("id") or {}).get("id") if isinstance(it.get("id"), dict) else it.get("id") or it.get("entity")
            if isinstance(fid, int) and fid not in seen:
                seen.add(fid); new += 1
                out.append((fid, it.get("timestamp")))
        total = (res or {}).get("totalCount") or 0
        if not new or len(out) >= total:
            break
        page += 1
    return out

def fw_info(fid):
    for p in (f"/title/{fid}/info", f"/film/{fid}/info"):
        r = fw_get(p)
        if r:
            return r
    return None

def fw_rating(fid):
    for p in (f"/film/{fid}/rating",):
        r = fw_get(p)
        if r and (r.get("rate") or r.get("count")):
            return r
    return None

# ---------------------------------------------------------------- TMDB
TM = "https://api.themoviedb.org/3"

def tm(path, **params):
    if TMDB_KEY.startswith("eyJ"):   # „API Read Access Token" (v4)
        return http_json(f"{TM}{path}?{urllib.parse.urlencode(params)}", {"Authorization": "Bearer " + TMDB_KEY}, min_interval=0.022)
    params["api_key"] = TMDB_KEY
    return http_json(f"{TM}{path}?{urllib.parse.urlencode(params)}", min_interval=0.022)

EU_COUNTRIES = ["FR", "IT", "ES", "DE", "GB", "IE", "DK", "SE", "NO", "BE", "NL", "AT", "CZ", "FI", "IS"]

def tmdb_discover_country(kind, country, min_votes, pages):
    ids = []
    for page in range(1, pages + 1):
        r = tm(f"/discover/{kind}", sort_by="vote_count.desc", page=page, with_origin_country=country, **{"vote_count.gte": min_votes})
        if not r or not r.get("results"):
            break
        ids += [x["id"] for x in r["results"]]
        if page >= r.get("total_pages", 0):
            break
    return ids

def tmdb_discover(kind, min_votes):
    ids = []
    for page in range(1, 501):
        r = tm(f"/discover/{kind}", sort_by="vote_count.desc", page=page, **{"vote_count.gte": min_votes})
        if not r or not r.get("results"):
            break
        ids += [x["id"] for x in r["results"]]
        if page >= r.get("total_pages", 0):
            break
    return ids

SERVICES = {"8": "Netflix", "1899": "HBO Max", "350": "Apple TV+"}   # Twoje serwisy (TMDB/JustWatch, region PL)

def tmdb_discover_service(kind, prov, pages, **extra):
    ids = []
    for page in range(1, pages + 1):
        r = tm(f"/discover/{kind}", watch_region="PL", with_watch_providers=prov,
               with_watch_monetization_types="flatrate", sort_by="popularity.desc", page=page, **extra)
        if not r or not r.get("results"):
            break
        ids += [x["id"] for x in r["results"]]
        if page >= r.get("total_pages", 0):
            break
    return ids

def tmdb_details(key):
    kind, tid = ("movie" if key[0] == "m" else "tv"), key[1:]
    d = tm(f"/{kind}/{tid}", language="pl-PL",
           append_to_response="credits,keywords,external_ids,watch/providers,translations")
    if not d:
        return None
    crew = d.get("credits", {}).get("crew", [])
    if kind == "movie":
        directors = [c["name"] for c in crew if c.get("job") == "Director"][:3]
        writers = [c["name"] for c in crew if c.get("department") == "Writing"][:3]
        kw = [k["id"] for k in d.get("keywords", {}).get("keywords", [])]
        kwn = {k["id"]: k["name"] for k in d.get("keywords", {}).get("keywords", [])}
        year = (d.get("release_date") or "")[:4]
        runtime = d.get("runtime") or 0
        title, otitle = d.get("title"), d.get("original_title")
        imdb = d.get("imdb_id") or d.get("external_ids", {}).get("imdb_id")
    else:
        directors = [c["name"] for c in d.get("created_by", [])][:3] or \
                    [c["name"] for c in crew if c.get("job") in ("Director", "Executive Producer")][:2]
        writers = [c["name"] for c in crew if c.get("department") == "Writing"][:3]
        kw = [k["id"] for k in d.get("keywords", {}).get("results", [])]
        kwn = {k["id"]: k["name"] for k in d.get("keywords", {}).get("results", [])}
        year = (d.get("first_air_date") or "")[:4]
        rt = d.get("episode_run_time") or []
        runtime = rt[0] if rt else 0
        title, otitle = d.get("name"), d.get("original_name")
        imdb = d.get("external_ids", {}).get("imdb_id")
    overview = d.get("overview") or ""
    ovl = "pl" if overview else None
    if not overview:
        for t in d.get("translations", {}).get("translations", []):
            if t.get("iso_639_1") == "en":
                overview = (t.get("data") or {}).get("overview") or ""
    prov = (d.get("watch/providers", {}).get("results", {}) or {}).get("PL", {}) or {}
    providers = {}
    for typ, code in (("flatrate", "s"), ("free", "f"), ("ads", "a"), ("rent", "r"), ("buy", "b")):
        for p in prov.get(typ, []) or []:
            providers.setdefault(str(p["provider_id"]), code)
            PROVIDERS[str(p["provider_id"])] = [p["provider_name"], p.get("logo_path"), p.get("display_priority", 99)]
    cast = [c["name"] for c in d.get("credits", {}).get("cast", [])[:6]]
    for k, v in kwn.items():
        KEYWORDS[str(k)] = v
    for g in d.get("genres", []):
        GENRES[str(g["id"])] = g["name"]
    return {
        "id": key, "t": title, "ot": otitle if otitle != title else None, "y": int(year) if year.isdigit() else None,
        "g": [g["id"] for g in d.get("genres", [])], "len": runtime or None,
        "p": d.get("poster_path"), "bd": d.get("backdrop_path"), "c": [c.get("iso_3166_1") for c in d.get("production_countries", [])] or d.get("origin_country", []),
        "lang": d.get("original_language"), "d": directors, "w": writers, "a": cast, "k": kw[:25],
        "pv": providers, "imdb": imdb, "tr": round(d.get("vote_average") or 0, 1), "tv": d.get("vote_count") or 0,
        "pop": round(d.get("popularity") or 0, 1), "ov": overview, "_ovl": ovl,
        "seasons": d.get("number_of_seasons") if kind == "tv" else None,
        "rd": (d.get("release_date") if kind == "movie" else d.get("first_air_date")) or None,
        "col": ((d.get("belongs_to_collection") or {}).get("id") or 0) if kind == "movie" else None,
        "ns": (max([x.get("air_date") or "" for x in d.get("seasons") or [] if (x.get("season_number") or 0) > 0 and (x.get("air_date") or "9") <= time.strftime("%Y-%m-%d")] or [""]) or None) if kind == "tv" else None,
        "ss": [round(x.get("vote_average") or 0, 1) for x in sorted(d.get("seasons") or [], key=lambda x: x.get("season_number") or 0)
               if (x.get("season_number") or 0) > 0 and (x.get("vote_average") or 0) > 0][:30] if kind == "tv" else None,
        "ne": d.get("number_of_episodes") if kind == "tv" else None,
        "tt": {"Reality": "r", "Talk Show": "k", "News": "n", "Documentary": "d", "Miniseries": "m", "Video": "v"}.get(d.get("type") or "", "s") if kind == "tv" else None,
        "status": d.get("status") if kind == "tv" else None, "_ts": NOW, "_kn": {str(k): v for k, v in kwn.items()},
        "_pn": {str(p["provider_id"]): [p["provider_name"], p.get("logo_path"), p.get("display_priority", 99)]
                for typ in ("flatrate", "free", "ads", "rent", "buy") for p in (prov.get(typ) or [])},
        "_tvg": [g["id"] for g in d.get("genres", [])] if kind == "tv" else None,
    }

PROVIDERS, KEYWORDS, GENRES = {}, {}, {}

def tmdb_find_imdb(imdb):
    r = tm(f"/find/{imdb}", external_source="imdb_id")
    if not r:
        return None
    if r.get("movie_results"):
        return "m%d" % r["movie_results"][0]["id"]
    if r.get("tv_results"):
        return "t%d" % r["tv_results"][0]["id"]
    return None

def tmdb_search(title, year, is_tv):
    kind = "tv" if is_tv else "movie"
    params = {"query": title, "language": "pl-PL"}
    if year:
        params["first_air_date_year" if is_tv else "year"] = year
    r = tm(f"/search/{kind}", **params)
    if r and r.get("results"):
        return ("t" if is_tv else "m") + str(r["results"][0]["id"])
    return None

# ---------------------------------------------------------------- IMDb dataset
def imdb_ratings():
    url = "https://datasets.imdbws.com/title.ratings.tsv.gz"
    log("IMDb: pobieram zrzut ocen")
    try:
        req = urllib.request.Request(url, headers={"User-Agent": UA})
        with urllib.request.urlopen(req, timeout=300) as r:
            raw = gzip.decompress(r.read()).decode("utf-8")
    except Exception as e:
        log("IMDb: błąd", e)
        return {}
    out = {}
    for line in raw.splitlines()[1:]:
        p = line.split("\t")
        if len(p) == 3:
            out[p[0]] = (float(p[1]), int(p[2]))
    log("IMDb: ocen", len(out))
    return out

# ---------------------------------------------------------------- Wikidata
WD = "https://query.wikidata.org/sparql"
AWARD_RULES = [  # (kod, regex po angielskiej nazwie nagrody) – jedna nagroda może dać kilka kodów
    ("oscar_bp", r"^Academy Award for Best Picture"), ("oscar_intl", r"^Academy Award for Best (International|Foreign Language) Feature"),
    ("oscar", r"^Academy Award"),
    ("globe", r"^Golden Globe"), ("bafta", r"^(BAFTA|British Academy (Film|Television))"),
    ("palme", r"Palme d.Or"), ("cannes", r"Palme d.Or|Cannes|Grand Prix \(Cannes|Prix du Jury|Un Certain Regard|Caméra d.Or|Camera d.Or"),
    ("lion", r"^Golden Lion(?!s)"), ("venice", r"Golden Lion(?!s)|Venice|Volpi Cup|Silver Lion(?!s)"),
    ("bear", r"^Golden Bear"), ("berlin", r"Golden Bear|Berlin|Silver Bear"),
    ("emmy", r"Emmy"), ("cesar", r"^César"), ("goya", r"^Goya"), ("efa", r"European Film Award"),
    ("orzel", r"Polish Film Award|Eagle Award|Orzeł"), ("gdynia", r"Gdynia|Golden Lions Award|Polish Film Festival"),
    ("sag", r"Screen Actors Guild"), ("ind", r"Independent Spirit"), ("sundance", r"Sundance"),
    ("tiff", r"Toronto International Film Festival|People.s Choice Award \(TIFF"), ("kv", r"Karlovy Vary|Crystal Globe"),
    ("sansebastian", r"San Sebasti|Golden Shell"), ("critics", r"Critics. Choice"), ("annie", r"^Annie Award"),
]

def wd_query(q):
    data = urllib.parse.urlencode({"query": q, "format": "json"}).encode()
    r = http_json(WD, {"Accept": "application/sparql-results+json",
                       "Content-Type": "application/x-www-form-urlencoded"}, min_interval=1.0, data=data,
                  retries=2, timeout=65)
    if r is None:
        return None   # błąd/timeout – nie oznaczaj tytułów jako sprawdzonych
    return r.get("results", {}).get("bindings", [])

def classify_award(label):
    return [code for code, rx in AWARD_RULES if re.search(rx, label or "", re.I)]

def wikidata_enrich(imdb_ids):
    """Zwraca {imdb: {"fw": filmwebId, "win": [...], "nom": [...], "wl": [...]}} – dwa lekkie zapytania na porcję."""
    out, award_rows, labels = {}, [], st_award_labels()
    ids = sorted(set(i for i in imdb_ids if i))
    for i in range(0, len(ids), 80):
        if time_left() < 12:
            log("Wikidata: koniec budżetu czasu – reszta w kolejnym przebiegu")
            break
        chunk = ids[i:i + 80]
        vals = " ".join('"%s"' % x for x in chunk)
        q = f"""SELECT ?imdb ?fw ?rel ?aw WHERE {{
  VALUES ?imdb {{ {vals} }}
  ?item wdt:P345 ?imdb .
  OPTIONAL {{ ?item wdt:P5032 ?fw . }}
  OPTIONAL {{ {{ ?item wdt:P166 ?aw . BIND("w" AS ?rel) }} UNION {{ ?item wdt:P1411 ?aw . BIND("n" AS ?rel) }} }}
}}"""
        bindings = wd_query(q)
        if bindings is None:
            continue
        for x in chunk:
            out.setdefault(x, {"fw": None, "win": set(), "nom": set(), "wl": set()})
        for bd in bindings:
            im = bd["imdb"]["value"]
            if "fw" in bd:
                out[im]["fw"] = bd["fw"]["value"]
            if "aw" in bd:
                award_rows.append((im, bd["rel"]["value"], bd["aw"]["value"].rsplit("/", 1)[-1]))
        if i % 800 == 0:
            log(f"Wikidata: {i + len(chunk)}/{len(ids)}")
    # etykiety nagród – tylko nowe identyfikatory, porcjami
    need = sorted({q for _, _, q in award_rows if q not in labels})
    for i in range(0, len(need), 150):
        if time_left() < 8:
            break
        vals = " ".join("wd:" + q for q in need[i:i + 150])
        bs = wd_query(f'SELECT ?aw ?l WHERE {{ VALUES ?aw {{ {vals} }} ?aw rdfs:label ?l . FILTER(LANG(?l)="en") }}')
        for bd in bs or []:
            labels[bd["aw"]["value"].rsplit("/", 1)[-1]] = bd["l"]["value"]
    for im, rel, qid in award_rows:
        lab = labels.get(qid)
        codes = classify_award(lab) if lab else []
        e = out[im]
        for code in codes:
            (e["win"] if rel == "w" else e["nom"]).add(code)
        if rel == "w" and set(codes) & {"oscar", "cannes", "venice", "berlin", "globe", "emmy", "bafta", "gdynia", "orzel", "efa"}:
            e["wl"].add(lab)
    for e in out.values():
        e["nom"] -= e["win"]
        e["win"], e["nom"], e["wl"] = sorted(e["win"]), sorted(e["nom"]), sorted(e["wl"])[:6]
    return out

_AWARD_LABELS = {}
def st_award_labels():
    return _AWARD_LABELS

def wikidata_imdb_for_filmweb(fw_ids):
    out = {}
    ids = sorted(set(str(x) for x in fw_ids))
    for i in range(0, len(ids), 300):
        vals = " ".join('"%s"' % x for x in ids[i:i + 300])
        q = f"SELECT ?fw ?imdb WHERE {{ VALUES ?fw {{ {vals} }} ?item wdt:P5032 ?fw ; wdt:P345 ?imdb . }}"
        for b in wd_query(q) or []:
            out[b["fw"]["value"]] = b["imdb"]["value"]
    return out

# ---------------------------------------------------------------- OMDb
def omdb(imdb):
    r = http_json(f"https://www.omdbapi.com/?i={imdb}&apikey={OMDB_KEY}", min_interval=0.1)
    if not r:
        return None                      # błąd sieci – spróbuj następnym razem
    if r.get("Response") != "True":
        err = r.get("Error") or ""
        if re.search("limit|key|unauthor", err, re.I):
            STATUS.setdefault("omdb", {})["error"] = err
            return None                  # limit / klucz – nie zapisuj jako „brak ocen”
        return {"_ts": NOW}
    res = {"_ts": NOW}
    for x in r.get("Ratings", []):
        if x["Source"] == "Rotten Tomatoes":
            res["rt"] = int(x["Value"].rstrip("%"))
        elif x["Source"] == "Metacritic":
            res["mc"] = int(x["Value"].split("/")[0])
    if r.get("Awards") and r["Awards"] != "N/A":
        res["awt"] = r["Awards"]
    return res

# ---------------------------------------------------------------- main
def entry_fw_id(e):
    return str(e.get("entity") or e.get("id") or e.get("filmId") or e.get("film") or "")

def entry_date(e):
    ts = e.get("timestamp") or e.get("date") or e.get("viewDate")
    if isinstance(ts, (int, float)):
        return time.strftime("%Y-%m-%d", time.gmtime(ts / 1000 if ts > 1e11 else ts))
    if isinstance(ts, str):
        return ts[:10]
    if isinstance(e.get("viewDate"), int):  # YYYYMMDD
        s = str(e["viewDate"])
        return f"{s[:4]}-{s[4:6]}-{s[6:8]}"
    return None

def main():
    if not TMDB_KEY:
        sys.exit("Brak TMDB_KEY – dodaj sekret w ustawieniach repozytorium.")
    os.makedirs(DATA, exist_ok=True)
    st = load_state()
    titles = st.setdefault("titles", {})          # key -> dane TMDB
    fwmap = st.setdefault("fwmap", {})            # filmwebId -> key
    fwinfo = st.setdefault("fwinfo", {})          # filmwebId -> {t,y,tv}
    fwr = st.setdefault("fwr", {})                # filmwebId -> {r,n,_ts}
    om = st.setdefault("omdb", {})                # imdb -> {...}
    wd = st.setdefault("wd", {})                  # imdb -> wikidata
    PROVIDERS.update(st.get("providers", {})); KEYWORDS.update(st.get("keywords", {})); GENRES.update(st.get("genres", {}))
    _AWARD_LABELS.update(st.get("award_labels", {}))

    # 0. Test kluczy
    cfg = tm("/configuration")
    STATUS["tmdb_ok"] = bool(cfg)
    if not cfg:
        STATUS["notes"].append("TMDB nie odpowiada – sprawdź sekret TMDB_KEY (API Key albo Read Access Token).")
    STATUS["tmdb_key_kind"] = "bearer" if TMDB_KEY.startswith("eyJ") else "api_key"
    STATUS["tmdb_key_len"] = len(TMDB_KEY)
    for kind in ("movie", "tv"):
        for g in (tm(f"/genre/{kind}/list", language="pl-PL") or {}).get("genres", []):
            GENRES[str(g["id"])] = g["name"][:1].upper() + g["name"][1:]

    # 1. Filmweb – Twoje listy (publiczne API profilu)
    me = {"user": FW_USER, "ratings": [], "want": []}
    votes_cache = st.setdefault("fwvotes", {})   # "typ:id" -> {r, date, ts}
    seed_fw = os.path.join(ROOT, "seed", "fw_votes.json")   # pełny eksport z zakładki „Kinoteka import”
    if os.path.exists(seed_fw):
        try:
            with open(seed_fw, encoding="utf-8") as f:
                added = 0
                for v in json.load(f).get("votes", []):
                    key = f"{v['typ']}:{v['fw']}"
                    if v.get("r") and not (votes_cache.get(key) or {}).get("r"):
                        votes_cache[key] = {"r": v["r"], "date": entry_date({"timestamp": v.get("ts")}) if v.get("ts") else None,
                                            "ts": v.get("ts"), "fav": bool(v.get("fav"))}
                        added += 1
            log("Import z zakładki Filmweb – nowych ocen:", added)
        except Exception as e:
            log("Import z zakładki: błąd", e)
    fw_counts = {}
    for typ in ("film", "serial"):
        lst = fw_user_list("votes", typ)
        seen_ids = {x[0] for x in lst}
        top = fw_get(f"/user/{urllib.parse.quote(FW_USER)}/vote/{typ}/top") or []
        for it in top:   # druga lista (najwyżej oceniane) – Filmweb nie oddaje dalszych stron bez logowania
            if isinstance(it, list) and it and it[0] not in seen_ids:
                lst.append((it[0], it[1] if len(it) > 1 else None)); seen_ids.add(it[0])
        for key in list(votes_cache):   # oceny znalezione w poprzednich przebiegach zostają
            t_, fid_ = key.split(":")
            if t_ == typ and int(fid_) not in seen_ids and votes_cache[key].get("r"):
                lst.append((int(fid_), votes_cache[key].get("ts"))); seen_ids.add(int(fid_))
        fw_counts["votes/" + typ] = len(lst)
        def get_vote(it, typ=typ):
            fid, ts = it[0], it[1]
            key = f"{typ}:{fid}"
            c = votes_cache.get(key)
            if c and c.get("ts") == ts and c.get("r"):
                return key, c
            v = fw_get(f"/users/{FW_USER_ID}/votes/{typ}/{fid}") or {}
            d = entry_date(v) or entry_date({"timestamp": ts})
            return key, {"r": v.get("rate"), "date": d, "ts": ts, "fav": bool(v.get("favorite") or v.get("favourite"))}
        for key, v in pmap(get_vote, lst, 4):
            votes_cache[key] = v
            if v.get("r"):
                rec = {"fw": key.split(":")[1], "tv": typ == "serial", "r": int(v["r"]), "date": v.get("date")}
                if v.get("fav"):
                    rec["fav"] = True
                me["ratings"].append(rec)
    rated = {r["fw"] for r in me["ratings"]}
    for typ in ("film", "serial"):
        lst = fw_user_list("want2see", typ)
        fw_counts["want/" + typ] = len(lst)
        for fid, ts in lst:
            if str(fid) not in rated:
                me["want"].append({"fw": str(fid), "tv": typ == "serial", "date": entry_date({"timestamp": ts})})
    STATUS["filmweb"] = {"user_id": FW_USER_ID, "counts": fw_counts, "ratings": len(me["ratings"]), "want": len(me["want"])}
    log(f"Filmweb: ocen {len(me['ratings'])}, chcę zobaczyć {len(me['want'])}  {fw_counts}")
    if not me["ratings"] and st.get("me", {}).get("ratings"):
        log("UWAGA: Filmweb nic nie zwrócił – zostawiam poprzednie oceny.")
        STATUS["notes"].append("Filmweb nie zwrócił ocen – użyto poprzednich.")
        me = st["me"]

    # 2. Mapowanie Filmweb -> TMDB
    need = [r for r in me["ratings"] + me["want"] if r["fw"] not in fwmap]
    log("Do zmapowania z Filmwebu:", len(need))
    if need:
        for r in need:
            if not (fwinfo.get(r["fw"]) or {}).get("t"):
                info = fw_info(r["fw"]) or {}
                fwinfo[r["fw"]] = {"t": info.get("originalTitle") or info.get("title"), "pl": info.get("title"),
                                   "y": info.get("year"), "tv": r["tv"]}
        imdb_of = wikidata_imdb_for_filmweb([r["fw"] for r in need])
        def resolve(r):
            fid = r["fw"]
            key = None
            if fid in imdb_of:
                key = tmdb_find_imdb(imdb_of[fid])
            inf = fwinfo.get(fid, {})
            if not key and inf.get("t"):
                key = tmdb_search(inf["t"], inf.get("y"), r["tv"]) or (inf.get("pl") and tmdb_search(inf["pl"], inf.get("y"), r["tv"]))
            return fid, key
        for fid, key in pmap(resolve, need, 6):
            if key:
                fwmap[fid] = key
    for bucket in ("ratings", "want"):
        for r in me[bucket]:
            r["id"] = fwmap.get(r["fw"])
            inf = fwinfo.get(r["fw"]) or {}
            if not r["id"]:
                r["t"], r["y"] = inf.get("pl") or inf.get("t"), inf.get("y")
    log("Niezmapowane:", sum(1 for r in me["ratings"] + me["want"] if not r["id"]))

    # 3. Katalog TMDB
    keys = set()
    for kind, mv, pre in (("movie", MIN_VOTES_MOVIE, "m"), ("tv", MIN_VOTES_TV, "t")):
        ids = tmdb_discover(kind, mv)
        log(f"TMDB discover {kind}: {len(ids)}")
        keys |= {pre + str(i) for i in ids}
    keys |= {r["id"] for r in me["ratings"] + me["want"] if r["id"]}
    # 3'. więcej kina polskiego i europejskiego (niższy próg głosów niż globalny)
    eu_before = len(keys)
    for kind, pre in (("movie", "m"), ("tv", "t")):
        keys |= {pre + str(i) for i in tmdb_discover_country(kind, "PL", 40 if kind == "movie" else 20, 10)}
        for c in EU_COUNTRIES:
            keys |= {pre + str(i) for i in tmdb_discover_country(kind, c, 250 if kind == "movie" else 120, 3 if kind == "movie" else 2)}
    log(f"Kino polskie/europejskie: dodatkowych kandydatów {len(keys) - eu_before}")
    # 3a. Twoje serwisy: popularne teraz + świeże premiery i nowe sezony; zapamiętaj, kiedy tytuł pierwszy raz pojawił się w serwisie
    today = time.strftime("%Y-%m-%d")
    seen = st.setdefault("pvseen", {})
    base = st.get("pvseen_base")
    svc_found = {}
    d120 = time.strftime("%Y-%m-%d", time.gmtime(NOW - 120 * 86400)); d40 = time.strftime("%Y-%m-%d", time.gmtime(NOW - 40 * 86400))
    for prov in SERVICES:
        for kind, pre, extra in (("movie", "m", {}), ("movie", "m", {"primary_release_date.gte": d120}),
                                 ("tv", "t", {}), ("tv", "t", {"air_date.gte": d40})):
            for i in tmdb_discover_service(kind, prov, 5, **extra):
                svc_found.setdefault(pre + str(i), set()).add(prov)
    for k, provs in svc_found.items():
        for prov in provs:
            sk = f"{k}|{prov}"
            if sk not in seen:
                seen[sk] = today if base else "0"
    if not base:
        st["pvseen_base"] = today
    keys |= set(svc_found)
    # 3b. Świeże filmy festiwalowe (Cannes, Wenecja, Berlinale, Oscary, EFA) – często mają jeszcze mało głosów w TMDB
    fest = st.setdefault("festkeys", {})
    if NOW - st.get("fest_ts", 0) > 3 * 86400:
        rows = wd_query("""SELECT DISTINCT ?imdb WHERE {
  { ?item wdt:P1411 ?aw } UNION { ?item wdt:P166 ?aw }
  ?aw rdfs:label ?l . FILTER(LANG(?l) = "en")
  FILTER(REGEX(?l, "^(Palme d.Or|Golden Lion|Golden Bear|Academy Award for Best Picture|Academy Award for Best International Feature Film|European Film Award for Best Film|Grand Prix [(]Cannes|Silver Bear|Silver Lion|Jury Prize [(]Cannes)"))
  ?item wdt:P577 ?d . FILTER(YEAR(?d) >= """ + str(time.gmtime(NOW).tm_year - 2) + """)
  ?item wdt:P345 ?imdb .
}""")
        if rows is not None:
            st["fest_ts"] = NOW
            for r in rows:
                im = r["imdb"]["value"]
                if im not in fest:
                    fest[im] = None
    for im in [i for i, v in fest.items() if v is None][:150]:
        if time_left() < 40:
            break
        fest[im] = tmdb_find_imdb(im) or ""
    keys |= {v for v in fest.values() if v}
    log("Festiwale: filmów", sum(1 for v in fest.values() if v))
    log(f"Serwisy: tytułów {len(svc_found)}, nowo zauważonych w serwisie dziś: {sum(1 for v in seen.values() if v == today)}")
    if len(keys) < 50 and titles:  # awaria TMDB – nie kasuj katalogu
        keys |= set(titles)
    todo = [k for k in keys if k not in titles or "_kn" not in titles[k] or NOW - titles[k].get("_ts", 0) > TMDB_REFRESH_DAYS * 86400
            or (k[0] == "t" and ("ss" not in titles[k] or "tt" not in titles[k])) or (k in svc_found and ("rd" not in titles[k] or NOW - titles[k].get("_ts", 0) > 4 * 86400))]   # serwisy: świeże daty sezonów
    todo.sort(key=lambda k: titles.get(k, {}).get("_ts", 0))
    log("TMDB szczegóły do pobrania:", len(todo))
    for i in range(0, len(todo), 500):
        if time_left() < 25:
            log("TMDB: koniec budżetu czasu – reszta w kolejnym przebiegu")
            break
        for d in pmap(tmdb_details, todo[i:i + 500], 12):
            if d:
                titles[d["id"]] = d
        log(f"  {min(i + 500, len(todo))}/{len(todo)}")
        if i % 3000 == 0:
            save_state(st)
    save_state(st)

    # 4. IMDb (szybkie i najważniejsze – przed wolniejszymi źródłami)
    imdbs = [titles[k]["imdb"] for k in keys if k in titles and titles[k].get("imdb")]
    imdb = imdb_ratings()
    if imdb:
        st["imdb"] = {k: v for k, v in imdb.items() if k in set(imdbs)}
    imdb = st.get("imdb", {})

    # 4b. Gust podobnych widzów (MovieLens) – przeliczany co noc, bo zmieniają się Twoje oceny
    if time_left() > 35:
        try:
            sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
            from movielens import compute_cf
            my = {int(r["id"][1:]): r["r"] for r in me["ratings"] if (r.get("id") or "").startswith("m") and r.get("r")}
            cat_m = {int(k[1:]) for k in keys if k.startswith("m")}
            cf, tw = compute_cf(os.path.join(ROOT, "ml"), my, cat_m)
            if cf:
                st["cf"] = {str(k): v for k, v in cf.items()}
            if tw:
                st["tw"] = {str(k): v for k, v in tw.items()}
            STATUS["movielens"] = {"titles": len(cf), "twins": len(tw), "my_matched": len(my)}
        except Exception as e:
            log("MovieLens: błąd", e)
            STATUS["notes"].append(f"MovieLens: {type(e).__name__}: {str(e)[:120]}")
    cfmap = st.get("cf", {}); twmap = st.get("tw", {})

    # 5. Wikidata (nagrody + id Filmwebu) – dla nowych i co 30 dni
    if st.get("aw_ver") != 2:
        for v in wd.values():
            v["_ts"] = 0
        st["aw_ver"] = 2
    stale = [i for i in imdbs if i not in wd or NOW - wd[i].get("_ts", 0) > 30 * 86400]
    log("Wikidata do odświeżenia:", len(stale))
    res = wikidata_enrich(stale)
    for i, e in res.items():   # tylko faktycznie sprawdzone
        e["_ts"] = NOW
        wd[i] = e
    save_state(st)
    for fid, k in fwmap.items():  # z mapowania Twoich ocen też znamy id Filmwebu
        im = titles.get(k, {}).get("imdb")
        if im and im in wd and not wd[im].get("fw"):
            wd[im]["fw"] = fid

    # 6. Oceny Filmwebu dla katalogu
    fw_ids = {}
    svc_new = {}
    cutoff = time.strftime("%Y-%m-%d", time.gmtime(NOW - 60 * 86400))
    for sk, dt in st.get("pvseen", {}).items():
        if dt != "0" and dt >= cutoff and dt != st.get("pvseen_base"):
            k, prov = sk.split("|"); svc_new.setdefault(k, {})[prov] = dt
    for k in keys:
        t = titles.get(k)
        if t and t.get("imdb") and wd.get(t["imdb"], {}).get("fw"):
            fw_ids[k] = wd[t["imdb"]]["fw"]
    for fid, k in fwmap.items():
        fw_ids.setdefault(k, fid)
    # 5b. Tytuły bez identyfikatora Filmwebu – szukaj w Filmwebie (tytuł + typ + rok)
    fws = st.setdefault("fwsearch", {})   # key -> [fid lub "", ts]
    def norm(x):
        return re.sub(r"[^a-z0-9]+", "", (x or "").lower())
    def find_fw(k):
        t = titles[k]; want = "serial" if k[0] == "t" else "film"; y = t.get("y")
        if not y:
            return k, ""
        qs = [q for q in dict.fromkeys([t.get("ot") or t.get("t"), t.get("t")]) if q]
        for q in qs:
            r = fw_get("/live/search?query=" + urllib.parse.quote(q))
            if r is None:
                return k, None
            for h in [h for h in r.get("searchHits", []) if h.get("type") == want][:3]:
                inf = fw_info(h["id"])
                if not inf or not inf.get("year"):
                    continue
                dy = abs(inf["year"] - y)
                if dy == 0 or (dy == 1 and norm(h.get("matchedTitle")) in (norm(t.get("ot")), norm(t.get("t")))):
                    return k, str(h["id"])
        return k, ""
    need = [k for k in keys if k in titles and k not in fw_ids and (k not in fws or (not fws[k][0] and NOW - fws[k][1] > 60 * 86400))]
    need.sort(key=lambda k: -(titles[k].get("pop") or 0))
    found = 0
    for i in range(0, min(len(need), FW_SEARCH_DAILY), 100):
        if time_left() < 30:
            break
        for k, fid in pmap(find_fw, need[i:i + 100], 4):
            if fid is None:
                continue
            fws[k] = [fid, NOW]
            found += bool(fid)
    for k, (fid, _) in fws.items():
        if fid:
            fw_ids.setdefault(k, fid)
    log(f"Filmweb wyszukiwanie: sprawdzono {min(len(need), FW_SEARCH_DAILY)}, znaleziono {found}, łącznie z Filmwebem {len(fw_ids)}")
    fw_todo = [f for f in set(fw_ids.values()) if f not in fwr or NOW - fwr[f].get("_ts", 0) > 14 * 86400
               or (fwr[f].get("n", 0) >= 30 and "sd" not in fwr[f])]   # dociągnij rozkład ocen
    fw_todo.sort(key=lambda f: fwr.get(f, {}).get("_ts", 0))
    fw_todo = fw_todo[:FW_RATING_DAILY]
    log("Filmweb oceny do pobrania:", len(fw_todo))
    def get_fwr(f):
        r = fw_rating(f)
        if not r:
            return f, {"_ts": NOW}
        v = {"r": round(r.get("rate", 0), 1), "n": r.get("count", 0), "_ts": NOW}
        h = [r.get(f"countVote{i}", 0) or 0 for i in range(1, 11)]
        tot = sum(h)
        if tot >= 30:
            m = sum((i + 1) * c for i, c in enumerate(h)) / tot
            v["sd"] = round((sum(c * (i + 1 - m) ** 2 for i, c in enumerate(h)) / tot) ** .5, 2)   # polaryzacja
            v["p9"] = round((h[8] + h[9]) / tot, 3)                                                  # udział 9–10
        return f, v
    for i in range(0, len(fw_todo), 100):
        if time_left() < 8:
            log("Filmweb: koniec budżetu czasu – reszta w kolejnym przebiegu")
            break
        for f, v in pmap(get_fwr, fw_todo[i:i + 100], 4):
            if v.get("r") or time_left() > 3:   # nie zapisuj pustych wyników z odcięcia budżetu
                fwr[f] = v

    # 6. OMDb (Rotten Tomatoes, Metacritic) – wspólny limit dzienny dla wszystkich przebiegów
    if st.get("om_ver") != 2:   # usuń wpisy zatrute przez wcześniejsze odpowiedzi „limit wyczerpany”
        for i in [i for i, v in om.items() if set(v) == {"_ts"}]:
            del om[i]
        st["om_ver"] = 2
    def omdb_probe():   # jedno zapytanie: czy klucz działa (OMDb zwraca 401 z opisem błędu)
        try:
            with urllib.request.urlopen(f"https://www.omdbapi.com/?i=tt0111161&apikey={OMDB_KEY}", timeout=20) as r:
                return json.loads(r.read()).get("Response") == "True", ""
        except urllib.error.HTTPError as e:
            try:
                return False, json.loads(e.read()).get("Error", str(e.code))
            except Exception:
                return False, str(e.code)
        except Exception as e:
            return False, "sieć: " + type(e).__name__
    ok_key, why = omdb_probe() if OMDB_KEY else (False, "")
    if OMDB_KEY and not ok_key:
        STATUS["omdb"] = {"error": why or "klucz odrzucony"}
        log("OMDb: klucz nie działa –", why)
    if OMDB_KEY and ok_key:
        day = time.strftime("%Y-%m-%d", time.gmtime(NOW))
        used = st.get("om_day", {}).get(day, 0)
        left = max(0, OMDB_DAILY - used)
        cand = sorted({titles[k]["imdb"] for k in keys if k in titles and titles[k].get("imdb")},
                      key=lambda i: (i in om, -(imdb.get(i, (0, 0))[1] or 0)))
        cand = [i for i in cand if i not in om or NOW - om[i]["_ts"] > 90 * 86400][:left]
        got = 0
        for j in range(0, len(cand), 100):
            if time_left() < 30 or STATUS.get("omdb", {}).get("error"):
                break
            for i, v in zip(cand[j:j + 100], pmap(omdb, cand[j:j + 100], 4)):
                used += 1
                if v is not None:
                    om[i] = v; got += 1
        st["om_day"] = {day: used}
        STATUS.setdefault("omdb", {}).update({"today": used, "with_rt": sum(1 for v in om.values() if "rt" in v), "checked": len(om)})
        log(f"OMDb: zapytań dziś {used}/{OMDB_DAILY}, zapisanych {got}, z RT łącznie {STATUS['omdb']['with_rt']}", STATUS["omdb"].get("error", ""))
    else:
        STATUS["omdb"] = {"error": "brak klucza OMDB_KEY"}

    # 6c. Kolory plakatów – jasność, nasycenie, ciepło (klimat obrazu)
    pc = st.setdefault("poster", {})
    try:
        from PIL import Image
        def poster_stats(path):
            try:
                req = urllib.request.Request("https://image.tmdb.org/t/p/w92" + path, headers={"User-Agent": "Kinoteka"})
                with urllib.request.urlopen(req, timeout=15) as r:
                    im = Image.open(io.BytesIO(r.read())).convert("RGB").resize((24, 36))
                px = list(im.getdata()); n = len(px)
                hsv = list(im.convert("HSV").getdata())
                bright = sum(.299 * a + .587 * b + .114 * c for a, b, c in px) / n / 255
                sat = sum(x[1] for x in hsv) / n / 255
                warm = sum((a - c) for a, b, c in px) / n / 255
                return path, [round(bright, 3), round(sat, 3), round(warm, 3)]
            except Exception:
                return path, None
        ptodo = [titles[k]["p"] for k in keys if k in titles and titles[k].get("p") and titles[k]["p"] not in pc][:POSTER_DAILY]
        for i in range(0, len(ptodo), 200):
            if time_left() < 26:
                break
            for path, v in pmap(poster_stats, ptodo[i:i + 200], 12):
                if v:
                    pc[path] = v
        log("Plakaty: przeanalizowano", len(ptodo), "łącznie", len(pc))
    except ImportError:
        log("Plakaty: brak biblioteki Pillow")

    # 6a. Polskie opisy z Filmwebu dla tytułów bez polskiego opisu w TMDB
    fwd = st.setdefault("fwdesc", {})
    def is_pl(t):
        ov = t.get("ov") or ""
        return t.get("_ovl") == "pl" or bool(re.search("[ąćęłńśźż]", ov))
    dtodo = [k for k in fw_ids if k in titles and not is_pl(titles[k]) and fw_ids[k] not in fwd]
    dtodo.sort(key=lambda k: -(titles[k].get("pop") or 0))
    def get_desc(k):
        r = fw_get(f"/film/{fw_ids[k]}/description")
        return fw_ids[k], (r or {}).get("synopsis") if r is not None else None
    for i in range(0, min(len(dtodo), FW_DESC_DAILY), 100):
        if time_left() < 22:
            break
        for f, syn in pmap(get_desc, dtodo[i:i + 100], 4):
            if syn is not None or time_left() > 3:
                fwd[f] = (syn or "").strip()
    log("Filmweb opisy: pobrano", min(len(dtodo), FW_DESC_DAILY), "brakujących przed:", len(dtodo))

    # 6a2. Polskie gatunki z Filmwebu (dokładniejsze niż TMDB: dramat sądowy, szpiegowski, psychologiczny…)
    fwp = st.setdefault("fwprev", {}); fwgn = st.setdefault("fwgenres", {})
    rated_keys = {r.get("id") for r in me.get("ratings", []) if r.get("id")} | {w.get("id") for w in me.get("want", []) if w.get("id")}
    gtodo = [k for k in fw_ids if k in titles and str(fw_ids[k]) not in fwp]
    gtodo.sort(key=lambda k: (k not in rated_keys, -(titles[k].get("pop") or 0)))
    def get_prev(k):
        r = fw_get(f"/film/{fw_ids[k]}/preview")
        if r is None:
            return fw_ids[k], None
        gs = []
        for g in r.get("genres") or []:
            gid = g.get("id")
            if isinstance(gid, int):
                gs.append(gid)
                nm = (g.get("name") or {}).get("text")
                if nm: fwgn[str(gid)] = nm
        return fw_ids[k], gs
    done_g = 0
    for i in range(0, min(len(gtodo), FW_PREV_DAILY), 100):
        if time_left() < 24:
            break
        for f, gs in pmap(get_prev, gtodo[i:i + 100], 4):
            if gs is not None:
                fwp[str(f)] = gs; done_g += 1
    log("Filmweb gatunki: pobrano", done_g, "brakujących przed:", len(gtodo), "łącznie", len(fwp))

    # 6b. Krytycy Filmwebu – 10 najbliższych Twoim ocenom + ich głosy
    crit_top, crit_per = [], {}
    if time_left() > 20:
        try:
            sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
            import critics
            my_f = {r["fw"]: r["r"] for r in me["ratings"] if not r.get("tv") and r.get("r")}
            cand = sorted((k for k in fw_ids if k.startswith("m") and k in titles),
                          key=lambda k: -(imdb.get(titles[k].get("imdb") or "", (0, 0))[1] or titles[k].get("tv", 0)))
            crit_top, crit_per = critics.run(fw_get, pmap, time_left, log, st, my_f, [fw_ids[k] for k in cand], max_calls=4000)
            STATUS["critics"] = {"top": len(crit_top), "films": len(crit_per)}
        except Exception as e:
            log("Krytycy: błąd", e)
            STATUS["notes"].append(f"Krytycy: {type(e).__name__}: {str(e)[:120]}")
    save_state(st)

    # 8. Zapis danych dla aplikacji
    catalog, overviews, texts = [], {}, {}
    SKIP_TV = {10763, 10764, 10767}   # wiadomości, reality, talk-show
    for k in sorted(keys):
        t = titles.get(k)
        if not t:
            continue
        mine_ids = {r.get("id") for r in me["ratings"] + me["want"]}
        if k not in mine_ids:
            if k.startswith("m") and t.get("len") and t["len"] < 40:
                continue   # krótkie metraże, teledyski
            if k.startswith("t") and (SKIP_TV & set(t.get("g") or []) or t.get("tt") in ("r", "k", "n", "v")):
                continue
        KEYWORDS.update(t.get("_kn") or {})
        PROVIDERS.update(t.get("_pn") or {})
        o = {x: y for x, y in t.items() if not x.startswith("_") and x != "ov" and y not in (None, [], {}, "")}
        if o.get("tt") == "s":
            del o["tt"]
        if k.startswith("m"):
            o.pop("status", None)
        if o.get("a"):
            o["a"] = o["a"][:5]
        if o.get("w"):
            o["w"] = o["w"][:2]
        im = t.get("imdb")
        if im and im in imdb:
            o["ir"], o["iv"] = imdb[im]
        f = fw_ids.get(k)
        if f:
            o["fw"] = f
            if fwr.get(f, {}).get("r"):
                o["fr"], o["fn"] = fwr[f]["r"], fwr[f]["n"]
                if "sd" in fwr[f]:
                    o["fsd"], o["f9"] = fwr[f]["sd"], fwr[f]["p9"]
        if im and im in om:
            for x in ("rt", "mc"):
                if x in om[im]:
                    o[x] = om[im][x]
        w = wd.get(im or "", {})
        if w.get("win"): o["aw"] = w["win"]
        if w.get("nom"): o["an"] = w["nom"]
        if w.get("wl"): o["awl"] = w["wl"]
        if im and om.get(im, {}).get("awt"): o["awt"] = om[im]["awt"]
        if k in svc_new: o["pa"] = svc_new[k]
        fgs = st.get("fwprev", {}).get(str(f)) if f else None
        if fgs: o["fg"] = fgs
        if t.get("p") and t["p"] in st.get("poster", {}): o["pc"] = st["poster"][t["p"]]
        for prov in svc_found.get(k, ()):   # serwis potwierdzony przez wyszukiwanie po serwisie
            o.setdefault("pv", {})[prov] = "s"
        cp = crit_per.get(str(f)) if f else None
        if cp:
            if cp.get("avg"): o["cra"], o["crn"] = cp["avg"], cp["n"]
            if cp.get("top"): o["ctop"] = cp["top"]
        if k.startswith("m") and k[1:] in cfmap:
            o["cf"], o["cfs"] = cfmap[k[1:]]
        if k.startswith("m") and k[1:] in twmap:
            o["tw"], o["twn"] = twmap[k[1:]]
        catalog.append(o)
        ovt = t.get("ov", "")
        fdesc = st.get("fwdesc", {}).get(fw_ids.get(k) or "")
        if fdesc and not (t.get("_ovl") == "pl" or re.search("[ąćęłńśźż]", ovt or "")):
            ovt = fdesc
        overviews.setdefault(str(hash_shard(k)), {})[k] = ovt
        kwn = KEYWORDS
        texts[k] = " | ".join(x for x in [t.get("t") or "", t.get("ot") or "",
                                            ", ".join(GENRES.get(str(g), "") for g in t.get("g") or []),
                                            ", ".join(st.get("fwgenres", {}).get(str(g), "") for g in (fgs or [])),
                                            ", ".join(kwn.get(str(x), "") for x in (t.get("k") or [])[:20]),
                                            (ovt or "")[:700]] if x)
    # 7. Rozumienie treści (wektory znaczeń opisów) – osie treści + podobieństwo do Twoich ocen
    try:
        sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
        import embed
        myr = {r["id"]: r["r"] for r in me["ratings"] if r.get("id") and r.get("r")}
        emb, ekind = embed.run(texts, myr, ROOT, log)
        for o in catalog:
            e = emb.get(o["id"])
            if e:
                o["ev"] = e["ev"]
                if "em" in e: o["em"] = e["em"]
        STATUS["content"] = {"kind": ekind, "titles": sum(1 for o in catalog if o.get("em"))}
    except Exception as e:
        log("Treść: błąd", e)
        STATUS["notes"].append(f"Treść: {type(e).__name__}: {str(e)[:120]}")
    used_kw = {str(x) for o in catalog for x in o.get("k", [])}
    meta = {
        "updated": time.strftime("%Y-%m-%d %H:%M", time.gmtime()) + " UTC",
        "genres": GENRES, "keywords": {k: v for k, v in KEYWORDS.items() if k in used_kw},
        "providers": {k: v for k, v in PROVIDERS.items()}, "count": len(catalog),
        "fwgenres": st.get("fwgenres", {}),
        "sources": {"omdb": bool(OMDB_KEY)},
    }
    os.makedirs(os.path.join(DATA, "ov"), exist_ok=True)
    write_json("catalog.json", catalog)
    write_json("me.json", me)
    write_json("meta.json", meta)
    write_json("critics.json", crit_top)
    STATUS["catalog"] = len(catalog)
    STATUS["minutes"] = round((time.time() - START) / 60, 1)
    STATUS["coverage"] = {"imdb": sum(1 for o in catalog if o.get("ir")), "filmweb": sum(1 for o in catalog if o.get("fr")),
                          "rt": sum(1 for o in catalog if o.get("rt") is not None), "awards_checked": len(wd),
                          "providers": sum(1 for o in catalog if o.get("pv"))}
    STATUS["updated"] = meta["updated"]
    write_json("status.json", STATUS)
    for s, v in overviews.items():
        write_json(f"ov/{s}.json", v)
    st["providers"], st["keywords"], st["genres"], st["me"] = PROVIDERS, KEYWORDS, GENRES, me
    st["award_labels"] = _AWARD_LABELS
    save_state(st)
    log(f"Gotowe: katalog {len(catalog)}, ocen {len(me['ratings'])}, chcę zobaczyć {len(me['want'])}")

def hash_shard(key):
    return int(key[1:]) % 32

if __name__ == "__main__":
    main()
