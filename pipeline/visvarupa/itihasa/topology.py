"""`visvarupa seed-topology <epic>`: deterministic structural layer for 100% of both epics (0 LLM tokens).

From data/staged/itihasa.duckdb (resolved mentions + speaker segments) it writes into packs/<epic>/:
  nodes/seed-<kind>.jsonl         every registry entity that the text actually mentions (prov = first mention,
                                  quote = the verbatim token)
  edges/structural-*.jsonl        ADDRESSED_TO   speaker → listener   (aggregated turns; layer=structural)
                                  NARRATED_BY    speaker → frame narrator (Arjuna's words reach us via Sañjaya …)
                                  CO_OCCURS_WITH entity ↔ entity co-present in an adhyāya/sarga (weight = chapters,
                                                 ≥2 chapters, top-K partners per entity → bundles never bloat)
LLM-extracted edges (layer=causal) are written by `promote` into separate files and layer on top.
"""

from __future__ import annotations

import json
import re
from collections import Counter, defaultdict
from itertools import combinations

from ..ids import parse_locus
from ..translit import iast_to_dev
from ..util import read_json, repo_root, write_jsonl
from .stage import connect
from .tag import EPICS, tok_norm

MAX_PROV = 5
MIN_CHAPTERS = 2
TOP_PARTNERS = 25
COOC_KINDS = {"person", "group", "place", "lineage", "object"}
RESOLVED = ("resolved", "prior")


def _pack_dir(epic: str):
    return repo_root() / "packs" / EPICS[epic]["slug"]


def _verbatim_token(text: str, surface: str) -> str | None:
    for tok in re.findall(r"[^\s|।॥/]+", text or ""):
        if tok_norm(re.sub(r"[^\wāīūṛṝḷḹṃḥṅñṭḍṇśṣ’']", "", tok.lower())) == surface:
            return tok.strip(".,;:!?")
    return None


def _sort_loci(locs) -> list[str]:
    return sorted(set(locs), key=lambda x: parse_locus(x).sort_key)


