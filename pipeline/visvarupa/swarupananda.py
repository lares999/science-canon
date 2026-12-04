"""Swami Swarupananda's Srimad-Bhagavad-Gita (Advaita Ashrama, 1909; public domain) → a verse-level English overlay
for the Bhagavad Gītā pack: `packs/bhagavad-gita/english/swarupananda-1909/bg.jsonl`.

`visvarupa gloss swarupananda` fetches the eighteen chapter pages of the sacred-texts.com etext into the gitignored
`data/raw/swarupananda-1909/` (FETCH.json: url, sha256), keeps ONLY the numbered translation paragraphs (`12.` or
`4-6.`, with the continuation lines a page break splits off) – never the notes, which sacred-texts prints after the
verses, nor the word-glosses inside them – and aligns them to the `bg:` spine by chapter + verse number. A chapter is
aligned only when its numbering runs 1…N without gaps and either matches the spine's verse count, or falls one short
because the pack numbers a verse the edition leaves out (13.1, Arjuna's question): then every 'X said:' line of the
edition must agree with the pack's speaker of the verse it precedes. Verses rendered together (`4-6.`) give each
verse of the span the same English, with `span` = [first, last].

sacred-texts.com may refuse automated clients (HTTP 403 from its CDN). The command never works around that: save
the pages sbg06.htm … sbg23.htm from a browser into data/raw/swarupananda-1909/ and run it again – present files
are kept, hashed and recorded in FETCH.json (`via: "manual"`).
"""

from __future__ import annotations

import gzip
import html
import re
import time
import unicodedata
import urllib.error
import urllib.request
from collections import Counter
from datetime import date
from pathlib import Path

from .english import overlay_path, write_overlay
from .util import read_json, repo_root, sha256_bytes, sha256_file, write_json

KEY = "swarupananda-1909"
SRC = "src:swarupananda-1909"
SLUG, CORPUS = "bhagavad-gita", "bg"
ORIGIN = "https://sacred-texts.com/hin/sbg/"
UA = "visvarupa-fetch/0.1 (+open-source research pipeline)"
SOURCE = {
    "id": SRC, "role": "gloss", "lang": "en", "url": ORIGIN, "author": "Swami Swarupananda",
    "title": "Srimad-Bhagavad-Gita, tr. Swami Swarupananda (Advaita Ashrama, 1909); etext sacred-texts.com",
    "licence": "Public domain (published 1909)", "redistribute": True,
}
NOTES = ("The verse-by-verse translation only: Swarupananda's notes, commentary and word-glosses are not imported. "
         "Aligned to the bg: spine by chapter + verse number by `visvarupa gloss swarupananda` (data/raw/"
         "swarupananda-1909/FETCH.json; sha256 = sha256 over the eighteen chapter pages' sha256 in chapter order). "
         "sacred-texts.com records a debate over whether Sister Nivedita (Margaret Noble) wrote this translation "
         "under Swarupananda's byline.")
ORDINALS = {w: i for i, w in enumerate(
    ["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth", "eleventh",
     "twelfth", "thirteenth", "fourteenth", "fifteenth", "sixteenth", "seventeenth", "eighteenth"], 1)}
SPEAKERS = {"dhritarashtra": "dhritarashtra", "sanjaya": "sanjaya", "arjuna": "arjuna", "the blessed lord": "krishna",
            "sri bhagavan": "krishna", "the lord": "krishna", "krishna": "krishna"}

VERSE_RE = re.compile(r"^(\d{1,2})(?:\s*[-–]\s*(\d{1,2}))?\.\s+(\S.*)$", re.DOTALL)
SPEAKER_RE = re.compile(r"^([A-Z][^.:;!?]{1,40}?) said\s*:$")
END_RE = re.compile(r"^(the end of\b|thus in the|here the bhagavad|om!? peace|footnotes\b)", re.IGNORECASE)  # colophons
NOTES_RE = re.compile(r"(?is)<a\s+name=\"?fn_\d+|<h[1-6][^>]*>\s*footnotes|<[a-z]+[^>]*\bid=\"?fn-[^\">]*\"?")
HEADING_RE = re.compile(r"(?is)<h[1-6][^>]*>\s*([a-z]+)\s+chapter\s*</h[1-6]>")


def page(chapter: int) -> str:
    """sbg06.htm = First Chapter … sbg23.htm = Eighteenth (sbg00–05: title, preface, contents, front matter)."""
    return f"sbg{chapter + 5:02d}.htm"


