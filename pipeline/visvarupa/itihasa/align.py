"""`visvarupa align`: deterministic alignment tables (no LLM).

mbh-kmg       BORI CE chapters ↔ Ganguli sections (Brodbeck & Black concordance)  → bridges/align/mbh~mbh-kmg.tsv
gita-bhishma  bg verses ↔ CE Bhīṣmaparvan verses (exact match on edition-agnostic keys, fuzzy fallback)
vr-ce         Rāmāyaṇa vulgate (IIT Kanpur/RSVP) ↔ Baroda CE (DCS): per-verse in_ce flag (monotonic fuzzy)
mnd           M.N. Dutt sections ↔ vr sargas / Ganguli sections ↔ CE (with a name-overlap sanity score)
ramopakhyana  locate the Rāmopākhyāna inside Āraṇyakaparvan by Rāma-story name density
"""

from __future__ import annotations

import csv
import re
from collections import defaultdict
from pathlib import Path

from rapidfuzz import fuzz, process

from ..translit import english_variants, sa_norm
from ..util import read_json, read_jsonl, repo_root, write_json
from .stage import connect


def _schema(con) -> None:
    con.execute("""CREATE TABLE IF NOT EXISTS align(kind VARCHAR, a_corpus VARCHAR, a_ref VARCHAR,
        b_corpus VARCHAR, b_ref VARCHAR, level VARCHAR, method VARCHAR, score DOUBLE)""")


def _write_tsv(path: Path, header: list[str], rows: list[tuple]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "w", encoding="utf-8", newline="\n") as fh:
        w = csv.writer(fh, delimiter="\t", lineterminator="\n")
        w.writerow(header)
        w.writerows(rows)


def _store(con, kind: str, rows: list[tuple]) -> None:
    con.execute("DELETE FROM align WHERE kind=?", [kind])
    if rows:
        con.executemany("INSERT INTO align VALUES (?,?,?,?,?,?,?,?)", rows)


def _set_section(spine_path: Path, section: dict) -> None:
    sp = read_json(spine_path)
    sp["sections"] = [s for s in sp.get("sections", []) if s["name"] != section["name"]] + [section]
    write_json(spine_path, sp)


# ----------------------------------------------------------------------------------------------- mbh-kmg
def align_mbh_kmg(con) -> dict:
    rows = con.execute("""SELECT gloss_ref, book, chapter, v_from, v_to, note FROM concordance
                          WHERE src='brodbeck-black' AND chapter IS NOT NULL ORDER BY book, chapter""").fetchall()
    have = {r[0] for r in con.execute("SELECT ref FROM gloss WHERE gloss_corpus='mbh-kmg'").fetchall()}
    out, tsv = [], []
    for gref, b, c, vf, vt, note in rows:
        a = f"mbh:{b}.{c}" + (f".{vf}" if vf else "")
        a_to = f"mbh:{b}.{c}.{vt}" if vt else ""
        method = "concordance" + ("-gap" if note and "gap" in note else "")
        out.append(("mbh-kmg", "mbh", a, "mbh-kmg", gref, "verse-range" if vf else "chapter", method, 1.0))
        tsv.append((a, a_to, f"mbh-kmg:{gref}", method, note or "", "yes" if gref in have else "no-text"))
    _store(con, "mbh-kmg", out)
    _write_tsv(repo_root() / "bridges/align/mbh~mbh-kmg.tsv",
               ["ce_from", "ce_to", "ganguli", "method", "note", "ganguli_text"], tsv)
    ch_all = con.execute("SELECT count(*) FROM chapters WHERE corpus='mbh'").fetchone()[0]
    covered = con.execute("""SELECT count(DISTINCT (book, chapter)) FROM concordance
                             WHERE src='brodbeck-black' AND (note IS NULL OR note NOT LIKE '%gap%')""").fetchone()[0]
    uncovered = con.execute("""SELECT book || '.' || chapter FROM chapters WHERE corpus='mbh' AND (book, chapter)
                               NOT IN (SELECT book, chapter FROM concordance WHERE src='brodbeck-black')
                               ORDER BY book, chapter""").fetchall()
    return {"rows": len(out), "ce_chapters": ch_all, "ce_chapters_with_ganguli": covered,
            "coverage_pct": round(100 * covered / ch_all, 2), "uncovered": [u[0] for u in uncovered][:30]}


