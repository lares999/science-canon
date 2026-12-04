"""`visvarupa stage`: deterministic parsing of raw sources → data/staged/itihasa.duckdb + corpus spines.

Mahābhārata  (corpus mbh)    : BORI CE e-text (Smith, Unicode Roman) – verses, speaker lines, prose.
             (gloss mbh-kmg) : K.M. Ganguli sections (shreevatsa/mahabharata-align-copy, ganguli-clean).
             (gloss mbh-mnd) : M.N. Dutt OCR sections (partial; Internet Archive).
Rāmāyaṇa     (corpus vr)     : IIT Kanpur / RSVP vulgate, mūla Devanāgarī → IAST.
             (corpus vr-ce)  : Baroda Critical Edition via DCS CoNLL-U (alignment flag only).
             (gloss vr-mnd)  : M.N. Dutt OCR sections (all 7 kāṇḍas; PG #57265 for vol. 1).
No LLM, no network. Raw files are read-only inputs; nothing derived from © BORI text is written into packs/
except verse addresses (spine) and speaker labels.
"""

from __future__ import annotations

import ast
import csv
import glob
import html
import json
import re
from collections import defaultdict
from pathlib import Path

import duckdb

from ..translit import dev_to_iast, iso_to_iast
from ..util import log, nfc, read_json, repo_root, write_json
from . import raw_dir, staged_db

PARVANS = ["Ādiparvan", "Sabhāparvan", "Āraṇyakaparvan", "Virāṭaparvan", "Udyogaparvan", "Bhīṣmaparvan",
           "Droṇaparvan", "Karṇaparvan", "Śalyaparvan", "Sauptikaparvan", "Strīparvan", "Śāntiparvan",
           "Anuśāsanaparvan", "Āśvamedhikaparvan", "Āśramavāsikaparvan", "Mausalaparvan",
           "Mahāprasthānikaparvan", "Svargārohaṇaparvan"]
KANDAS = ["Bālakāṇḍa", "Ayodhyākāṇḍa", "Araṇyakāṇḍa", "Kiṣkindhākāṇḍa", "Sundarakāṇḍa", "Yuddhakāṇḍa",
          "Uttarakāṇḍa"]
DCS_KANDA = {"Bā": 1, "Ay": 2, "Ār": 3, "Ki": 4, "Su": 5, "Yu": 6, "Utt": 7, "Utt.": 7}

BORI_LINE = re.compile(r"^(\d{2})(\d{3})(\d{3})([a-zA-Z]?)\s+(.*\S)\s*$")
SPEAKER_TAIL = re.compile(r"\s*(uvāca|ūcuḥ|ūcatuḥ|uvāca ha|abravīt)\s*$")


def connect(read_only: bool = False) -> duckdb.DuckDBPyConnection:
    p = staged_db()
    p.parent.mkdir(parents=True, exist_ok=True)
    return duckdb.connect(str(p), read_only=read_only)


def _schema(con: duckdb.DuckDBPyConnection) -> None:
    con.execute("""
    CREATE TABLE IF NOT EXISTS sources(source_id VARCHAR PRIMARY KEY, title VARCHAR, licence VARCHAR,
        redistribute BOOLEAN, retrieved VARCHAR, commit_or_files VARCHAR);
    CREATE TABLE IF NOT EXISTS books(corpus VARCHAR, book INTEGER, name VARCHAR, n_chapters INTEGER,
        n_verses INTEGER, PRIMARY KEY(corpus, book));
    CREATE TABLE IF NOT EXISTS chapters(corpus VARCHAR, book INTEGER, chapter INTEGER, n_verses INTEGER,
        title VARCHAR, PRIMARY KEY(corpus, book, chapter));
    CREATE TABLE IF NOT EXISTS verses(corpus VARCHAR, book INTEGER, chapter INTEGER, verse INTEGER,
        locus VARCHAR PRIMARY KEY, iast VARCHAR, dev VARCHAR, is_prose BOOLEAN, speaker_raw VARCHAR,
        speaker_line BOOLEAN, padas VARCHAR, meter VARCHAR, source_id VARCHAR);
    CREATE TABLE IF NOT EXISTS speaker_lines(corpus VARCHAR, book INTEGER, chapter INTEGER, verse INTEGER,
        raw VARCHAR, name_raw VARCHAR);
    CREATE TABLE IF NOT EXISTS gloss(gloss_corpus VARCHAR, ref VARCHAR, book INTEGER, section INTEGER,
        title VARCHAR, upaparvan VARCHAR, text VARCHAR, source_id VARCHAR, file VARCHAR, quality VARCHAR,
        PRIMARY KEY(gloss_corpus, ref));
    CREATE TABLE IF NOT EXISTS concordance(src VARCHAR, gloss_corpus VARCHAR, gloss_ref VARCHAR,
        corpus VARCHAR, book INTEGER, chapter INTEGER, v_from INTEGER, v_to INTEGER, note VARCHAR);
    """)


