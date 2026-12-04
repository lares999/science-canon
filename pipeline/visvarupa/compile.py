"""Compile a pack's source into lazily-loaded web artefacts and enforce size budgets (ARCHITECTURE §3.8).

Nothing here runs in the browser: ranking, communities, layout, ego neighbourhoods and search keys are all
precomputed so the client never runs a force simulation or decodes a monolithic graph (the VedaGraph lesson).
"""

from __future__ import annotations

import zlib
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from pathlib import Path

import networkx as nx

from .contract import Pack
from .ids import is_locus, parse_locus
from .translit import match_key, readable_fold
from .util import dumps, gz_size, nfc, sha256_bytes, write_json

# gzip budgets in bytes (per file). Packs may tighten (never loosen without review) via manifest.budgets.
BUDGETS = {
    "manifest": 8_000,
    "overview": 120_000,
    "entities": 300_000,
    "search": 250_000,
    "ego": 60_000,  # per bucket
    "text": 60_000,  # per spine-unit shard
    "prov": 80_000,  # per bucket
    "metrics": 20_000,
    "chains": 100_000,
    "books": 60_000,
    "frames": 60_000,  # per book
    "gloss": 60_000,  # per translation section
    "coverage": 20_000,
    "fullgraph": 200_000,  # every entity with precomputed x/y + top edges (lazy; the 2D studio canvas)
    "first_load": 6_000,  # manifest + overview together: the only bytes needed to paint a pack
}
OVERVIEW_MAX = 150
FULLGRAPH_EDGE_MAX = 6000
FULLGRAPH_KEEP = 10  # strongest ties per node used for layout (sparse → readable clusters)
COCITE_KEEP = 4  # co-citation partners for an entity with no direct tie (dense packs)
LAYER_LABEL = {"structural": "Structural", "causal": "Causal", "co-cited": "Co-cited"}
SEMANTIC_LABEL = {"veda": "Anukramaṇī", "trika": "Doctrinal", "gita": "Doctrinal", "upan": "Doctrinal"}
LAYER_RANK = {"causal": 3, "semantic": 2, "structural": 1, "co-cited": 0}


def layer_labels(pack_id: str) -> dict[str, str]:
    """Human labels for edge layers. Non-epic packs have no causal layer: their curated edges are the
    Vedic Anukramaṇī (seer · deity · metre) or doctrinal links, never 'Causal'."""
    return {**LAYER_LABEL, "semantic": SEMANTIC_LABEL.get(pack_id, "Semantic")}


def _layer(e) -> str:
    return e.props.get("layer") or "semantic"


