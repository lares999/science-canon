"""`visvarupa export-gloss`: public-domain Indian English glosses → committed packs (so `compile` never needs data/).

packs/mahabharata/gloss/kmg/<parvan>.jsonl  K.M. Ganguli sections {ref, title, upaparvan, ce:[chapters], text}
packs/ramayana/gloss/mnd/<kanda>.jsonl     M.N. Dutt sections   {ref, title, sarga, name_overlap, quality, text}
Both translations are public domain (1883–96 / 1891–94). Glosses orient readers; they are never provenance.
"""

from __future__ import annotations

from collections import Counter, defaultdict

from ..util import repo_root, write_jsonl
from .stage import connect


def export_gloss() -> dict:
    con = connect(read_only=True)
    out = {}
    root = repo_root() / "packs"
    ce = defaultdict(list)
    for gref, b, c in con.execute("""SELECT DISTINCT gloss_ref, book, chapter FROM concordance
                                     WHERE src='brodbeck-black' AND chapter IS NOT NULL""").fetchall():
        ce[gref].append(f"{b}.{c}")
    by_book = defaultdict(list)
    for ref, b, sec, title, upa, text in con.execute(
            "SELECT ref, book, section, title, upaparvan, text FROM gloss WHERE gloss_corpus='mbh-kmg'").fetchall():
        by_book[b].append({"ref": ref, "section": sec, "title": title, "upaparvan": upa or None,
                           "ce": sorted(set(ce.get(ref, [])), key=lambda x: tuple(int(p) for p in x.split("."))),
                           "text": text, "src": "src:kmg-en"})
    d = root / "mahabharata/gloss/kmg"
    for f in d.glob("*.jsonl") if d.exists() else []:
        f.unlink()
    for b, recs in by_book.items():
        recs.sort(key=lambda r: (r["section"], r["ref"]))  # '3.140' before '3.140b'
        write_jsonl(d / f"{b:02d}.jsonl", [{k: v for k, v in r.items() if v not in (None, [])} for r in recs])
    out["mahabharata"] = {"sections": sum(len(v) for v in by_book.values()), "books": len(by_book)}

    score = {a: (b, s) for a, b, s in con.execute(
        "SELECT a_ref, b_ref, score FROM align WHERE kind='mnd-vr'").fetchall()}
    ce_of = _ce_sargas_of_vulgate(con)
    by_k = defaultdict(list)
    for ref, k, sec, title, text, q in con.execute(
            "SELECT ref, book, section, title, text, quality FROM gloss WHERE gloss_corpus='vr-mnd'").fetchall():
        sarga, sc = score.get(ref, (None, None))
        sarga = sarga.split(":")[1] if sarga else None
        by_k[k].append({"ref": ref, "section": sec, "title": title, "sarga": sarga,
                        "aligned": {"vr-ce": ce_of[sarga]} if sarga and ce_of.get(sarga) else None,
                        "name_overlap": sc, "quality": q, "text": text, "src": "src:mnd-ram-en"})
    d = root / "ramayana/gloss/mnd"
    for f in d.glob("*.jsonl") if d.exists() else []:
        f.unlink()
    for k, recs in by_k.items():
        recs.sort(key=lambda r: r["section"])
        write_jsonl(d / f"{k}.jsonl", [{kk: v for kk, v in r.items() if v is not None} for r in recs])
    out["ramayana"] = {"sections": sum(len(v) for v in by_k.values()), "kandas": len(by_k),
                       "sections_reaching_ce": sum(1 for v in by_k.values() for r in v if r.get("aligned"))}
    con.close()
    return out


def _ce_sargas_of_vulgate(con) -> dict[str, list[str]]:
    """Vulgate sarga → the Baroda CE sargas it carries, from the verse alignment (bridges/align/vr~vr-ce.tsv).

    A CE sarga belongs to a vulgate sarga holding ≥ 20 % (and ≥ 3) of its aligned verses, so a CE sarga split
    across two vulgate sargas reaches both Dutt sections. Dutt translates the vulgate; this is how his English
    reaches the CE reader, still aligned by sarga and never by verse."""
    by_ce: dict[str, Counter] = defaultdict(Counter)
    for a, b in con.execute("SELECT a_ref, b_ref FROM align WHERE kind='vr-ce'").fetchall():
        by_ce[b.split(":")[1].rsplit(".", 1)[0]][a.split(":")[1].rsplit(".", 1)[0]] += 1
    out: dict[str, set[str]] = defaultdict(set)
    for ce, c in by_ce.items():
        tot = sum(c.values())
        for vul, n in c.items():
            if n >= max(3, 0.2 * tot):
                out[vul].add(ce)
    key = lambda u: tuple(int(x) for x in u.split("."))
    return {v: sorted(s, key=key) for v, s in out.items()}


def export_passages() -> dict:
    """Redistributable Sanskrit → packs/<slug>/corpus/<corpus>/<book>.jsonl, from staged DuckDB.

    Licences are data. A corpus is exported only when its manifest declares `passages` and every primary-text
    source it names says `redistribute: true` (G10 enforces the same rule). Today that is the Baroda CE Rāmāyaṇa
    (`vr-ce`) from the Digital Corpus of Sanskrit, CC BY 4.0 (dcs/data/conllu/readme.md). The BORI Mahābhārata and
    the RSVP vulgate stay local. IAST is DCS's verbatim text. Devanāgarī is derived by deterministic
    transliteration, which round-trips to the identical IAST for every verse (checked here; mismatches abort)."""
    from ..translit import dev_to_iast, iast_to_dev
    from ..util import read_json

    con = connect(read_only=True)
    out = {}
    for mf in sorted((repo_root() / "packs").glob("*/manifest.json")):
        man = read_json(mf)
        srcs = {s["id"]: s for s in man.get("sources", [])}
        for c in man.get("corpora", []):
            prim = [srcs[s] for s in c.get("sources", []) if s in srcs and srcs[s].get("role") == "primary-text"]
            if not c.get("passages") or not prim or not all(s.get("redistribute") for s in prim):
                continue
            rows = con.execute("SELECT book, chapter, verse, locus, iast FROM verses WHERE corpus=? "
                               "ORDER BY book, chapter, verse", [c["id"]]).fetchall()
            if not rows:  # nothing staged for this corpus here: leave committed passages untouched
                continue
            by_book: dict[int, list] = defaultdict(list)
            bad = []
            for b, ch, v, loc, iast in rows:
                dev = iast_to_dev(iast)
                if dev_to_iast(dev) != iast:
                    bad.append(loc)
                by_book[b].append({"locus": loc, "sa": iast, "dev": dev, "quality": {"dev": "translit"}})
            if bad:
                raise RuntimeError(f"{c['id']}: Devanāgarī does not round-trip for {len(bad)} verses, e.g. {bad[:5]}")
            d = mf.parent / c["passages"]
            for f in d.glob("*.jsonl") if d.exists() else []:
                f.unlink()
            for b, recs in by_book.items():
                write_jsonl(d / f"{b}.jsonl", recs)  # already in spine order
            out[f"{man['slug']}/{c['id']}"] = {"passages": len(rows), "books": len(by_book)}
    con.close()
    return out