# ------------------------------------------------------------------------------------------------ fetch
def _get(url: str, timeout: int = 60) -> tuple[bytes, str]:
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read(), r.geturl()


def fetch(raw: Path | None = None, network: bool = True) -> dict:
    """The eighteen chapter pages → data/raw/swarupananda-1909/ + FETCH.json. Resumable: present files (fetched
    earlier, or saved by hand from a browser) are kept and hashed. A page the site refuses is reported, not retried
    through any other route."""
    from .itihasa import raw_dir
    from .util import log

    d = raw or raw_dir(KEY)
    d.mkdir(parents=True, exist_ok=True)
    fp = d / "FETCH.json"
    prev = {f["file"]: f for f in (read_json(fp)["files"] if fp.exists() else [])}
    files, refused = [], {}
    for c in range(1, 19):
        name, url = page(c), ORIGIN + page(c)
        dest = d / name
        if dest.exists() and dest.stat().st_size:
            files.append({"via": "manual", "url": url, **prev.get(name, {}), "file": name,
                          "bytes": dest.stat().st_size, "sha256": sha256_file(dest)})
            continue
        if not network or refused:  # one refusal is the site's answer for every page: do not hammer it
            refused.setdefault(name, "not attempted")
            continue
        try:
            data, got = _get(url)
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            refused[name] = f"{type(exc).__name__} {getattr(exc, 'code', '')}".strip()
            log(f"  {name}: {refused[name]} from {url}")
            continue
        time.sleep(1)  # polite
        dest.write_bytes(data)
        files.append({"file": name, "url": got, "via": "fetch", "bytes": len(data), "sha256": sha256_bytes(data)})
    if files:
        old = read_json(fp) if fp.exists() else {}
        write_json(fp, {"source": KEY, "title": SOURCE["title"], "licence": SOURCE["licence"], "redistribute": True,
                        "retrieved": old.get("retrieved") or date.today().isoformat(), "origin": ORIGIN,
                        "files": files})
    return {"source": KEY, "dir": d.as_posix(), "files": len(files), "bytes": sum(f["bytes"] for f in files),
            "missing": refused,
            **({"hint": f"the site refused the download: save {', '.join(sorted(refused)[:2])} … from {ORIGIN} in a "
                        f"browser into {d.as_posix()}/ (same file names), then run `visvarupa gloss swarupananda` "
                        "again"} if refused else {})}


# ------------------------------------------------------------------------------------------------ parse
def decode(b: bytes) -> str:
    if b[:2] == b"\x1f\x8b":  # an archived capture keeps the site's gzip transfer encoding
        b = gzip.decompress(b)
    try:
        return b.decode("utf-8")
    except UnicodeDecodeError:
        return b.decode("cp1252", errors="replace")


NOTE_CALL_RE = re.compile(r"(?is)<a\b[^>]*(?:href=\"?[^\">]*#fn[-_][^\">]*\"?|data-footnote-ref)[^>]*>.*?</a>")
PAGE_NO_RE = re.compile(r"(?is)<(font|a)\b[^>]*>\s*p\.\s*\d+\s*</\1>")  # page numbers of the printed book


def _text(fragment: str) -> str:
    s = NOTE_CALL_RE.sub(" ", fragment)  # the note numbers (the notes themselves are never read)
    s = PAGE_NO_RE.sub(" ", s)
    s = re.sub(r"(?s)<[^>]+>", " ", s)
    s = html.unescape(s).replace("\xa0", " ").replace("[paragraph continues]", " ")
    s = re.sub(r"^\s*p\.\s*\d+\s*$", " ", s)
    return unicodedata.normalize("NFC", re.sub(r"\s+", " ", s).strip())