def _fullgraph(nodes: dict, all_edges: list, idx: dict, pr: dict, preds: dict) -> dict:
    """ALL entities with deterministic ForceAtlas2 positions (community-seeded, outliers clamped) and the
    strongest edges, columnar. Position k in `nodes` is entity index k (entities.json order)."""
    import math

    import numpy as np

    ids = sorted(nodes, key=lambda i: idx[i])
    pair: dict[tuple[str, str], list] = {}  # (a, b) → [weight, layer, review-only, n cited edges]
    entity_edges = sum(1 for e in all_edges if e.s in nodes and e.t in nodes)
    mention_edges = sum(1 for e in all_edges if (e.s in nodes) != (e.t in nodes) and (is_locus(e.s) or is_locus(e.t)))
    for e in all_edges:
        if e.s in nodes and e.t in nodes and e.s != e.t:
            a, b = sorted((e.s, e.t))
            trusted = e.status in ("auto", "approved")
            w = _GROUP_WEIGHT.get(preds.get(e.p, {}).get("group", ""), 1.0)
            if isinstance(e.props.get("weight"), (int, float)):
                w *= 1 + math.log1p(float(e.props["weight"]))
            rec = pair.setdefault((a, b), [0.0, _layer(e), 1, 0])
            rec[0] += w if trusted else 0.5 * w
            rec[3] += 1
            if trusted:
                rec[2] = 0
            if LAYER_RANK.get(_layer(e), 0) > LAYER_RANK.get(rec[1], 0):
                rec[1] = _layer(e)
    by_locus: dict[str, set[str]] = defaultdict(set)
    for e in all_edges:
        if e.status not in ("auto", "approved"):
            continue
        for a, b in ((e.s, e.t), (e.t, e.s)):
            if a in nodes and is_locus(b):
                by_locus[b].add(a)
    if len(pair) < 2 * len(nodes):  # sparse direct graph (e.g. Vedas: verse→seer/deity) → add co-citation
        for ents in by_locus.values():
            if 1 < len(ents) <= 12:
                el = sorted(ents)
                for i, a in enumerate(el):
                    for b in el[i + 1:]:
                        rec = pair.setdefault((a, b), [0.0, "co-cited", 0, 0])
                        rec[0] += 0.5
    else:
        # dense direct graph, but entities tied only to verses (concept-lexicon terms, names discovered from their
        # mentions) would float as isolates: give each its COCITE_KEEP strongest co-citation partners so it sits in
        # its real neighbourhood instead of a row of unconnected dots
        linked = {x for k in pair for x in k}
        lonely = {n for n in nodes if n not in linked}
        if lonely:
            co: dict[str, Counter] = defaultdict(Counter)
            for ents in by_locus.values():
                if 1 < len(ents) <= 12:
                    for a in ents & lonely:
                        for b in ents:
                            if b != a:
                                co[a][b] += 1
            for a, cnt in co.items():
                for b, k in sorted(cnt.items(), key=lambda kv: (-kv[1], kv[0]))[:COCITE_KEEP]:
                    rec = pair.setdefault(tuple(sorted((a, b))), [0.0, "co-cited", 0, 0])
                    rec[0] += 0.5 * k
    # layout graph: each node's FULLGRAPH_KEEP strongest ties
    nb: dict[str, list] = defaultdict(list)
    for (a, b), (w, *_rest) in pair.items():
        nb[a].append((w, b))
        nb[b].append((w, a))
    lg = nx.Graph()
    lg.add_nodes_from(ids)
    for a, lst in nb.items():
        for w, b in sorted(lst, key=lambda x: (-x[0], x[1]))[:FULLGRAPH_KEEP]:
            lg.add_edge(a, b, weight=round(w, 3))
    comms = nx.community.louvain_communities(lg, seed=7, weight="weight") if lg.number_of_edges() else [set(ids)]
    comms = sorted((c for c in comms if c), key=lambda c: (-len(c), min(idx[x] for x in c)))
    comm_of = {n: ci for ci, c in enumerate(comms) for n in c}
    # layout-only anchors (never drawn, never shipped as connections): an entity named alone in its verses is pulled
    # toward the entities of the same chapters, so it sits where the text puts it rather than in a row of isolates
    loci_of: dict[str, list[str]] = defaultdict(list)
    for loc, ents in by_locus.items():
        for a in ents:
            loci_of[a].append(loc)
    unit_ents: dict[str, Counter] = defaultdict(Counter)
    for loc, ents in by_locus.items():
        try:
            u = parse_locus(loc).unit
        except Exception:
            continue
        for a in ents:
            unit_ents[u][a] += 1
    for a in [n for n in ids if lg.degree(n) == 0 and loci_of.get(n)]:
        near: Counter = Counter()
        for loc in loci_of[a]:
            try:
                u = parse_locus(loc).unit
            except Exception:
                continue
            for b, k in unit_ents[u].items():
                if b != a and lg.degree(b) > 0:
                    near[b] += k
        for b, _ in sorted(near.items(), key=lambda kv: (-kv[1], kv[0]))[:2]:
            lg.add_edge(a, b, weight=0.2)
    comps = sorted((sorted(c, key=lambda x: idx[x]) for c in nx.connected_components(lg)),
                   key=lambda c: (-len(c), idx[c[0]]))
    main = comps[0] if comps and len(comps[0]) > 1 else []
    satellites = [c for c in comps if c is not main]  # small components + isolates
    isolates = [c[0] for c in satellites if len(c) == 1]
    pos: dict[str, tuple[float, float]] = {}
    ga = math.pi * (3 - math.sqrt(5))
    if main:
        # the main component fills the frame: seed communities on a golden-angle spiral (no RNG), then FA2
        init = {}
        for ci, c in enumerate(comms):
            cx, cy = math.sqrt(ci + 0.5) * math.cos(ci * ga), math.sqrt(ci + 0.5) * math.sin(ci * ga)
            mem = sorted((x for x in c if x in set(main)), key=lambda x: idx[x])
            for k, x in enumerate(mem):
                r = 0.35 * math.sqrt((k + 0.5) / max(len(mem), 1))
                init[x] = (cx + r * math.cos(k * ga), cy + r * math.sin(k * ga))
        p2 = nx.forceatlas2_layout(lg.subgraph(main), pos=init, max_iter=250, scaling_ratio=2.5, gravity=1.0,
                                   distributed_action=True, weight="weight", seed=7)  # = dissuade hubs
        xy = np.array([p2[n] for n in main], dtype=float)
        xy -= np.median(xy, axis=0)
        # principal axis → horizontal (screens are wide); sign fixed so the top-ranked entity sits left
        evals, evecs = np.linalg.eigh(np.cov(xy.T))
        ax = evecs[:, int(np.argmax(evals))]
        rot = np.array([[ax[0], ax[1]], [-ax[1], ax[0]]])
        xy = xy @ rot.T
        if xy[0, 0] > 0:  # main is idx-ordered: xy[0] is the highest-ranked entity in the component
            xy[:, 0] *= -1
        rad = np.hypot(xy[:, 0], xy[:, 1])
        cap = float(np.percentile(rad, 98)) or 1.0  # clamp outliers onto the 98th-percentile rim
        far = rad > cap
        xy[far] *= (cap / rad[far])[:, None]
        xy *= 800.0 / cap
        pos = {n: (float(x), float(y)) for n, (x, y) in zip(main, xy)}
    # satellites (small components as tiny clusters, isolates as single stars) fold onto a thin halo ellipse that
    # hugs the main constellation – the 2D echo of the 3D galaxy halo; never a flat bar of dots
    if pos:
        xs = [p[0] for p in pos.values()]
        ys = [p[1] for p in pos.values()]
        cx0, cy0 = (min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2
        ax, ay = (max(xs) - min(xs)) / 2 + 70.0, (max(ys) - min(ys)) / 2 + 70.0
    else:
        cx0, cy0, ax, ay = 0.0, 0.0, 600.0, 400.0
    m_sat = len(satellites)
    for i, c in enumerate(satellites):
        t = 2 * math.pi * (i + 0.5) / max(m_sat, 1) + 0.35  # evenly round the ellipse, deterministic
        jitter = 1.0 + 0.05 * (((i * 0.61803398875) % 1.0) - 0.5)
        cx, cy = cx0 + ax * jitter * math.cos(t), cy0 + ay * jitter * math.sin(t)
        r = (6 + 5 * math.sqrt(len(c))) if len(c) > 1 else 0
        for k, nid in enumerate(c):
            a = 2 * math.pi * k / len(c)
            pos[nid] = (cx + r * math.cos(a), cy + r * math.sin(a))
    # keep everything inside ±1000 (very wide satellite sets compress uniformly)
    span = max(max(abs(p[0]) for p in pos.values()), max(abs(p[1]) for p in pos.values()), 1.0)
    if span > 990:
        pos = {k: (p[0] * 990 / span, p[1] * 990 / span) for k, p in pos.items()}
    lpr = {i: math.log(max(pr.get(i, 0.0), 1e-12)) for i in ids}
    lo, hi = min(lpr.values()), max(lpr.values())
    rank = {i: round(1000 * (lpr[i] - lo) / (hi - lo)) if hi > lo else 500 for i in ids}
    kinds = sorted({nodes[i].kind for i in ids})
    layers = sorted({r[1] for r in pair.values()}, key=lambda x: -LAYER_RANK.get(x, 0))
    # edges: every node keeps its strongest tie, then the globally strongest up to the cap
    chosen: dict[tuple[str, str], list] = {}
    for a, lst in nb.items():
        w, b = sorted(lst, key=lambda x: (-x[0], x[1]))[0]
        k2 = tuple(sorted((a, b)))
        chosen[k2] = pair[k2]
    for k2, rec in sorted(pair.items(), key=lambda kv: (-kv[1][0], kv[0])):
        if len(chosen) >= FULLGRAPH_EDGE_MAX:
            break
        chosen.setdefault(k2, rec)
    edges_out = sorted([[idx[a], idx[b], layers.index(r[1]), round(r[0], 1), r[2], r[3]] for (a, b), r in chosen.items()],
                       key=lambda x: (x[0], x[1]))
    return {
        "cols": ["x", "y", "community", "kind", "rank"], "kinds": kinds, "layers": layers,
        "nodes": [[round(pos[i][0]), round(pos[i][1]), comm_of.get(i, -1), kinds.index(nodes[i].kind), rank[i]]
                  for i in ids],
        "labels": [nodes[i].label for i in ids],
        # n = cited edge records behind the connection (0 for a co-citation inferred from shared verses)
        "edge_cols": ["a", "b", "layer", "weight", "review", "n"], "edges": edges_out,
        "communities": [{"size": len(c), "core": [nodes[x].label for x in sorted(c, key=lambda x: idx[x])[:4]]}
                        for c in comms[:24]],
        "stats": {"entities": len(ids), "pairs": len(pair), "edges_shipped": len(edges_out),
                  "entity_edges": entity_edges, "mention_edges": mention_edges,
                  "edges_represented": sum(r[3] for r in chosen.values()),
                  "main_component": len(main), "satellite_components": len(satellites) - len(isolates),
                  "isolates": len(isolates),
                  "layout": "forceatlas2 on the main component (community-seeded, seed 7, 250 it, p98 clamp); "
                            "small components and isolates on a halo ellipse around it"},
    }
EGO_MAX = 40
_GROUP_WEIGHT = {"kinship": 3, "mechanics": 3, "causal": 3, "doctrine": 2.5, "role": 2.5, "combat": 2.5,
                 "narrative": 2, "identity": 2, "event": 2, "alliance": 2, "affiliation": 2, "textual": 2,
                 "geography": 1.5, "discourse": 1.5, "exchange": 1.5, "structure": 0.5, "lexical": 0.5}


@dataclass
class CompiledFile:
    name: str
    kind: str
    data: bytes
    gz: int

    @property
    def budget(self) -> int:
        return BUDGETS.get(self.kind, 0)


@dataclass
class CompileResult:
    files: list[CompiledFile] = field(default_factory=list)
    stats: dict = field(default_factory=dict)

    def over_budget(self, overrides: dict[str, int] | None = None) -> list[CompiledFile]:
        b = {**BUDGETS, **(overrides or {})}
        over = [f for f in self.files if f.gz > b.get(f.kind, 1 << 62)]
        first = sum(f.gz for f in self.files if f.kind in ("manifest", "overview"))
        if first > b["first_load"]:
            over.append(CompiledFile("first-load (manifest+overview)", "first_load", b"", first))
        return over

    def summary(self) -> dict:
        by_kind: dict[str, dict] = defaultdict(lambda: {"files": 0, "gz_total": 0, "gz_max": 0})
        for f in self.files:
            k = by_kind[f.kind]
            k["files"] += 1
            k["gz_total"] += f.gz
            k["gz_max"] = max(k["gz_max"], f.gz)
        first = sum(f.gz for f in self.files if f.kind in ("manifest", "overview"))
        return {"by_kind": dict(by_kind), "first_load_gz": first, **self.stats}


def _crc(s: str) -> int:
    return zlib.crc32(s.encode("utf-8"))


def _pagerank(g: nx.Graph, alpha: float = 0.85, iters: int = 60) -> dict[str, float]:
    """Weighted PageRank by power iteration (no scipy dependency); deterministic."""
    nodes = list(g.nodes)
    n = len(nodes)
    strength = {u: sum(d.get("weight", 1.0) for _, _, d in g.edges(u, data=True)) for u in nodes}
    pr = dict.fromkeys(nodes, 1.0 / n)
    for _ in range(iters):
        dangling = alpha * sum(pr[u] for u in nodes if strength[u] == 0) / n
        nxt = dict.fromkeys(nodes, (1 - alpha) / n + dangling)
        for u in nodes:
            su = strength[u]
            if su:
                share = alpha * pr[u] / su
                for v, d in g[u].items():
                    nxt[v] += share * d.get("weight", 1.0)
        pr = nxt
    return pr


def _books_frames_gloss(pack: Pack, nodes: dict, all_edges: list, idx: dict) -> tuple[dict, dict, dict]:
    """books.json: per book name/chapters/verses/top entities/gloss refs; frames/<book>: speaker turns;
    gloss/<ref>: one public-domain translation section per file (from packs/<slug>/gloss/**.jsonl)."""
    from .util import read_jsonl

    m = pack.manifest
    corpus = m.corpora[0].id if m and m.corpora else None
    sp = pack.spines.get(corpus) if corpus else None
    corpora = [c.id for c in m.corpora] if m else []
    presence: dict[tuple[str, str], Counter] = defaultdict(Counter)  # (corpus, book) → entity counts
    for e in all_edges:
        locs = [p.locus for p in e.prov if p.locus] + [x for x in (e.s, e.t) if is_locus(x)]
        for loc in locs:
            if is_locus(loc):
                L = parse_locus(loc)
                if L.corpus in corpora and len(L.path) >= 2:
                    for end in (e.s, e.t):
                        if end in nodes:
                            presence[(L.corpus, L.path[0])][end] += 1
    gloss_files: dict[str, dict] = {}
    gloss_by_unit: dict[tuple[str, str], list] = defaultdict(list)  # (corpus, unit) → gloss section names
    gdir = pack.root / "gloss"
    if gdir.exists():
        for f in sorted(gdir.rglob("*.jsonl")):
            for r in read_jsonl(f):
                name = f"{f.parent.name}-{r['ref']}"
                gloss_files[name] = {k: v for k, v in r.items()}
                # `ce` / `sarga` name units of the primary corpus; `aligned` reaches other corpora of the pack
                # (Dutt's vulgate sections → the Baroda CE sargas they carry)
                for u in r.get("ce", []) + ([r["sarga"]] if r.get("sarga") else []):
                    gloss_by_unit[(corpus, u)].append(name)
                for c2, us in (r.get("aligned") or {}).items():
                    for u in us:
                        gloss_by_unit[(c2, u)].append(name)
    books = []
    # every corpus of the pack gets its shelf (Vedas: Ṛg · Atharva · Yajur; Rāmāyaṇa: vulgate + Baroda CE).
    # Primary-corpus books keep their plain number ("6"); secondary corpora are qualified ("av:1", "vr-ce:2").
    for ci, cid in enumerate(corpora):
        csp = pack.spines.get(cid)
        if not csp:
            continue
        per_book: dict[str, list] = defaultdict(list)
        single = all(len(u.path.split(".")) < 2 for u in csp.units)
        for u in csp.units:
            # one-level spines (Yajurveda adhyāyas) are a single book whose chapters are the units
            per_book["1" if single and not csp.books else u.path.split(".")[0]].append(u)
        ctitle = next((c.title for c in m.corpora if c.id == cid), cid)
        for b, units in per_book.items():
            n = b if ci == 0 else f"{cid}:{b}"
            name = csp.books.get(b) or (ctitle if single else b)
            top = [[idx[i], k] for i, k in presence[(cid, b)].most_common(16) if i in idx] if not (single and not csp.books) \
                else [[idx[i], k] for i, k in sum((presence[(cid, u.path.split(".")[0])] for u in units), Counter()).most_common(16)
                      if i in idx]
            books.append({"n": n, "corpus": cid, "name": name, "chapters": len(units),
                          "verses": sum(len(u.verse_set()) for u in units), "top": top,
                          "units": [[u.path, len(u.verse_set()), u.name] for u in units],
                          "gloss": {u.path: gloss_by_unit[(cid, u.path)] for u in units
                                    if (cid, u.path) in gloss_by_unit}})
    frames: dict[str, list] = defaultdict(list)
    seg_speaker = {s.id: s.speaker for s in pack.segments}
    for s in pack.segments:
        try:
            L = parse_locus(s.from_)
        except Exception:
            continue
        lab = lambda i: nodes[i].label if i in nodes else None  # noqa: E731
        parent_sp = seg_speaker.get(s.parent) if s.parent else None
        frames[L.path[0]].append([s.from_, s.to, lab(s.speaker) if s.speaker else None,
                                  (s.speaker_raw or "").replace(" uvāca", "") or None,
                                  lab(s.addressee) if s.addressee else None, s.depth,
                                  lab(parent_sp) if parent_sp else None])
    sections = [sec.model_dump(by_alias=True, exclude_none=True) for sec in sp.sections] if sp else []
    doc = {"corpus": corpus, "levels": sp.levels if sp else [], "books": books, "sections": sections,
           "frame_cols": ["from", "to", "speaker", "speaker_raw", "addressee", "depth", "frame_narrator"]}
    return doc, dict(frames), gloss_files


def _pred_meta(pack: Pack) -> dict[str, dict]:
    return pack.ontology.get("_merged_predicates", {}) if pack.ontology else {}


def compile_pack(pack: Pack, out_dir: Path | None = None, with_topology: bool = False) -> CompileResult:
    res = CompileResult()
    preds = _pred_meta(pack)
    nodes = {n.id: n for _, _, n in pack.nodes}
    all_edges = [e for _, _, e in pack.edges]  # review edges ship too (flagged) so the UI can inspect them
    edges = [e for e in all_edges if e.status in ("auto", "approved")]  # ranking/overview/metrics: trusted only

    # ---- graph & ranking -------------------------------------------------------------------------
    g = nx.Graph()
    g.add_nodes_from(nodes)
    deg: Counter[str] = Counter()
    for e in edges:
        w = _GROUP_WEIGHT.get(preds.get(e.p, {}).get("group", ""), 1.0)
        if g.has_edge(e.s, e.t):
            g[e.s][e.t]["weight"] += w
        else:
            g.add_edge(e.s, e.t, weight=w)
        deg[e.s] += 1
        deg[e.t] += 1
    pr = _pagerank(g) if g.number_of_edges() else {n: 1.0 for n in g}
    ent_ids = sorted(nodes, key=lambda i: (-pr.get(i, 0), i))
    idx = {i: k for k, i in enumerate(ent_ids)}

    # ---- overview: top-K entities, projected through shared verses ---------------------------------
    top = ent_ids[:OVERVIEW_MAX]
    topset = set(top)
    h = nx.Graph()
    h.add_nodes_from(top)
    by_locus: dict[str, set[str]] = defaultdict(set)
    for e in edges:
        if e.s in topset and e.t in topset:
            h.add_edge(e.s, e.t, weight=h.get_edge_data(e.s, e.t, {"weight": 0})["weight"] + 2)
        for a, b in ((e.s, e.t), (e.t, e.s)):
            if a in topset and is_locus(b):
                by_locus[b].add(a)
    for ents in by_locus.values():
        if 1 < len(ents) <= 12:
            el = sorted(ents)
            for i, a in enumerate(el):
                for b in el[i + 1:]:
                    w = h.get_edge_data(a, b, {"weight": 0})["weight"] + 1
                    h.add_edge(a, b, weight=w)
    ov_edges = sorted(h.edges(data="weight"), key=lambda x: (-x[2], x[0], x[1]))[: 3 * len(top)]
    h2 = nx.Graph()
    h2.add_nodes_from(top)
    h2.add_weighted_edges_from(ov_edges)
    pos = nx.spring_layout(h2, seed=7, weight="weight", iterations=150) if top else {}
    comms = nx.community.louvain_communities(h2, seed=7, weight="weight") if h2.number_of_edges() else [set(top)]
    comms = [c for c in comms if c]  # empty packs (pre-extraction epics) have no communities
    comm_of = {n: ci for ci, c in enumerate(sorted(comms, key=lambda c: (-len(c), sorted(c)[0]))) for n in c}
    kinds_list = sorted({nodes[n].kind for n in top})
    overview = {  # self-sufficient first paint: positions + labels + kind, no other fetch needed
        "nodes": [[idx[n], round(float(pos[n][0]) * 1000), round(float(pos[n][1]) * 1000), comm_of.get(n, -1),
                   nodes[n].label, kinds_list.index(nodes[n].kind)] for n in top],
        "edges": [[idx[a], idx[b], round(w, 1)] for a, b, w in ov_edges],
        "cols": ["entity", "x", "y", "community", "label", "kind"], "kinds": kinds_list,
    }

    # ---- first locus per entity ----------------------------------------------------------------------
    # an entity's own grounded prov (its first mention, with a verbatim quote) wins; otherwise the earliest
    # edge locus (adapter packs whose nodes carry no prov)
    first: dict[str, str] = {nid: next(p.locus for p in n.prov if p.locus) for nid, n in nodes.items()
                             if any(p.locus for p in n.prov)}
    for e in edges:
        for p in e.prov:
            if p.locus:
                for end in (e.s, e.t):
                    if end in nodes and not any(p.locus for p in nodes[end].prov):
                        cur = first.get(end)
                        if cur is None or parse_locus(p.locus).sort_key < parse_locus(cur).sort_key:
                            first[end] = p.locus
    entities = {
        "cols": ["id", "label", "kind", "class", "degree", "community", "first"],
        "rows": [[i, nodes[i].label, nodes[i].kind, nodes[i].cls, deg.get(i, 0), comm_of.get(i, -1), first.get(i)]
                 for i in ent_ids],
    }

    # ---- search keys --------------------------------------------------------------------------------
    keys: dict[str, set[int]] = defaultdict(set)

    def _add(name: str | None, i: str) -> None:
        if not name:
            return
        for k in {match_key(name), nfc(name).lower().strip()}:  # folded key + exact lowercase (prefix search)
            if k:
                keys[k].add(idx[i])

    for i, n in nodes.items():
        _add(n.label, i)
        _add(n.en, i)
        _add(n.sa, i)
    if pack.aliases:
        for ae in pack.aliases.entities:
            if ae.id in idx:
                for a in ae.aliases:
                    _add(a.a, ae.id)
    search = {"keys": sorted([k, sorted(v)] for k, v in keys.items())}

    # ---- ego neighbourhoods (top-40, round-robin across predicates) ---------------------------------
    nbrs: dict[str, dict[str, list]] = defaultdict(lambda: defaultdict(list))
    for e in all_edges:
        loc = next((p.locus for p in e.prov if p.locus), None)
        rv = 0 if e.status in ("auto", "approved") else 1
        if e.s in nodes:
            nbrs[e.s][e.p].append([e.t, ">", loc, rv])
        if e.t in nodes:
            nbrs[e.t][e.p].append([e.s, "<", loc, rv])
    ego_all: dict[str, dict] = {}
    for i in ent_ids:
        groups = nbrs.get(i, {})
        ranked = {p: sorted(v, key=lambda x: (x[3], -deg.get(x[0], 0), str(x[0]))) for p, v in groups.items()}
        order = sorted(ranked, key=lambda p: (-_GROUP_WEIGHT.get(preds.get(p, {}).get("group", ""), 1), p))
        picked: dict[str, list] = defaultdict(list)
        n_pick, depth = 0, 0
        while n_pick < EGO_MAX and any(depth < len(ranked[p]) for p in order):
            for p in order:
                if depth < len(ranked[p]) and n_pick < EGO_MAX:
                    t, d, loc, rv = ranked[p][depth]
                    picked[p].append([idx.get(t, t), d, loc, rv])  # rv=1 → status review
                    n_pick += 1
            depth += 1
        ego_all[i] = {"n": {p: v for p, v in picked.items()}, "total": {p: len(v) for p, v in groups.items()}}
    n_buckets = 16
    while True:
        buckets: dict[int, dict] = defaultdict(dict)
        for i, v in ego_all.items():
            buckets[_crc(i) % n_buckets][i] = v
        ego_files = {b: dumps(v) for b, v in buckets.items()}
        if not ego_files or max(gz_size(x) for x in ego_files.values()) <= BUDGETS["ego"] or n_buckets >= 4096:
            break
        n_buckets *= 2

    # ---- text/link shards per spine unit -------------------------------------------------------------
    links: dict[str, list] = defaultdict(list)
    for e in all_edges:
        for a, b in ((e.s, e.t), (e.t, e.s)):
            if is_locus(a) and b in idx:
                links[a].append([e.p, idx[b], 0 if e.status in ("auto", "approved") else 1])
    shards: dict[tuple[str, str], dict] = defaultdict(dict)
    for loc in set(links) | set(pack.passages):
        try:
            L = parse_locus(loc)
        except Exception:
            continue
        rec: dict = {}
        if loc in pack.passages:
            rec = pack.passages[loc].model_dump(exclude_none=True, exclude_defaults=True, by_alias=True)
            rec.pop("locus", None)
        if loc in links:
            rec["links"] = sorted(links[loc])
        shards[(L.corpus, L.unit or "_")][loc] = rec

    # ---- provenance buckets -------------------------------------------------------------------------
    prov_recs = {f"{e.s}|{e.p}|{e.t}": {"basis": e.basis, "why": e.why, "conf": e.conf, "status": e.status,
                                       "layer": e.props.get("layer"), "causal": e.props.get("causal"),
                                       "prov": [p.model_dump(exclude_none=True) for p in e.prov]}
                 for e in all_edges}

    # ---- books (semantic zoom level 2), frames (speaker turns), glosses (public-domain English) ---------
    books_doc, frame_files, gloss_files = _books_frames_gloss(pack, nodes, all_edges, idx)
    n_pb = max(1, len(edges) // 4000 + 1)
    while True:  # size-adaptive like ego buckets: double until every shard fits its budget
        pbuckets: dict[int, dict] = defaultdict(dict)
        for key, rec in prov_recs.items():
            pbuckets[_crc(key) % n_pb][key] = rec
        if not pbuckets or max(gz_size(dumps(v)) for v in pbuckets.values()) <= BUDGETS["prov"] or n_pb >= 4096:
            break
        n_pb *= 2

    # ---- metrics ------------------------------------------------------------------------------------
    cited: set[str] = set()
    for e in all_edges:
        cited.update(x for x in (e.s, e.t) if is_locus(x))
        cited.update(p.locus for p in e.prov if p.locus and is_locus(p.locus))
    metrics = {
        "nodes": len(nodes), "edges": len(edges),
        "by_kind": dict(Counter(n.kind for n in nodes.values())),
        "by_predicate": dict(Counter(e.p for e in edges)),
        "by_basis": dict(Counter(e.basis for e in edges)),
        # spine_verses: every verse the pack's corpora define; cited_verses: distinct verses at least one
        # edge stands on (endpoint or provenance). Replaces the ambiguous "verses_linked".
        "spine_verses": sum(len(u.verse_set()) for sp in pack.spines.values() for u in sp.units),
        "cited_verses": len(cited), "passages": len(pack.passages),
        "edges_with_quote": sum(1 for e in edges if any(p.quote for p in e.prov)),
        "by_layer": dict(Counter(_layer(e) for e in edges)),
    }
    pid = pack.manifest.id if pack.manifest else pack.root.name
    pred_layer: dict[str, Counter] = defaultdict(Counter)
    for e in all_edges:
        pred_layer[e.p][_layer(e)] += 1
    layers_doc = {"labels": {k: v for k, v in layer_labels(pid).items()
                             if k in metrics["by_layer"] or k == "co-cited"},
                  "by_predicate": {p: c.most_common(1)[0][0] for p, c in sorted(pred_layer.items())}}
    fullgraph = _fullgraph(nodes, all_edges, idx, pr, preds) if nodes else None
    if with_topology:
        from .topology_metrics import entity_graph, topology

        labels = {i: n.label for i, n in nodes.items()}
        metrics["topology"] = topology(entity_graph(edges, nodes), labels)
        if sum(1 for n in nodes.values() if n.kind == "person") >= 30:
            metrics["topology_persons"] = topology(entity_graph(edges, nodes, {"person"}), labels)
    chains_p = pack.root / "karma_chains.json"
    chains = None
    if chains_p.exists():
        from .util import read_json

        chains = read_json(chains_p)
        metrics["karma_chains"] = chains.get("count", 0)

    # ---- assemble -----------------------------------------------------------------------------------
    def add(name: str, kind: str, obj) -> None:
        b = obj if isinstance(obj, bytes) else dumps(obj)
        res.files.append(CompiledFile(name, kind, b, gz_size(b)))

    add("overview.json", "overview", overview)
    add("entities.json", "entities", entities)
    add("search.json", "search", search)
    for b, data in sorted(ego_files.items()):
        add(f"ego/{b}.json", "ego", data)
    for (corpus, unit), recs in sorted(shards.items()):
        add(f"text/{corpus}/{unit}.json", "text", recs)
    for b, data in sorted(pbuckets.items()):
        add(f"prov/{b}.json", "prov", data)
    add("metrics.json", "metrics", metrics)
    if fullgraph is not None:
        add("fullgraph.json", "fullgraph", fullgraph)
    if chains is not None:
        add("chains.json", "chains", chains)
    add("books.json", "books", books_doc)
    for name, obj in sorted(frame_files.items()):
        add(f"frames/{name}.json", "frames", obj)
    for name, obj in sorted(gloss_files.items()):
        add(f"gloss/{name}.json", "gloss", obj)
    cov = pack.root / "coverage.json"
    if cov.exists():
        from .util import read_json as _rj

        add("coverage.json", "coverage", _rj(cov))
    m = pack.manifest
    man = {
        "id": m.id if m else pack.root.name, "slug": m.slug if m else pack.root.name,
        "title": m.title if m else {}, "thesis": m.thesis if m else "",
        "counts": {"entities": len(nodes), "edges": len(edges)},
        "layers": layers_doc,
        "ego_buckets": n_buckets, "prov_buckets": n_pb,
        # text shards are addressable from the spine (text/<corpus>/<unit>.json) – listing them all would
        # bloat the first-load manifest for big packs (found on the Vedas pack: 1,794 shards → 12.8 KB gz)
        "files": {f.name: [len(f.data), f.gz] for f in res.files if f.kind not in ("text", "gloss", "frames")},
        "text_shards": len(shards), "frame_books": sorted(frame_files), "gloss_sections": len(gloss_files),
        # source archives (the Reader's citation view links here when a text cannot be redistributed)
        "sources": [{"id": s.id, "title": s.title, "url": s.url, "licence": s.licence, "redistribute": s.redistribute,
                     "role": s.role, "corpora": [c.id for c in m.corpora if s.id in c.sources],
                     **({"author": s.author} if s.author and s.role == "gloss" else {})}  # who an English layer is by
                    for s in (m.sources if m else [])],
    }
    add("manifest.json", "manifest", man)
    res.stats = {"entities": len(nodes), "edges": len(edges), "ego_buckets": n_buckets,
                 "text_shards": len(shards), "overview_nodes": len(top)}

    if out_dir is not None:
        digest = sha256_bytes(b"".join(sorted(f.name.encode() + f.data for f in res.files)))[:12]
        dest = Path(out_dir) / (m.slug if m else pack.root.name) / digest
        for f in res.files:
            p = dest / f.name
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_bytes(f.data)
        write_json(Path(out_dir) / (m.slug if m else pack.root.name) / "latest.json", {"hash": digest})
        res.stats["out"] = dest.as_posix()
    return res