def _replace(con, table: str, rows: list[tuple], where: str) -> None:
    """Delete-then-bulk-insert via a temp NDJSON file (DuckDB executemany is row-by-row slow)."""
    con.execute(f"DELETE FROM {table} WHERE {where}")
    if not rows:
        return
    cols = con.execute(f"DESCRIBE {table}").fetchall()
    names = [c[0] for c in cols]
    tmp = staged_db().parent / f"_tmp_{table}.ndjson"
    with open(tmp, "w", encoding="utf-8") as fh:
        fh.writelines(json.dumps(dict(zip(names, r)), ensure_ascii=False) + "\n" for r in rows)
    spec = "{" + ", ".join(f"'{n}': '{t}'" for n, t, *_ in cols) + "}"
    con.execute(f"INSERT INTO {table} SELECT {', '.join(names)} FROM read_json('{tmp.as_posix()}', "
                f"format='newline_delimited', columns={spec})")
    tmp.unlink()


def _record_sources(con) -> None:
    rows = []
    for fp in list(raw_dir().glob("*/FETCH.json")) + list(raw_dir().glob("*.FETCH.json")):
        m = read_json(fp)
        rows.append((m["source"], m["title"], m["licence"], m["redistribute"], m["retrieved"],
                     m.get("commit") or str(len(m.get("files", [])))))
    con.execute("DELETE FROM sources")
    if rows:
        con.executemany("INSERT INTO sources VALUES (?,?,?,?,?,?)", rows)


# ================================================================================================== MBh
def parse_bori() -> tuple[list[tuple], list[tuple]]:
    verses: dict[tuple, dict] = {}
    speakers: list[tuple] = []
    unknown = 0
    for n in range(1, 19):
        path = raw_dir("bori-ce-mbh") / f"MBh{n:02d}.txt"
        cur_speaker = None
        for line in path.read_text(encoding="utf-8").splitlines():
            if not line.strip() or line.startswith("%"):
                continue
            m = BORI_LINE.match(line)
            if not m:
                unknown += 1
                continue
            b, c, v, p, txt = int(m[1]), int(m[2]), int(m[3]), m[4], iso_to_iast(m[5])
            if p == "":
                name = SPEAKER_TAIL.sub("", txt).strip()
                speakers.append((b, c, v, txt, name))
                cur_speaker = (txt, (b, c, v))
                continue
            rec = verses.setdefault((b, c, v), {"padas": {}, "prose": False, "speaker": None, "sl": False})
            rec["padas"][p] = txt
            rec["prose"] |= p.isupper()
            if rec["speaker"] is None:
                rec["speaker"] = cur_speaker[0] if cur_speaker else None
                rec["sl"] = bool(cur_speaker and cur_speaker[1] == (b, c, v))
    rows = []
    for (b, c, v), rec in sorted(verses.items()):
        order = sorted(rec["padas"], key=lambda x: (x.isupper(), x.lower()))
        text = " ".join(rec["padas"][k] for k in order)
        rows.append(("mbh", b, c, v, f"mbh:{b}.{c}.{v}", text, None, rec["prose"], rec["speaker"], rec["sl"],
                     json.dumps(rec["padas"], ensure_ascii=False), None, "src:bori-ce-mbh"))
    if unknown:
        log(f"  bori: {unknown} unparsed lines")
    return rows, [("mbh", *s) for s in speakers]


