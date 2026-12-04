"""`visvarupa find-parallels`: verse-to-verse parallels across Sacred Texts, found in the Sanskrit itself (0 LLM tokens).

Every verse becomes an edition-agnostic letter stream (`translit.sa_norm`: no spaces, punctuation or accents;
sandhi-neutral nasals). Content-sampled 20-letter shingles index the verses of every text. A shingle shared by more
than `MAX_DF` verses is formulaic and is dropped. A candidate is two verses of *different* Sacred Texts sharing ≥ 2
shingles. It is kept only when the exact matching blocks of the two letter streams (difflib, blocks ≥ 6 letters)
cover ≥ 40 letters (about a half-verse) and at least half of the shorter verse:

  identical  ≥ 92 % of the shorter verse, verses of similar length (the same verse in both texts)
  parallel   ≥ 50 % of the shorter verse (a shared half-verse or pāda run, with variants)

Only addresses, kind, coverage and matched letters ship, never text. The text sources:
  bg, up, vr-ce, ag, dm, ys …  committed passages (packs/*/corpus/<corpus>/*.jsonl), discovered from the manifests
  mbh, vr                  data/staged/itihasa.duckdb (BORI CE ©, RSVP vulgate: read locally, never shipped)
  rv, av, yv               the VedaGraph export, read in place and strictly read-only (GRETIL / Wikisource)
A source that is not on this machine is skipped and reported. Output: `bridges/textual/parallels.jsonl`, committed.
`build-bridges` reads that file, so CI never needs the corpora. The Gītā's own home in the Bhīṣmaparvan
(mbh:6.23–6.40) is already aligned verse by verse and is excluded here.
"""

from __future__ import annotations

import json
import zlib
from collections import Counter, defaultdict
from difflib import SequenceMatcher
from pathlib import Path

from .translit import sa_norm
from .util import log, read_jsonl, repo_root

K = 20  # shingle length (letters)
SAMPLE = 4  # keep shingles whose crc32 % SAMPLE == 0 (content-defined, so identical text samples identically)
MAX_DF = 12  # a shingle in more verses than this is a formula, not a parallel
MIN_SHARED = 2
MIN_LETTERS = 40
MIN_BLOCK = 6
PACK_OF = {"bg": "gita", "up": "upan", "mbh": "mbh", "vr": "ram", "vr-ce": "ram", "rv": "veda", "av": "veda",
           "yv": "veda", "ks": "trika"}  # + every pack corpus with committed passages (read from the manifests)
# direction of a PARALLEL: the younger text points at the older one; a pack not ranked here is treated as younger
RANK = {"veda": 0, "upan": 1, "gita": 2, "mbh": 3, "ram": 4, "yoga": 5, "devi": 6, "trika": 7, "ashta": 8}
GITA_IN_MBH = ((6, 23), (6, 40))  # BORI CE adhyāyas of the embedded Gītā (bridges/align/gita~bhishma.tsv)
VEDAGRAPH = Path(r"D:\VedaGraph")


# ------------------------------------------------------------------------------------------------ sources
def _from_pack(slug: str, corpus: str) -> list[tuple[str, str]]:
    d = repo_root() / "packs" / slug / "corpus" / corpus
    return [(r["locus"], r.get("sa") or "") for f in sorted(d.glob("*.jsonl")) for r in read_jsonl(f)] \
        if d.exists() else []


def _from_duckdb(corpus: str) -> list[tuple[str, str]]:
    from .itihasa.stage import connect, staged_db

    if not staged_db().exists():
        return []
    con = connect(read_only=True)
    rows = con.execute("SELECT locus, iast FROM verses WHERE corpus=? ORDER BY book, chapter, verse",
                       [corpus]).fetchall()
    con.close()
    return [(loc, t or "") for loc, t in rows]


def _from_vedagraph(src: Path) -> dict[str, list[tuple[str, str]]]:
    """Unaccented Latin saṃhitā text per verse from the VedaGraph logical export (read-only)."""
    import orjson

    from .adapters.vedagraph import EXPORT_DIR, _locus

    exp = src / EXPORT_DIR / "nodes.jsonl"
    if not exp.exists():
        return {}
    key_of, texts = {}, {}
    with open(exp, "rb") as fh:
        for line in fh:
            head = line[:300]
            if b'"Passage"' in head:
                p = orjson.loads(line)["props"]
                key_of[p.get("entity_id")] = p.get("canonical_key")
            elif b'"TextVersion"' in head:
                p = orjson.loads(line)["props"]
                if p.get("script") == "Latin" and not p.get("accented") and p.get("text_role") == "SEARCH_DERIVATIVE":
                    texts[p.get("passage_id")] = p.get("text_nfc") or ""
    out: dict[str, list] = defaultdict(list)
    for pid, t in texts.items():
        loc = _locus(key_of.get(pid) or "")
        if loc:
            out[loc.split(":")[0]].append((loc, t))
    return {c: sorted(v) for c, v in out.items()}