def parse_chapter(raw: bytes | str) -> dict:
    """One chapter page → {chapter, items: [{from, to, speaker, en}], stats}. Notes are cut off unread."""
    t = decode(raw) if isinstance(raw, bytes) else raw
    i = t.lower().find("<body")
    body = t[i:] if i >= 0 else t
    st: Counter = Counter()
    m = HEADING_RE.search(body)
    chapter = ORDINALS.get(m.group(1).lower()) if m else None
    if m:  # site navigation and the book's running title come before the chapter heading
        body = body[m.end():]
    n = NOTES_RE.search(body)
    if n:
        body = body[:n.start()]
    items: list[dict] = []
    speaker, ended = None, False
    for k, para in enumerate(re.split(r"(?i)<p\b", body)):
        attrs, _, inner = para.partition(">") if k else ("", "", para)
        s = _text(inner)
        if not re.search(r"[A-Za-z]", s):  # empty, or a stray bracket of the etext
            continue
        if ended or re.search(r"(?i)align=\"?center", attrs) or END_RE.match(s) or s.isupper():
            ended = ended or bool(END_RE.match(s))
            st["skipped"] += 1
            continue
        sm, vm = SPEAKER_RE.match(s), VERSE_RE.match(s)
        if sm:
            speaker = sm.group(1)
            st["speaker_lines"] += 1
        elif vm:
            a = int(vm.group(1))
            items.append({"from": a, "to": int(vm.group(2) or a), "speaker": speaker, "en": vm.group(3).strip()})
            speaker = None
        elif items and speaker is None:  # the rest of a verse a page break split off
            items[-1]["en"] += " " + s
            st["continued"] += 1
        elif not items and speaker:  # a turn the edition prints before its verse 1 without a number (13: Arjuna)
            items.append({"from": 0, "to": 0, "speaker": speaker, "en": s})
            speaker = None
            st["unnumbered"] += 1
        else:
            st["stray"] += 1
    st["items"], st["grouped"] = len(items), sum(1 for x in items if x["to"] > x["from"])
    return {"chapter": chapter, "items": items, "stats": dict(st)}


def _speaker_key(name: str) -> str:
    s = unicodedata.normalize("NFD", name)
    return "".join(ch for ch in s if not unicodedata.combining(ch)).lower().strip()


# ------------------------------------------------------------------------------------------------ align
def align(chapters: dict[int, list[dict]], verses: dict[int, list[int]], speakers: dict[str, str],
          pid: str = "gita") -> tuple[list[dict], dict]:
    """(records, report). `verses`: chapter → spine verse numbers; `speakers`: locus → pack speaker id."""
    recs: list[dict] = []
    report: dict = {"chapters": {}, "aligned": 0, "unaligned": []}
    for c in sorted(verses):
        V = sorted(verses[c])
        items = chapters.get(c) or []
        lead = bool(items) and items[0]["from"] == 0  # an unnumbered opening turn (13: Arjuna's question)
        exp, skipped, bad = 0 if lead else 1, [], []
        for it in items:
            if it["to"] < it["from"] or it["from"] < exp:
                bad.append(f"{exp - 1}→{it['from']}")
            skipped += range(exp, it["from"])  # a number the edition never prints (its sense sits in a neighbour)
            exp = max(exp, it["to"] + 1)
        n = exp - 1  # the edition's last verse number
        best, why = None, ""
        if not items:
            why = "chapter page missing or unparsed"
        elif bad:
            why = f"edition numbering runs backwards / overlaps at {', '.join(bad[:5])}"
        elif V != list(range(1, len(V) + 1)):
            why = "spine verses are not numbered 1…N"
        # offset 0: same count (skipped numbers allowed: those verses stay unaligned). offset 1: the edition is one
        # short – either it leaves out the pack's verse 1 or prints it unnumbered – never with skips, and only when
        # its 'said:' lines confirm the shift
        for off in (0, 1):
            if best is not None or why or n + off != len(V) or (off and skipped) or (lead and not off):
                continue
            agree, disagree = 0, []
            for it in items:
                if not it["speaker"]:
                    continue
                want = SPEAKERS.get(_speaker_key(it["speaker"]))
                got = speakers.get(f"{CORPUS}:{c}.{it['from'] + off}")
                if want and got == f"{pid}:person/{want}":
                    agree += 1
                else:
                    disagree.append(f"{it['speaker']!r} before {c}.{it['from']} ≠ pack {got} at {c}.{it['from'] + off}")
            if not disagree and (off == 0 or agree):
                best = off
            else:
                why = "; ".join(disagree[:3]) or f"offset {off}: no speaker line to confirm it"
        n_ed = n + (1 if lead else 0)  # verses the edition renders
        if best is None:
            why = why or f"edition renders {n_ed} verses, spine has {len(V)}"
            report["chapters"][str(c)] = {"edition_last_verse": n_ed, "spine_verses": len(V), "aligned": 0, "why": why}
            report["unaligned"] += [f"{CORPUS}:{c}.{v}" for v in V]
            continue
        got = 0
        for it in items:
            lo, hi = it["from"] + best, it["to"] + best
            span = [f"{CORPUS}:{c}.{lo}", f"{CORPUS}:{c}.{hi}"] if hi > lo else None
            for v in range(lo, hi + 1):
                recs.append({"locus": f"{CORPUS}:{c}.{v}", "en": it["en"], "src": SRC, **({"span": span} if span else {})})
                got += 1
        covered = {r["locus"] for r in recs}
        missing = [v for v in V if f"{CORPUS}:{c}.{v}" not in covered]
        report["unaligned"] += [f"{CORPUS}:{c}.{v}" for v in missing]
        notes, unnumbered = [], [v + best for v in skipped]
        if lead:
            notes.append(f"the edition prints {c}.1 unnumbered before its verse 1; shifted by one, confirmed by its "
                         "'said:' lines")
        elif best:
            notes.append(f"the edition leaves out {', '.join(str(v) for v in missing if v not in unnumbered)}; "
                         "shifted by one, confirmed by its 'said:' lines")
        if unnumbered:
            notes.append(f"the edition does not number {', '.join(map(str, unnumbered))} (its sense is rendered "
                         "inside the neighbouring verses)")
        report["chapters"][str(c)] = {"edition_last_verse": n_ed, "spine_verses": len(V), "aligned": got, "offset": best,
                                      **({"why": "; ".join(notes)} if notes else {})}
        report["aligned"] += got
    return recs, report