def _strip_html(s: str) -> str:
    s = re.sub(r"<A NAME=\"page_\d+\">.*?</A>", " ", s, flags=re.IGNORECASE | re.DOTALL)
    s = re.sub(r"<p>\s*</p>", "\n", s, flags=re.IGNORECASE)
    s = re.sub(r"</p>|<br\s*/?>", "\n", s, flags=re.IGNORECASE)
    s = re.sub(r"<[^>]+>", " ", s)
    s = html.unescape(s)
    s = re.sub(r"[ \t]+", " ", s)
    s = re.sub(r"\n\s*\n+", "\n", s)
    return nfc(s.strip())


def kmg_section_key(name: str) -> tuple[str, int] | None:
    """Brodbeck–Black section name → (Ganguli's printed section key, its leading number), or None when the
    concordance row has no Ganguli section of its own (a "gap" or a bare "origN" placeholder).

    '23' → ('23', 23) · '24orig26' → ('24', 24): Ganguli's printed number (the file's "Section XXIV"); 'origN' is
    only the position in the uncorrected numbering · '140b' → ('140b', 140): a second section printed with the
    same number · '34&35' → ('34-35', 34): one printed section covering two numbers.
    """
    if re.fullmatch(r"\d+", name):
        return name, int(name)
    if m := re.fullmatch(r"(\d+)orig\d+", name):
        return m[1], int(m[1])
    if m := re.fullmatch(r"(\d+)b", name):
        return name, int(m[1])
    if m := re.fullmatch(r"(\d+)&(\d+)", name):
        return f"{m[1]}-{m[2]}", int(m[1])
    return None


def stage_ganguli(con) -> dict:
    root = raw_dir("mbh-align-copy")
    rows, conc = [], []
    tsv = root / "mappings/ce-ganguli/5-full.tsv"
    on_disk = {Path(p).name: Path(p) for p in glob.glob(str(root / "texts/ganguli-clean/m*/m*.htm"))}
    # One gloss record per Ganguli file. A file can hold two printed sections (7.37 + 7.38, 11.12 + 11.13):
    # its ref joins their keys ("7.37-38") and every concordance row of either section points at it.
    # The URL column may carry a "NOPE/" prefix even when the clean file exists (2.25b, 12.365): trust the disk.
    by_file: dict[tuple[int, str], dict] = {}
    raw_rows = []
    with open(tsv, encoding="utf-8") as fh:
        for r in csv.DictReader(fh, delimiter="\t"):
            book, sec = int(r["Book"]), r["Chapter_my_name"]
            try:
                ranges = ast.literal_eval(r["Skt_List"])
            except Exception:
                ranges = []
            fname = r["URL"].rsplit("/", 1)[-1]
            key = kmg_section_key(sec)
            if key and fname in on_disk:
                f = by_file.setdefault((book, fname), {"keys": [], "titles": [], "lead": key[1]})
                if key[0] not in f["keys"]:
                    f["keys"].append(key[0])
                if r["ISTA_name"] and r["ISTA_name"] not in f["titles"]:
                    f["titles"].append(r["ISTA_name"])
            raw_rows.append((book, sec, fname if key and fname in on_disk else None, ranges))
    for f in by_file.values():
        f["ref"] = "-".join(f["keys"]) if len(f["keys"]) > 1 else f["keys"][0]
    for book, sec, fname, ranges in raw_rows:
        gref = f"{book}.{by_file[(book, fname)]['ref']}" if fname else f"{book}.{sec}"
        for ch, vf, vt in ranges:
            def _n(x):
                m = re.match(r"\d+", str(x)) if x else None
                return int(m[0]) if m else None
            note = ";".join(x for x in ("gap" if "gap" in sec.lower() else "",
                                        f"from={vf}" if vf and not str(vf).isdigit() else "",
                                        f"to={vt}" if vt and not str(vt).isdigit() else "") if x) or None
            conc.append(("brodbeck-black", "mbh-kmg", gref, "mbh", book, _n(ch), _n(vf), _n(vt), note))
    # upaparvan names per Ganguli section (Ganguli-Dutt.tsv; carry forward within a book)
    upa: dict[tuple[int, int], str] = {}
    with open(root / "mappings/Ganguli-Dutt.tsv", encoding="utf-8") as fh:
        cur: dict[int, str] = {}
        for r in csv.DictReader(fh, delimiter="\t"):
            try:
                b = int(r["Book"])
            except (ValueError, TypeError):
                continue
            if r.get("Section"):
                cur[b] = r["Section"].strip()
            # the sheet fills "Ganguli" only where numbering diverges; otherwise Chapter = Ganguli section
            g = (r.get("Ganguli") or "").strip() or (r.get("Chapter") or "").strip()
            if g.isdigit():
                upa.setdefault((b, int(g)), cur.get(b, ""))
    for (book, name), f in sorted(by_file.items(), key=lambda kv: (kv[0][0], kv[1]["lead"], kv[1]["ref"])):
        text = _strip_html(on_disk[name].read_text(encoding="utf-8", errors="replace"))
        text = re.sub(r"^(THE MAHABHARATA\s*)?([A-Z ]+PARVA\s*)?SECTION [IVXLCDM]+\s*", "", text)
        title = f["titles"][0] if len(f["titles"]) < 2 else f"{f['titles'][0]} – {f['titles'][-1]}"
        rows.append(("mbh-kmg", f"{book}.{f['ref']}", book, f["lead"], title, upa.get((book, f["lead"])), text,
                     "src:kmg-en", f"ganguli-clean/{name}", None))
    have = {r[1] for r in rows}
    # concordance rows that still point at no staged section (true gaps; sections absent from the clean text)
    missing = sorted({c[2] for c in conc if c[2] not in have})
    _replace(con, "gloss", rows, "gloss_corpus = 'mbh-kmg'")
    _replace(con, "concordance", conc, "src = 'brodbeck-black'")
    return {"sections": len(rows), "concordance_rows": len(conc), "missing_sections": missing[:50],
            "n_missing": len(missing)}