def seed_topology(epic: str) -> dict:
    cfg = EPICS[epic]
    corpus, pack = cfg["corpus"], cfg["pack"]
    root = _pack_dir(epic)
    reg = {e["id"]: e for e in read_json(root / "alias_registry.json")["entities"]}
    con = connect(read_only=True)

    # ---- resolved mentions → first locus, per-chapter presence -------------------------------------
    first: dict[str, tuple] = {}
    per_chapter: dict[tuple, dict[str, list[str]]] = defaultdict(lambda: defaultdict(list))
    n_ment: Counter[str] = Counter()
    for b, c, loc, surf, ids, status in con.execute(
            """SELECT book, chapter, locus, surface, entity_ids, status FROM mentions WHERE corpus=?
               ORDER BY book, chapter, verse""", [corpus]).fetchall():
        if status not in RESOLVED:
            continue
        eid = json.loads(ids)[0]
        if eid not in reg:
            continue
        n_ment[eid] += 1
        per_chapter[(b, c)][eid].append(loc)
        if eid not in first:
            first[eid] = (loc, surf)
    text = dict(con.execute("SELECT locus, iast FROM verses WHERE corpus=? AND locus IN (SELECT unnest(?))",
                            [corpus, [v[0] for v in first.values()]]).fetchall())

    # ---- segments → ADDRESSED_TO / NARRATED_BY ------------------------------------------------------
    segs = con.execute("""SELECT seg_id, from_locus, to_locus, speaker_id, addressee_id, parent FROM segments
                          WHERE corpus=?""", [corpus]).fetchall()
    seg_speaker = {s[0]: s[3] for s in segs}
    addressed: dict[tuple, list] = defaultdict(list)
    narrated: dict[tuple, list] = defaultdict(list)
    def is_person(x: str | None) -> bool:  # speech turns join persons only (not 'kuru', 'sarasvatī' …)
        return bool(x) and x in reg and reg[x]["kind"] == "person"

    for sid, f, t, sp, ad, parent in segs:
        if is_person(sp) and is_person(ad) and sp != ad:
            addressed[(sp, ad)].append((f, t))
        nar = seg_speaker.get(parent) if parent else None
        if is_person(sp) and is_person(nar) and nar != sp:
            narrated[(sp, nar)].append((f, t))
    con.close()

    # ---- nodes ----------------------------------------------------------------------------------------
    speakers = {k for pair in list(addressed) + list(narrated) for k in pair}
    nodes = {}
    for eid, e in reg.items():
        if eid not in first and eid not in speakers:
            continue
        if eid in first:
            loc, surf = first[eid]
            prov = [{"locus": loc, "quote": _verbatim_token(text.get(loc, ""), surf), "by": "seed-topology"}]
        else:  # speaker-only entity: cite its first speech turn
            loc = min((f for (a, _), v in addressed.items() if a == eid for f, _ in v),
                      key=lambda x: parse_locus(x).sort_key, default=None)
            prov = [{"locus": loc, "by": "seed-topology"}] if loc else []
        if not prov:
            continue
        chapters = sum(1 for d in per_chapter.values() if eid in d)
        books = sorted({b for (b, _), d in per_chapter.items() if eid in d})
        nodes[eid] = {"id": eid, "kind": e["kind"], "label": e["label"], "class": e.get("class"),
                      "sa": iast_to_dev(e["label"]) if e["kind"] != "concept" else None, "basis": "text",
                      "prov": [{k: v for k, v in p.items() if v} for p in prov],
                      "props": {"mentions": n_ment[eid], "chapters": chapters, "books": books, "layer": "structural"}}
    nodes = {k: {kk: vv for kk, vv in v.items() if vv is not None} for k, v in nodes.items()}

    # ---- edges ----------------------------------------------------------------------------------------
    edges: list[dict] = []

    def turn_edge(p: str, pairs: dict, method: str) -> None:
        for (a, b), spans in pairs.items():
            if a not in nodes or b not in nodes:
                continue
            spans = sorted(spans, key=lambda x: parse_locus(x[0]).sort_key)
            prov = []
            for f, t in spans[:MAX_PROV]:
                pr = {"locus": f, "by": "seed-topology"}
                if t != f and parse_locus(t).unit == parse_locus(f).unit:
                    pr["to"] = t
                prov.append(pr)
            n_verses = sum(_span_len(f, t) for f, t in spans)
            edges.append({"s": a, "p": p, "t": b, "basis": "derived", "status": "auto", "prov": prov,
                          "props": {"layer": "structural", "method": method, "turns": len(spans),
                                    "verses": n_verses}})

    turn_edge("ADDRESSED_TO", addressed, "speaker-line+turn-taking" if epic == "mbh" else "speech-intro")
    turn_edge("NARRATED_BY", narrated, "frame-stack")

    pair_ch: dict[tuple, list] = defaultdict(list)
    for (b, c), ents in per_chapter.items():
        present = sorted(e for e in ents if e in nodes and nodes[e]["kind"] in COOC_KINDS)
        for x, y in combinations(present, 2):
            # cite the span in which both are present: from the earlier first mention to the later one
            # (never just the earlier verse, where only one of the pair appears)
            lo, hi = sorted((ents[x][0], ents[y][0]), key=lambda q: parse_locus(q).sort_key)
            pair_ch[(x, y)].append(((b, c), (lo, hi)))
    strong = {k: v for k, v in pair_ch.items() if len(v) >= MIN_CHAPTERS}
    partners: dict[str, list] = defaultdict(list)
    for (x, y), v in strong.items():
        partners[x].append((len(v), y))
        partners[y].append((len(v), x))
    keep: set[tuple] = set()
    for e, lst in partners.items():
        for _, o in sorted(lst, key=lambda z: (-z[0], z[1]))[:TOP_PARTNERS]:
            keep.add(tuple(sorted((e, o))))
    # every mentioned entity keeps at least its strongest partner (even weight 1) → no orphans, honest weight
    linked = {e for pair in keep for e in pair} | {k for pair in list(addressed) + list(narrated) for k in pair}
    weak: dict[str, list] = defaultdict(list)
    for (x, y), v in pair_ch.items():
        weak[x].append((len(v), y))
        weak[y].append((len(v), x))
    for e in nodes:
        if e not in linked and weak.get(e):
            _, o = sorted(weak[e], key=lambda z: (-z[0], z[1]))[0]
            keep.add(tuple(sorted((e, o))))
    for e in [e for e in nodes if e not in {x for pair in keep for x in pair} and e not in linked]:
        del nodes[e]  # never co-present with anyone and never speaks: stays in the registry only
    for (x, y) in sorted(keep):
        v = sorted(pair_ch[(x, y)])
        edges.append({"s": x, "p": "CO_OCCURS_WITH", "t": y, "basis": "derived", "status": "auto",
                      "prov": [{"locus": lo, "by": "seed-topology", **({"to": hi} if hi != lo else {})}
                               for _, (lo, hi) in v[:MAX_PROV]],
                      "props": {"layer": "structural", "weight": len(v),
                                "chapters": [f"{b}.{c}" for (b, c), _ in v[:8]]}})

    # ---- write (only seed-/structural- files are owned by this command) -------------------------------
    for d, prefix in (("nodes", "seed-"), ("edges", "structural-")):
        for f in (root / d).glob(f"{prefix}*.jsonl"):
            f.unlink()
    by_kind: dict[str, list] = defaultdict(list)
    for n in nodes.values():
        by_kind[n["kind"]].append(n)
    for k, ns in by_kind.items():
        write_jsonl(root / "nodes" / f"seed-{k}.jsonl", ns, sort_key="id")
    by_p: dict[str, list] = defaultdict(list)
    for e in edges:
        by_p[e["p"]].append(e)
    for p, es in by_p.items():
        es.sort(key=lambda e: (e["s"], e["t"]))
        write_jsonl(root / "edges" / f"structural-{p.lower().replace('_', '-')}.jsonl", es)
    return {"epic": epic, "nodes": len(nodes), "nodes_by_kind": {k: len(v) for k, v in by_kind.items()},
            "edges": {p: len(es) for p, es in by_p.items()}, "edges_total": len(edges),
            "cooc_pairs_raw": len(pair_ch), "cooc_pairs_ge2": len(strong), "cooc_kept": len(keep),
            "chapters_covered": len(per_chapter)}


def _span_len(f: str, t: str) -> int:
    a, b = parse_locus(f), parse_locus(t)
    if a.unit == b.unit:
        return int(b.verse) - int(a.verse) + 1
    return 1