# ------------------------------------------------------------------------------------------ gita-bhishma
def align_gita(con) -> dict:
    gita_dir = repo_root() / "packs/bhagavad-gita/corpus/bg"
    bg = {}
    for f in sorted(gita_dir.glob("*.jsonl")):
        for r in read_jsonl(f):
            bg[r["locus"]] = sa_norm(r.get("sa") or "")
    mbh6 = con.execute("SELECT locus, chapter, verse, iast FROM verses WHERE corpus='mbh' AND book=6").fetchall()
    by_key = {sa_norm(t): loc for loc, _, _, t in mbh6}
    by_ch = defaultdict(list)
    for loc, ch, v, t in mbh6:
        by_ch[ch].append((loc, sa_norm(t)))
    out, tsv, n_exact, n_fuzzy, miss = [], [], 0, 0, []
    for bloc, key in sorted(bg.items(), key=lambda kv: tuple(int(x) for x in kv[0][3:].split("."))):
        ch = int(bloc[3:].split(".")[0]) + 22  # CE: Gītā adhyāya n = Bhīṣmaparvan 22+n (checked by the data)
        local = [loc for loc, k in by_ch.get(ch, []) if k == key]
        if local or key in by_key:  # prefer the expected adhyāya; formulaic lines recur elsewhere in Bhīṣma
            m, method, score = (local[0] if local else by_key[key]), "exact", 1.0
            n_exact += 1
        else:
            best = max(((loc, fuzz.ratio(key, k)) for loc, k in by_ch.get(ch, [])), key=lambda x: x[1],
                       default=(None, 0))
            if best[1] >= 80:
                m, method, score = best[0], "fuzzy", best[1] / 100
                n_fuzzy += 1
            else:
                miss.append(bloc)
                continue
        out.append(("gita-bhishma", "bg", bloc, "mbh", m, "verse", method, score))
        tsv.append((bloc, m, method, round(score, 3)))
    _store(con, "gita-bhishma", out)
    _write_tsv(repo_root() / "bridges/align/gita~bhishma.tsv", ["bg", "mbh", "method", "score"], tsv)
    if out:
        locs = sorted((r[4] for r in out), key=lambda x: tuple(int(p) for p in x[4:].split(".")))
        _set_section(repo_root() / "packs/mahabharata/corpus/mbh.structure.json",
                     {"name": "Bhagavadgītā (embedded text)", "kind": "embedded-text", "from": locs[0],
                      "to": locs[-1], "note": f"aligned to packs/bhagavad-gita: {n_exact} exact, {n_fuzzy} fuzzy"})
    chapters = sorted({int(r[4].split(".")[1]) for r in out})
    return {"bg_verses": len(bg), "aligned": len(out), "exact": n_exact, "fuzzy": n_fuzzy, "unaligned": miss[:30],
            "n_unaligned": len(miss), "mbh_chapters": f"6.{chapters[0]}–6.{chapters[-1]}" if chapters else None}


# ------------------------------------------------------------------------------------------------ vr-ce
def align_vr_ce(con) -> dict:
    out, tsv, stats = [], [], {}
    for k in range(1, 8):
        vul = con.execute("""SELECT locus, chapter, verse, iast FROM verses WHERE corpus='vr' AND book=?
                             ORDER BY chapter, verse""", [k]).fetchall()
        ce = con.execute("""SELECT locus, chapter, verse, iast FROM verses WHERE corpus='vr-ce' AND book=?
                            ORDER BY chapter, verse""", [k]).fetchall()
        ce_keys = [sa_norm(t) for *_, t in ce]
        exact: dict[str, list[int]] = defaultdict(list)
        for i, kk in enumerate(ce_keys):
            exact[kk].append(i)
        hits, prev_j = 0, 0
        # kāṇḍa-wide best match (interpolated vulgate passages shift positions by hundreds of verses, so a
        # sliding window loses track); ties among formulaic repeats resolve to the CE verse nearest the last hit
        for loc, ch, v, t in vul:
            key = sa_norm(t)
            j, method, score = None, None, 0.0
            if key in exact:
                j = min(exact[key], key=lambda i: abs(i - prev_j))
                method, score = "exact", 1.0
            elif len(key) >= 20:
                best = process.extractOne(key, ce_keys, scorer=fuzz.ratio, score_cutoff=85)
                if best:
                    j, method, score = best[2], "fuzzy", best[1] / 100
            if j is not None:
                prev_j = j
                hits += 1
                out.append(("vr-ce", "vr", loc, "vr-ce", ce[j][0], "verse", method, score))
                tsv.append((loc, ce[j][0], method, round(score, 3)))
            else:
                tsv.append((loc, "", "not-in-ce", 0))
        stats[str(k)] = {"vulgate": len(vul), "ce": len(ce), "in_ce": hits,
                    "in_ce_pct": round(100 * hits / len(vul), 1) if vul else None}
    _store(con, "vr-ce", out)
    _write_tsv(repo_root() / "bridges/align/vr~vr-ce.tsv", ["vr", "vr_ce", "method", "score"], tsv)
    tot = sum(s["vulgate"] for s in stats.values())
    hit = sum(s["in_ce"] for s in stats.values())
    return {"by_kanda": stats, "vulgate_verses": tot, "in_ce": hit, "in_ce_pct": round(100 * hit / max(tot, 1), 1)}