ROMAN = {"I": 1, "V": 5, "X": 10, "L": 50, "C": 100, "D": 500, "M": 1000}


def roman(s: str) -> int | None:
    s = s.upper().replace("1", "I").replace("L", "L").replace("|", "I").replace("!", "I").strip(".,; ")
    if not s or any(ch not in ROMAN for ch in s):
        return None
    total, prev = 0, 0
    for ch in reversed(s):
        v = ROMAN[ch]
        total = total - v if v < prev else total + v
        prev = max(prev, v)
    return total


SECTION_RE = re.compile(r"^\s*(?:S[EB][CO]T[IL1][O0]N)\s+([IVXLCDM1l|!]+)\s*[.,]?\s*$")
CHAPTER_RE = re.compile(r"^\s*CHAPTER\s+([IVXLCDM1l|!]+)\s*[.,]?\s*$")


def split_dutt_sections(text: str, heading: re.Pattern = SECTION_RE) -> list[tuple[int, int, str]]:
    """(book_index, section_number, text) from OCR'd SECTION/CHAPTER headings.
    Trust a parsed numeral that moves forward (missed headings ⇒ merged sections, never renumbered);
    a reset to ≤3 after >20 starts the next kāṇḍa/parvan; unreadable numerals become prev+1."""
    segs, book, prev, buf, cur = [], 0, 0, [], None
    for line in text.splitlines():
        m = heading.match(line)
        if m:
            n = roman(m[1])
            if n is not None and n <= 3 and prev > 20:
                book += 1
            elif n is None or n <= prev or n - prev > 25:
                n = prev + 1
            if cur is not None:
                segs.append((cur[0], cur[1], "\n".join(buf).strip()))
            cur, prev, buf = (book, n), n, []
        elif cur is not None:
            if re.match(r"^\s*[A-Za-z ]{4,}KAND\s*A\s*M\.?\s*[,.]?\s*\d*\s*$", line) or re.match(r"^\s*\d+\s*$", line):
                continue  # running heads / page numbers
            buf.append(line)
    if cur is not None:
        segs.append((cur[0], cur[1], "\n".join(buf).strip()))
    return segs