# ------------------------------------------------------------------------------------------------ import
def run(raw: Path | None = None, do_fetch: bool = True) -> dict:
    """Fetch (if missing) → parse → align → write the overlay and declare the source in the pack manifest."""
    from .contract import load_pack
    from .itihasa import raw_dir

    root = repo_root()
    d = raw or raw_dir(KEY)
    got = fetch(d, network=do_fetch)
    if got["missing"]:
        return {"pack": SLUG, "ok": False, "written": False, **got}
    fetchd = read_json(d / "FETCH.json")
    chapters, parse_stats, misplaced = {}, {}, []
    for c in range(1, 19):
        p = parse_chapter((d / page(c)).read_bytes())
        if p["chapter"] != c:
            misplaced.append(f"{page(c)}: heading says chapter {p['chapter']}, expected {c}")
            continue
        chapters[c], parse_stats[str(c)] = p["items"], p["stats"]
    pack_root = root / "packs" / SLUG
    pk = load_pack(pack_root)
    sp = pk.spines[CORPUS]
    verses = {int(u.path): sorted(int(v) for v in u.verse_set()) for u in sp.units}
    speakers = {loc: ps.speaker for loc, ps in pk.passages.items() if ps.speaker}
    recs, report = align(chapters, verses, speakers, pk.manifest.id)
    if not recs:
        return {"pack": SLUG, "ok": False, "written": False, "chapters": report["chapters"], "parse": parse_stats,
                "misplaced_pages": misplaced}
    out = overlay_path(pack_root, KEY, CORPUS)
    write_overlay(out, recs)
    # ---- manifest: declare the source (other sources untouched) -------------------------------------------
    mp = pack_root / "manifest.json"
    man = read_json(mp)
    shas = [f["sha256"] for f in sorted(fetchd["files"], key=lambda f: f["file"])]
    src = {**SOURCE, "sha256": sha256_bytes("".join(shas).encode()), "retrieved": fetchd.get("retrieved"),
           "notes": NOTES}
    man["sources"] = [s for s in man["sources"] if s["id"] != SRC] + [src]
    for c in man["corpora"]:
        if c["id"] == CORPUS and SRC not in c["sources"]:
            c["sources"].append(SRC)
    man.setdefault("coverage", {})["translations"] = (
        "Swami Swarupananda (1909, public domain): verse-aligned English overlay english/swarupananda-1909/; "
        "no other translation imported")
    write_json(mp, man)
    return {"pack": SLUG, "ok": True, "written": True, "overlay": out.relative_to(root).as_posix(), "records": len(recs),
            "aligned": report["aligned"], "spine_verses": sum(len(v) for v in verses.values()),
            "unaligned": report["unaligned"], "grouped_items": sum(s.get("grouped", 0) for s in parse_stats.values()),
            "chapters": report["chapters"], "parse": parse_stats, "misplaced_pages": misplaced}