# -------------------------------------------------------------------------------------------------- mnd
def _name_probes(seed_text: str) -> list[tuple[str, set[str]]]:
    from .seed_aliases import parse_seed

    probes = []
    for e in parse_seed(seed_text, "x"):
        if e["kind"] != "person":
            continue
        stem = sa_norm(e["label"])[:-1] if len(sa_norm(e["label"])) > 4 else sa_norm(e["label"])
        eng = {v.lower() for v in english_variants(e["label"]) if len(v) > 3}
        probes.append((stem, eng))
    return probes


def align_mnd(con) -> dict:
    from .seed_aliases import RAM

    probes = _name_probes(RAM)
    sargas = {(b, c): " ".join(sa_norm(t) for (t,) in con.execute(
        "SELECT iast FROM verses WHERE corpus='vr' AND book=? AND chapter=? ORDER BY verse", [b, c]).fetchall())
        for b, c in con.execute("SELECT book, chapter FROM chapters WHERE corpus='vr'").fetchall()}
    out, tsv, scores = [], [], []
    for ref, b, sec, text in con.execute(
            "SELECT ref, book, section, text FROM gloss WHERE gloss_corpus='vr-mnd' ORDER BY book, section").fetchall():
        if (b, sec) not in sargas:
            tsv.append((f"vr-mnd:{ref}", "", "no-sarga", 0))
            continue
        sk = sargas[(b, sec)]
        tl = (text or "").lower()
        names_sa = {stem for stem, _ in probes if len(stem) > 3 and stem in sk}
        names_en = {stem for stem, eng in probes if any(re.search(rf"\b{re.escape(v)}", tl) for v in eng)}
        union = names_sa | names_en
        score = round(len(names_sa & names_en) / len(union), 3) if union else 0.0
        scores.append(score)
        out.append(("mnd-vr", "vr-mnd", ref, "vr", f"vr:{b}.{sec}", "chapter", "section-number", score))
        tsv.append((f"vr-mnd:{ref}", f"vr:{b}.{sec}", "section-number", score))
    _store(con, "mnd-vr", out)
    _write_tsv(repo_root() / "bridges/align/vr~vr-mnd.tsv", ["dutt", "vr_sarga", "method", "name_overlap"], tsv)
    # Dutt MBh → Ganguli → CE via the Ganguli-Dutt sheet
    mrows = []
    sheet = repo_root() / "data/raw/mbh-align-copy/mappings/Ganguli-Dutt.tsv"
    have = {r[0] for r in con.execute("SELECT ref FROM gloss WHERE gloss_corpus='mbh-mnd'").fetchall()}
    if sheet.exists():
        with open(sheet, encoding="utf-8") as fh:
            for r in csv.DictReader(fh, delimiter="\t"):
                d = (r.get("Dutt") or "").strip()
                g = (r.get("Ganguli") or "").strip() or (r.get("Chapter") or "").strip()
                if re.match(r"^\d+\.\d+$", d) and g.isdigit():
                    b, s = (int(x) for x in d.split("."))
                    if f"{b}.{s}" in have:
                        mrows.append(("mnd-kmg", "mbh-mnd", f"{b}.{s}", "mbh-kmg", f"{int(r['Book'])}.{g}",
                                      "chapter", "ganguli-dutt-sheet", 1.0))
    _store(con, "mnd-kmg", mrows)
    good = sum(1 for s in scores if s >= 0.3)
    return {"dutt_ram_sections_aligned": len(out), "name_overlap_ge_0.3": good,
            "median_overlap": sorted(scores)[len(scores) // 2] if scores else None,
            "dutt_mbh_sections_linked_to_ganguli": len(mrows)}


# ---------------------------------------------------------------------------------------------- Rāmopākhyāna
def align_ramopakhyana(con) -> dict:
    stems = ["rāma", "sītā", "rāvaṇ", "hanūmat", "hanumat", "sugrīv", "lakṣmaṇ", "vibhīṣaṇ", "kumbhakarṇ", "laṅk",
             "daśagrīv", "vaideh", "jānak", "kaikey", "daśarath", "vaiśravaṇ", "viśrav", "pulasty", "mārīc",
             "jaṭāyu", "vālin", "aṅgad", "indrajit", "rāghav", "kākutsth", "dāśarath", "kabandh", "śabar",
             "khara", "dūṣaṇ", "jāmbav", "nala", "nīla", "rākṣas", "vānar"]
    dens = []
    for c, txt in con.execute("""SELECT chapter, string_agg(iast, ' ' ORDER BY verse) FROM verses
                                 WHERE corpus='mbh' AND book=3 GROUP BY chapter ORDER BY chapter""").fetchall():
        n_verses = con.execute("SELECT count(*) FROM verses WHERE corpus='mbh' AND book=3 AND chapter=?",
                               [c]).fetchone()[0]
        hits = sum(txt.count(s) for s in stems)
        dens.append((c, hits / max(n_verses, 1)))
    best, cur, miss = (0, 0, 0), None, 0
    for c, d in dens:  # longest run of dense chapters, tolerating a single low-density chapter
        if d >= 0.3:
            cur, miss = ((cur[0], c) if cur else (c, c)), 0
            if cur[1] - cur[0] > best[1] - best[0]:
                best = (cur[0], cur[1], 0)
        elif cur and miss == 0 and d >= 0.08:
            miss = 1
        else:
            cur, miss = None, 0
    if best[1] == 0:
        return {"found": False}
    c0, c1 = best[0], best[1]
    last_v = con.execute("SELECT max(verse) FROM verses WHERE corpus='mbh' AND book=3 AND chapter=?", [c1]).fetchone()[0]
    sec = {"name": "Rāmopākhyāna (embedded retelling)", "kind": "embedded-text", "from": f"mbh:3.{c0}.1",
           "to": f"mbh:3.{c1}.{last_v}",
           "note": "located deterministically by Rāma-story name density ≥0.25/verse; retells vr (bridge RETELLS)"}
    _set_section(repo_root() / "packs/mahabharata/corpus/mbh.structure.json", sec)
    bridge = {"s": f"mbh:3.{c0}.1", "s_to": f"mbh:3.{c1}.{last_v}", "p": "RETELLS", "t_ref": "vr:*",
              "basis": "text", "why": "Mārkaṇḍeya narrates the story of Rāma to Yudhiṣṭhira (Rāmopākhyāna).",
              "method": "name-density", "status": "review"}
    p = repo_root() / "bridges/textual/ramopakhyana.jsonl"
    p.parent.mkdir(parents=True, exist_ok=True)
    import json
    p.write_text(json.dumps(bridge, ensure_ascii=False, sort_keys=True) + "\n", encoding="utf-8")
    return {"found": True, "range": f"mbh:3.{c0}–3.{c1}", "chapters": c1 - c0 + 1}


def align_ram_episodes(con) -> dict:
    """Canonical Rāmāyaṇa episodes → `episode` sections on the vulgate spine (see itihasa/episodes.py)."""
    from .episodes import locate_episodes

    secs, report = locate_episodes(con)
    spine_path = repo_root() / "packs/ramayana/corpus/vr.structure.json"
    sp = read_json(spine_path)
    key = lambda s: tuple(int(x) for x in s["from"].split(":")[1].split("."))
    sp["sections"] = sorted([s for s in sp.get("sections", []) if s.get("kind") != "episode"] + secs, key=key)
    write_json(spine_path, sp)
    return report


def run_align(which: list[str]) -> dict:
    con = connect()
    _schema(con)
    out = {}
    fns = {"mbh-kmg": align_mbh_kmg, "gita-bhishma": align_gita, "vr-ce": align_vr_ce, "mnd": align_mnd,
           "ramopakhyana": align_ramopakhyana, "ram-episodes": align_ram_episodes}
    for w in which:
        try:
            out[w] = fns[w](con)
        except Exception as exc:
            out[w] = {"error": f"{type(exc).__name__}: {exc}"}
    con.close()
    return out