def stage_dutt_ram(con) -> dict:
    d = raw_dir("mnd-ram")
    rows, report = {}, {}

    def add(k: int, sec: int, txt: str, fname: str, quality: str) -> None:
        rows.setdefault(f"{k}.{sec}", ("vr-mnd", f"{k}.{sec}", k, sec, f"Section {sec}", None, txt,
                                       "src:mnd-ram-en", fname, quality))

    pg = d / "pg57265.txt"  # clean, proofread vol. 1 (Bāla + Ayodhyā) takes precedence
    if pg.exists():
        segs = split_dutt_sections(pg.read_text(encoding="utf-8", errors="replace"))
        for bi, sec, txt in segs:
            if bi < 2:
                add(bi + 1, sec, txt, "pg57265.txt", "proofread")
        report["pg57265_sections"] = len(segs)
    for key, kandas in (("Volume 1 & 2", [1, 2]), ("Volume 3 to 5", [3, 4, 5]), ("Volume 6", [6])):
        fs = [f for f in d.glob("*djvu.txt") if key in f.name]
        if not fs:
            report[key] = "missing"
            continue
        segs = split_dutt_sections(fs[0].read_text(encoding="utf-8", errors="replace"))
        for bi, sec, txt in segs:
            if bi < len(kandas):
                add(kandas[bi], sec, txt, fs[0].name, "ocr")
        report[key] = len(segs)
    utt = sorted((f for f in d.glob("*djvu.txt") if "Utt" in f.name or "277390" in f.name),
                 key=lambda f: f.stat().st_size, reverse=True)
    if utt:
        segs = split_dutt_sections(utt[0].read_text(encoding="utf-8", errors="replace"))
        for _bi, sec, txt in segs:
            add(7, sec, txt, utt[0].name, "ocr")
        report["uttara"] = {"file": utt[0].name, "sections": len(segs)}
    _replace(con, "gloss", list(rows.values()), "gloss_corpus = 'vr-mnd'")
    by_k = defaultdict(int)
    for r in rows.values():
        by_k[r[2]] += 1
    report["sections_by_kanda"] = {str(k): v for k, v in sorted(by_k.items())}
    return report


_PARVA_KEYS = [("adi", 1), ("sabha", 2), ("vana", 3), ("aranyaka", 3), ("virata", 4), ("udyoga", 5),
               ("bhishma", 6), ("drona", 7), ("karna", 8), ("shalya", 9), ("salya", 9), ("sauptika", 10),
               ("stri", 11), ("shanti", 12), ("santi", 12), ("anushasana", 13), ("anusasana", 13),
               ("ashwamedh", 14), ("asvamedh", 14), ("ashramavas", 15), ("mausala", 16), ("mahaprasthan", 17),
               ("swargarohan", 18), ("svargarohan", 18)]


def stage_dutt_mbh(con) -> dict:
    d = raw_dir("mnd-mbh")
    man = read_json(d / "FETCH.json") if (d / "FETCH.json").exists() else {"files": []}
    rows, report = {}, {}
    for f in man.get("files", []):
        title = (f.get("title") or "").lower()
        books = [b for k, b in _PARVA_KEYS if re.search(rf"\b{k}", title)]
        books = sorted(set(books), key=books.index)
        segs = split_dutt_sections((d / f["file"]).read_text(encoding="utf-8", errors="replace"), CHAPTER_RE)
        report[f["file"][:50]] = {"title": f.get("title"), "books": books, "chapters": len(segs)}
        for bi, sec, txt in segs:
            if bi < len(books):
                b = books[bi]
                rows.setdefault(f"{b}.{sec}", ("mbh-mnd", f"{b}.{sec}", b, sec, f"Chapter {sec}", None, txt,
                                               "src:mnd-mbh-en", f["file"], "ocr"))
    _replace(con, "gloss", list(rows.values()), "gloss_corpus = 'mbh-mnd'")
    by_b = defaultdict(int)
    for r in rows.values():
        by_b[r[2]] += 1
    report["sections_total"] = len(rows)
    report["chapters_by_parvan"] = {str(k): v for k, v in sorted(by_b.items())}
    return report


# ================================================================================================== Rām
VR_MARK = re.compile(r"[।|]{1,2}\s*\d+\.\d+\.\d+\s*[।|]{1,2}")