def _committed_corpora() -> dict[str, list[tuple[str, str]]]:
    """Every corpus whose passages a pack commits (licence-gated by G10): the Gītā, Upaniṣads, Baroda CE Rāmāyaṇa
    and every Sacred Text added with `new-text --redistribute`. Registers its pack id in PACK_OF."""
    from .util import read_json

    out = {}
    for mf in sorted((repo_root() / "packs").glob("*/manifest.json")):
        man = read_json(mf)
        for c in man.get("corpora", []):
            if c.get("passages") and c["id"] not in out:
                rows = _from_pack(man["slug"], c["id"])
                if rows:
                    out[c["id"]] = rows
                    PACK_OF.setdefault(c["id"], man["id"])
    return out


def load_corpora(vedagraph: Path = VEDAGRAPH) -> tuple[dict[str, list[tuple[str, str]]], dict]:
    corpora = {**_committed_corpora(), "mbh": _from_duckdb("mbh"), "vr": _from_duckdb("vr")}
    corpora.update(_from_vedagraph(vedagraph))
    return {c: v for c, v in corpora.items() if v}, {c: len(v) for c, v in corpora.items()}


# ------------------------------------------------------------------------------------------------ matching
def _in_gita_home(loc: str) -> bool:
    if not loc.startswith("mbh:"):
        return False
    b, c = (int(x) for x in loc[4:].split(".")[:2])
    return GITA_IN_MBH[0] <= (b, c) <= GITA_IN_MBH[1]


def _shingles(s: str) -> set[int]:
    out = set()
    for i in range(len(s) - K + 1):
        h = zlib.crc32(s[i:i + K].encode("utf-8"))
        if h % SAMPLE == 0:
            out.add(h)
    return out


def find_parallels(corpora: dict[str, list[tuple[str, str]]]) -> tuple[list[dict], dict]:
    verses: list[tuple[str, str, str]] = []  # (locus, pack, letters)
    for c, rows in corpora.items():
        for loc, txt in rows:
            n = sa_norm(txt)
            if len(n) >= MIN_LETTERS:
                verses.append((loc, PACK_OF[c], n))
    index: dict[int, list[int]] = defaultdict(list)
    for i, (_, _, n) in enumerate(verses):
        for h in _shingles(n):
            index[h].append(i)
    shared: Counter = Counter()
    for h, vs in index.items():
        if len(vs) > MAX_DF or len({verses[i][1] for i in vs}) < 2:
            continue
        for x in range(len(vs)):
            for y in range(x + 1, len(vs)):
                a, b = vs[x], vs[y]
                if verses[a][1] != verses[b][1]:
                    shared[(a, b)] += 1
    out, stats = [], Counter()
    for (a, b), n in shared.items():
        if n < MIN_SHARED:
            continue
        la, pa, sa_ = verses[a]
        lb, pb, sb = verses[b]
        if {pa, pb} == {"gita", "mbh"} and (_in_gita_home(la) or _in_gita_home(lb)):
            continue
        blocks = SequenceMatcher(None, sa_, sb, autojunk=False).get_matching_blocks()
        matched = sum(bl.size for bl in blocks if bl.size >= MIN_BLOCK)
        short = min(len(sa_), len(sb))
        cov = matched / short
        if matched < MIN_LETTERS or cov < 0.5:
            stats["rejected"] += 1
            continue
        kind = "identical" if cov >= 0.92 and short / max(len(sa_), len(sb)) >= 0.8 else "parallel"
        # direction: the Upaniṣad/Gītā/epic verse points at its Vedic (or older-corpus) counterpart
        s, t = (la, lb) if RANK.get(pa, 99) >= RANK.get(pb, 99) else (lb, la)
        out.append({"s": s, "p": "PARALLEL", "t": t, "kind": kind, "coverage": round(cov, 3), "letters": matched,
                    "method": "shingle-align", "basis": "text"})
        stats[f"{min(pa, pb)}~{max(pa, pb)}:{kind}"] += 1
    out.sort(key=lambda r: (r["s"].split(":")[0], _sk(r["s"]), r["t"].split(":")[0], _sk(r["t"])))
    return out, {"verses_indexed": len(verses), "candidates": sum(1 for v in shared.values() if v >= MIN_SHARED),
                 "kept": len(out), "by_pair": dict(sorted((k, v) for k, v in stats.items() if k != "rejected")),
                 "rejected": stats["rejected"]}


def _sk(loc: str) -> tuple:
    return tuple(int(x) if x.isdigit() else x for x in loc.split(":", 1)[1].split("."))


def run(vedagraph: Path = VEDAGRAPH) -> dict:
    corpora, sizes = load_corpora(vedagraph)
    log(f"find-parallels: corpora {sizes}")
    rows, stats = find_parallels(corpora)
    path = repo_root() / "bridges/textual/parallels.jsonl"
    if not {"mbh", "rv"} <= set(corpora) and path.exists():
        # a machine without the local corpora must never shrink the committed table
        return {"skipped": True, "why": "local corpora missing (data/staged or the VedaGraph export)",
                "corpora": sizes}
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "w", encoding="utf-8", newline="\n") as fh:
        fh.writelines(json.dumps(r, ensure_ascii=False, sort_keys=True) + "\n" for r in rows)
    return {"corpora": sizes, **stats, "out": str(path.relative_to(repo_root()))}