def parse_iitk() -> tuple[list[tuple], dict]:
    rows, errors, titles = [], [], {}
    for fp in sorted(raw_dir("iitk-vram").glob("sarga/*.json")):
        rec = json.loads(fp.read_text(encoding="utf-8"))
        k, s = (int(x) for x in rec["label"].split("."))
        titles[(k, s)] = rec.get("title_iast")
        for v in rec["verses"]:
            parts = v["ref"].split(".")
            if len(parts) != 3 or not all(p.isdigit() for p in parts):
                errors.append(v["ref"])
                continue
            vn = int(parts[2])
            if "text" not in v or not v.get("text"):
                errors.append(v["ref"])
                continue
            dev = nfc(VR_MARK.sub("", v["text"]).replace("।।", "॥").replace("\n", " "))
            dev = re.sub(r"\s+", " ", dev).strip()
            rows.append(("vr", k, s, vn, f"vr:{k}.{s}.{vn}", dev_to_iast(dev), dev, False, None, False, None,
                         v.get("meter"), "src:iitk-vram"))
    return rows, {"errors": errors, "titles": titles}


def parse_dcs_ram() -> list[tuple]:
    base = raw_dir("dcs-ram") / "dcs/data/conllu/files/Rāmāyaṇa"
    rows = []
    for fp in sorted(base.glob("*.conllu")):
        chap = None
        cur: dict[int, list[str]] = defaultdict(list)
        sent_text, counter = None, None
        for line in fp.read_text(encoding="utf-8").splitlines():
            if line.startswith("## chapter:"):
                m = re.match(r"## chapter:\s*Rām,\s*([^,]+),\s*(\d+)", line)
                if m and m[1].strip() in DCS_KANDA:
                    chap = (DCS_KANDA[m[1].strip()], int(m[2]))
            elif line.startswith("# text ="):
                sent_text = line.split("=", 1)[1].strip()
            elif line.startswith("# sent_counter ="):
                counter = int(line.split("=", 1)[1])
                if sent_text is not None:
                    cur[counter].append(sent_text)
                sent_text = None
        if chap:
            for v, parts in sorted(cur.items()):
                rows.append(("vr-ce", chap[0], chap[1], v, f"vr-ce:{chap[0]}.{chap[1]}.{v}", nfc(" ".join(parts)),
                             None, False, None, False, None, None, "src:dcs-ram"))
    return rows


# ================================================================================================== spines
def _spine_from_rows(con, corpus: str, levels: list[str], books: list[str], sections: list[dict] | None = None,
                     titles: dict | None = None) -> dict:
    units = []
    for b, c, vs in con.execute(
            "SELECT book, chapter, list(verse ORDER BY verse) FROM verses WHERE corpus=? GROUP BY 1,2 ORDER BY 1,2",
            [corpus]).fetchall():
        u = {"path": f"{b}.{c}"}
        if vs == list(range(1, len(vs) + 1)):
            u["n"] = len(vs)
        else:
            u["verses"] = [str(v) for v in vs]
        if titles and titles.get((b, c)):
            u["name"] = titles[(b, c)]
        units.append(u)
    return {"corpus": corpus, "levels": levels, "units": units, "sections": sections or [],
            "books": {str(i + 1): n for i, n in enumerate(books)}}


def _upaparvan_sections(con) -> list[dict]:
    """Upaparvan ranges on the CE spine from Ganguli section names + Brodbeck–Black concordance."""
    rows = con.execute("""
        SELECT g.book, g.upaparvan, min(c.chapter), max(c.chapter)
        FROM gloss g JOIN concordance c ON c.gloss_ref = g.ref AND c.gloss_corpus = 'mbh-kmg'
        WHERE g.gloss_corpus='mbh-kmg' AND g.upaparvan IS NOT NULL AND g.upaparvan <> ''
        GROUP BY 1, 2 ORDER BY 1, 3""").fetchall()
    last = {r[0]: r for r in con.execute("SELECT book, chapter, n_verses FROM chapters WHERE corpus='mbh'").fetchall()}
    nv = {(r[0], r[1]): r[2] for r in con.execute("SELECT book, chapter, n_verses FROM chapters WHERE corpus='mbh'").fetchall()}
    out = []
    for b, name, c0, c1 in rows:
        if (b, c0) in nv and (b, c1) in nv:
            out.append({"name": f"{name} (upaparvan)", "kind": "upaparvan", "from": f"mbh:{b}.{c0}.1",
                        "to": f"mbh:{b}.{c1}.{nv[(b, c1)]}", "note": "derived from Ganguli section names "
                                                                       "via Brodbeck–Black concordance"})
    _ = last
    return out


def run_stage(which: list[str]) -> dict:
    con = connect()
    _schema(con)
    _record_sources(con)
    out: dict = {}
    root = repo_root()
    if "mbh" in which:
        rows, spk = parse_bori()
        _replace(con, "verses", rows, "corpus = 'mbh'")
        _replace(con, "speaker_lines", spk, "corpus = 'mbh'")
        con.execute("DELETE FROM chapters WHERE corpus='mbh'; DELETE FROM books WHERE corpus='mbh'")
        con.execute("""INSERT INTO chapters SELECT corpus, book, chapter, count(*), NULL FROM verses
                       WHERE corpus='mbh' GROUP BY 1,2,3""")
        con.execute("""INSERT INTO books SELECT corpus, book, NULL, count(DISTINCT chapter), count(*) FROM verses
                       WHERE corpus='mbh' GROUP BY 1,2""")
        for i, n in enumerate(PARVANS):
            con.execute("UPDATE books SET name=? WHERE corpus='mbh' AND book=?", [n, i + 1])
        out["ganguli"] = stage_ganguli(con)
        out["dutt_mbh"] = stage_dutt_mbh(con)
        spine = _spine_from_rows(con, "mbh", ["parvan", "adhyaya", "shloka"], PARVANS, _upaparvan_sections(con))
        write_json(root / "packs/mahabharata/corpus/mbh.structure.json", spine)
        out["mbh"] = {"verses": len(rows), "speaker_lines": len(spk),
                      "chapters": con.execute("SELECT count(*) FROM chapters WHERE corpus='mbh'").fetchone()[0],
                      "prose_units": sum(1 for r in rows if r[7]), "upaparvan_sections": len(spine["sections"])}
    if "vr" in which:
        rows, meta = parse_iitk()
        _replace(con, "verses", rows, "corpus = 'vr'")
        ce = parse_dcs_ram()
        _replace(con, "verses", ce, "corpus = 'vr-ce'")
        for corpus in ("vr", "vr-ce"):
            con.execute("DELETE FROM chapters WHERE corpus=?", [corpus])
            con.execute("DELETE FROM books WHERE corpus=?", [corpus])
            con.execute("""INSERT INTO chapters SELECT corpus, book, chapter, count(*), NULL FROM verses
                           WHERE corpus=? GROUP BY 1,2,3""", [corpus])
            con.execute("""INSERT INTO books SELECT corpus, book, NULL, count(DISTINCT chapter), count(*) FROM verses
                           WHERE corpus=? GROUP BY 1,2""", [corpus])
            for i, n in enumerate(KANDAS):
                con.execute("UPDATE books SET name=? WHERE corpus=? AND book=?", [n, corpus, i + 1])
        for (k, s), t in meta["titles"].items():
            con.execute("UPDATE chapters SET title=? WHERE corpus='vr' AND book=? AND chapter=?", [t, k, s])
        out["dutt_ram"] = stage_dutt_ram(con)
        write_json(root / "packs/ramayana/corpus/vr.structure.json",
                   _spine_from_rows(con, "vr", ["kanda", "sarga", "shloka"], KANDAS))
        write_json(root / "packs/ramayana/corpus/vr-ce.structure.json",
                   _spine_from_rows(con, "vr-ce", ["kanda", "sarga", "shloka"], KANDAS))
        out["vr"] = {"verses": len(rows), "fetch_errors": len(meta["errors"]), "error_refs": meta["errors"][:20],
                     "sargas": con.execute("SELECT count(*) FROM chapters WHERE corpus='vr'").fetchone()[0]}
        out["vr-ce"] = {"verses": len(ce),
                        "sargas": con.execute("SELECT count(*) FROM chapters WHERE corpus='vr-ce'").fetchone()[0]}
    out["books"] = [list(r) for r in con.execute(
        "SELECT corpus, book, name, n_chapters, n_verses FROM books ORDER BY 1,2").fetchall()]
    con.close()
    return out


def staged_text_lookup():
    """locus → staged verse text (IAST + Devanāgarī) for gate G6 (`validate --staged`)."""
    con = connect(read_only=True)

    def look(locus: str) -> str | None:
        r = con.execute("SELECT coalesce(iast,'') || ' ' || coalesce(dev,'') FROM verses WHERE locus=?",
                        [locus]).fetchone()
        return r[0] if r else None

    return look
