"""`visvarupa compile`: every pack + bridges + topology comparator → web/public/data/ (static, lazy, budgeted).

web/public/data/
  index.json                         all packs (title, thesis, counts, latest hash, first-load bytes) + bridges summary
  <slug>/latest.json                 {"hash": …}  (only file that is revalidated; everything else is immutable)
  <slug>/<hash>/manifest.json …      per-pack shards from compile.compile_pack (overview, entities, ego, text, prov,
                                     metrics incl. topology, chains)
  bridges/hubs.json                  shared hub nodes with their pack members
  bridges/textual/<a>~<b>.json       verse-level textual bridges per pack pair
  bridges/summary.json               counts per pack pair / predicate
  comparator.json                    Rāmāyaṇa vs Mahābhārata (and all packs) topology, precomputed
  api-index.json                     the compact cross-canon index of the MCP server / OG cards (apiindex.py)
web/public/llms.txt                  the llms.txt summary of the canon and the MCP endpoint (apiindex.py)
"""

from __future__ import annotations

import shutil
from collections import Counter, defaultdict
from pathlib import Path

import orjson

from .apiindex import API_INDEX_BUDGET, build_api_index, collect_pack, textual_loci, write_api_index
from .compile import BUDGETS, compile_pack, layer_labels
from .contract import load_pack
from .gates import merge_ontology
from .ids import is_locus, parse_locus
from .util import dumps, gz_size, read_json, repo_root, write_json

BRIDGE_BUDGET = 60_000
UNGRAPHED = [  # classical traditions awaiting a Tradition Pack (contributors welcome); a live slug drops out
    {"name": "Brahma Sūtras", "slug": "brahma-sutras", "corpus": "Bādarāyaṇa, 4 adhyāyas", "domain": "Vedānta darśana",
     "awaits": "bs"},
    {"name": "Bhāgavata Purāṇa", "slug": "bhagavata", "domain": "bhakti & Purāṇa", "corpus": "12 skandhas"},
    {"name": "Śiva Purāṇa", "slug": "shiva-purana", "domain": "Śaiva Purāṇa", "corpus": "7 saṃhitās"},
    {"name": "Kauṭilya's Arthaśāstra", "slug": "arthashastra", "domain": "polity & statecraft",
     "corpus": "15 adhikaraṇas"},
    {"name": "Tirukkuṟaḷ & Saṅgam", "slug": "tirukkural", "domain": "Tamil ethics & poetics",
     "corpus": "1,330 kuṟaḷ; Eṭṭuttokai & Pattuppāṭṭu"},
    {"name": "Sāraḷā Dāsa's Odia Mahābhārata", "slug": "sarala-mahabharata", "domain": "Odia itihāsa",
     "corpus": "18 parvas"},
    {"name": "Caraka Saṃhitā", "slug": "charaka", "domain": "Āyurveda", "corpus": "8 sthānas"},
    {"name": "Nāṭyaśāstra", "slug": "natyashastra", "domain": "aesthetics & performance", "corpus": "Bharata, 36 adhyāyas"},
    {"name": "Harivaṃśa", "slug": "harivamsha", "domain": "itihāsa appendix", "corpus": "khila of the Mahābhārata"},
    {"name": "Nārada Bhakti Sūtras", "slug": "narada-bhakti-sutras", "domain": "bhakti", "corpus": "84 sūtras"},
]


UNIVERSE_BUDGET = 400_000
# ring order of the Sacred Texts in the 3D Cosmos (and the 2D atlas, web/src/lib/format.ts RING_ORDER): neighbours
# are texts that quote, contain or teach one another (Upaniṣads–Gītā–Mahābhārata–Rāmāyaṇa, Yoga Sūtras beside the
# Gītā's yoga, the Devī Māhātmya beside Trika's Śakti, the Aṣṭāvakra Gītā between the Vedas' Upaniṣadic heirs).
# A pack not listed (a contributor's new text) joins the ring at the end.
UNIVERSE_ORDER = ["vedas", "upanishads", "bhagavad-gita", "mahabharata", "ramayana", "yoga-sutras", "devi-mahatmya",
                  "kashmiri-shaivism", "ashtavakra-gita"]
EPIGRAPH = {"locus": "bg:11.13", "parallel": "mbh:6.33.13", "gloss_ce": "6.33",
            "gloss_find": ("beheld", "universe")}  # Ganguli's own sentence for the verse (public domain)


def _universe(packs3d: dict[str, dict], hubs_out: list[dict], pair_counts: dict) -> dict:
    """All entities of all packs in one 3D sky: one true 3D galaxy per Sacred Text on a ring around the golden hub
    core (spaced so neighbours never touch, however many texts there are).
    Each galaxy keeps its pack's 2D community structure (azimuth, latitude band per community), PageRank pulls
    entities to the core, low-degree entities form the outer halo. Deterministic. Columnar."""
    import math

    import zlib

    order = [s for s in UNIVERSE_ORDER if s in packs3d] + sorted(set(packs3d) - set(UNIVERSE_ORDER))
    nmax = max((len(packs3d[s]["fg"]["nodes"]) for s in order), default=1)
    kinds = sorted({k for s in order for k in packs3d[s]["fg"]["kinds"]})
    nodes, labels, edges, centers, radii, offset = [], [], [], [], [], {}
    # galaxy radius ∝ √size (the largest Sacred Text is the grandest); centres on a hexagon far enough apart that
    # neighbouring galaxies never touch, alternating gently above / below the hub plane
    # galaxy size = half its entities, half the text itself (spine verses): the 73,816-verse Mahābhārata is the
    # grandest galaxy even though the Vedic Anukramaṇī names more entities
    vmax = max((packs3d[s].get("verses") or 1 for s in order), default=1)
    rad_of = {slug: 220.0 + 560.0 * (0.5 * math.sqrt(len(packs3d[slug]["fg"]["nodes"]) / nmax)
                                     + 0.5 * math.sqrt((packs3d[slug].get("verses") or 0) / vmax)) for slug in order}
    m = len(order)
    R = max([1500.0] + [(rad_of[order[i]] + rad_of[order[(i + 1) % m]] + 380.0) / (2 * math.sin(math.pi / m))
                        for i in range(m)] if m > 1 else [1500.0])
    ga = math.pi * (3 - math.sqrt(5))

    def jit(key: str, lo: float, hi: float) -> float:  # deterministic jitter in [lo, hi)
        return lo + (zlib.crc32(key.encode()) / 0xFFFFFFFF) * (hi - lo)

    for pi, slug in enumerate(order):
        fg = packs3d[slug]["fg"]
        th = 2 * math.pi * pi / m - math.pi / 2
        # a gentle wave above / below the hub plane, symmetric for any number of texts (alternating ± for even rings)
        lift = (0.1 if pi % 2 else -0.1) if m % 2 == 0 else -0.1 * math.cos(2 * th)
        c = (R * math.cos(th), R * lift, R * math.sin(th))
        centers.append([round(c[0]), round(c[1]), round(c[2])])
        gr = rad_of[slug]
        radii.append(round(gr))
        deg = [0] * len(fg["nodes"])
        for e in fg["edges"]:
            deg[e[0]] += 1
            deg[e[1]] += 1
        # galaxy frame: tilted ~24° toward the centre so each one shows its face to an overview camera
        rx, rz = -math.cos(th), -math.sin(th)
        tilt = math.radians(24)
        u = (-rz, 0.0, rx)
        v = (rx * math.cos(tilt), math.sin(tilt), rz * math.cos(tilt))
        nn = (-rx * math.sin(tilt), math.cos(tilt), -rz * math.sin(tilt))
        offset[slug] = len(nodes)
        halo_k = 0
        for k, (x, y, comm, kind, rank) in enumerate(fg["nodes"]):
            key = f"{slug}:{k}"
            if deg[k] <= 1:  # low-degree / unconnected entities fold into the outer halo (never a row)
                yy = 1 - 2 * ((halo_k * 0.61803398875) % 1.0)
                rr = math.sqrt(max(0.0, 1 - yy * yy))
                az = halo_k * ga
                halo_k += 1
                rho = gr * jit(key + "r", 0.86, 1.04)
                local = (rho * rr * math.cos(az), rho * yy * 0.9, rho * rr * math.sin(az))
            else:
                # community structure from the 2D layout (azimuth + planar distance), PageRank pulls toward the core,
                # communities get their own latitude band, a gentle spiral twist with distance
                az = math.atan2(y, x)
                planar = min(1.0, math.hypot(x, y) / 860.0)
                core = 1.0 - rank / 1000.0
                rho = gr * max(0.06, min(1.0, 0.55 * planar + 0.45 * core ** 0.85))
                az += 1.1 * (rho / gr)  # spiral arms
                band = (((max(comm, 0) * 0.61803398875) % 1.0) * 2 - 1) * 1.15  # ±66°: communities fill the sphere
                el = band * (0.35 + 0.65 * rho / gr) + jit(key + "e", -0.35, 0.35)
                local = (rho * math.cos(el) * math.cos(az), rho * math.sin(el) * 0.88, rho * math.cos(el) * math.sin(az))
            # local (a = tangent, b = up, d = radial) → world
            a, b, d = local
            p = [c[i] + u[i] * a + nn[i] * b + v[i] * d for i in range(3)]
            nodes.append([round(p[0]), round(p[1]), round(p[2]), pi, kinds.index(fg["kinds"][kind]), rank, k])
            labels.append(fg["labels"][k])
        cap = max(300, int(1.25 * len(fg["nodes"])))
        top = sorted(fg["edges"], key=lambda e: (-e[3], e[0], e[1]))[:cap]
        for e in sorted(top, key=lambda e: (e[0], e[1])):
            edges.append([offset[slug] + e[0], offset[slug] + e[1], e[4]])
    # hubs on a Fibonacci sphere at the centre, the widest first
    hubs = sorted(hubs_out, key=lambda h: (-len({m["pack"] for m in h["members"]}), h["id"]))
    hub_rows, arcs = [], []
    ga = math.pi * (3 - math.sqrt(5))
    for hi, h in enumerate(hubs):
        yy = 1 - 2 * (hi + 0.5) / max(len(hubs), 1)
        r = math.sqrt(max(0.0, 1 - yy * yy))
        rad = 300.0
        hub_rows.append([round(rad * r * math.cos(hi * ga)), round(rad * yy), round(rad * r * math.sin(hi * ga)),
                         len({m["pack"] for m in h["members"]}), h["kind"]])
        for m in h["members"]:
            slug = next((s for s in order if packs3d[s]["id"] == m["pack"]), None)
            k = packs3d[slug]["eidx"].get(m["id"]) if slug else None
            if k is not None:
                arcs.append([offset[slug] + k, hi])
    pid2i = {packs3d[s]["id"]: i for i, s in enumerate(order)}
    # textual links per pack pair, and how many of them are curated doctrinal resonances (drawn as their own arcs)
    pack_arcs = sorted([[pid2i[a], pid2i[b], sum(c.values()), c.get("RESONATES_WITH", 0)]
                        for pair, c in pair_counts.items() for a, b in [pair.split("~")] if a in pid2i and b in pid2i],
                       key=lambda x: (-x[2], x[0], x[1]))
    return {
        "packs": [{"slug": s, "id": packs3d[s]["id"], "title": packs3d[s]["title"], "center": centers[i],
                   "radius": radii[i], "offset": offset[s], "count": len(packs3d[s]["fg"]["nodes"]),
                   **({"short": packs3d[s]["short"]} if packs3d[s].get("short") else {})}
                  for i, s in enumerate(order)],
        "kinds": kinds, "node_cols": ["x", "y", "z", "pack", "kind", "rank", "entity"], "nodes": nodes,
        "labels": labels, "edges": edges, "edge_cols": ["a", "b", "review"],
        "hubs": hub_rows, "hub_cols": ["x", "y", "z", "packs", "kind"],
        "hub_ids": [h["id"] for h in hubs], "hub_labels": [h["label"] for h in hubs],
        "hub_arcs": arcs, "hub_arc_cols": ["node", "hub"],
        "pack_arcs": pack_arcs, "pack_arc_cols": ["packA", "packB", "textual_links", "resonances"],
        "stats": {"entities": len(nodes), "edges": len(edges), "hubs": len(hubs), "hub_arcs": len(arcs)},
    }


def _epigraph(pack_dirs: list[Path]) -> dict | None:
    """The hero epigraph, compiled from data (never retyped): Devanāgarī + IAST of bg:11.13 from the Gītā
    pack, English from K. M. Ganguli's public-domain translation (the Mahābhārata gloss, CE 6.33)."""
    from .util import read_jsonl

    by = {d.name: d for d in pack_dirs}
    loc = EPIGRAPH["locus"]
    rec = None
    if "bhagavad-gita" in by:
        f = by["bhagavad-gita"] / "corpus/bg" / f"{loc.split(':')[1].split('.')[0]}.jsonl"
        rec = next((r for r in read_jsonl(f) if r.get("locus") == loc), None) if f.exists() else None
    if not rec:
        return None
    en, en_ref = None, None
    gdir = by.get("mahabharata", Path("-")) / "gloss/kmg"
    for f in sorted(gdir.glob("*.jsonl")) if gdir.exists() else []:
        for r in read_jsonl(f):
            if EPIGRAPH["gloss_ce"] in r.get("ce", []):
                import re

                for s in re.split(r"(?<=[.;])\s+", r.get("text", "")):
                    if all(w in s.lower() for w in EPIGRAPH["gloss_find"]):
                        en, en_ref = s.strip(), f"Bhīṣma Parva, section {r['ref'].split('.')[-1]}"
                        break
    return {"locus": loc, "parallel": EPIGRAPH["parallel"], "dev": rec.get("dev"), "iast": rec.get("sa"),
            "en": en, "en_by": "K. M. Ganguli (tr.)" if en else None, "en_ref": en_ref}


def _repo_url(root: Path) -> str | None:
    """pyproject.toml [project.urls] Repository: the one place the clone URL is written down."""
    import tomllib

    p = root / "pyproject.toml"
    if not p.exists():
        return None
    return tomllib.loads(p.read_text(encoding="utf-8")).get("project", {}).get("urls", {}).get("Repository")


def _pack_of(ref: str, corpus_owner: dict[str, str]) -> str:
    if ref.startswith("canon:"):
        return "canon"
    if is_locus(ref):
        return corpus_owner.get(parse_locus(ref).corpus, "?")
    return ref.split(":", 1)[0]


def compile_all(pack_dirs: list[Path], out: Path) -> dict:
    out = Path(out)
    root = repo_root()
    if not out.is_absolute():
        out = root / out
    if root.resolve() not in out.resolve().parents:
        raise RuntimeError(f"refusing to write outside the repo: {out}")
    index, over, comparator, sizes = [], [], {}, {}
    corpus_owner: dict[str, str] = {}
    packs3d: dict[str, dict] = {}
    api_packs: dict[str, dict] = {}
    links_p = root / "bridges/links.json"
    links_all = read_json(links_p)["links"] if links_p.exists() else []
    need_loci = textual_loci(links_all)
    for d in pack_dirs:
        pack = load_pack(d)
        merge_ontology(pack)
        m = pack.manifest
        for c in m.corpora:
            corpus_owner[c.id] = m.id
        dest = out / m.slug
        if dest.exists():
            shutil.rmtree(dest)
        res = compile_pack(pack, out, with_topology=True)
        over += [[m.slug, f.name, f.gz, BUDGETS.get(f.kind, 0) if f.kind != "first_load" else BUDGETS["first_load"]]
                 for f in res.over_budget(m.budgets)]
        metrics = orjson.loads(next(f.data for f in res.files if f.name == "metrics.json"))
        fg = next((f.data for f in res.files if f.name == "fullgraph.json"), None)
        if fg:
            ents = orjson.loads(next(f.data for f in res.files if f.name == "entities.json"))["rows"]
            packs3d[m.slug] = {"slug": m.slug, "id": m.id, "title": m.title.get("en"), "fg": orjson.loads(fg),
                               "verses": metrics.get("spine_verses"), "short": m.ui.get("short"),
                               "eidx": {r[0]: k for k, r in enumerate(ents)}}
        api_packs[m.slug] = collect_pack(pack, {f.name: f.data for f in res.files}, need_loci)
        latest = read_json(dest / "latest.json")["hash"]
        summ = res.summary()
        sizes[m.slug] = {"first_load_gz": summ["first_load_gz"],
                         "max_gz": {k: v["gz_max"] for k, v in summ["by_kind"].items()},
                         "total_gz": sum(v["gz_total"] for v in summ["by_kind"].values()),
                         "files": sum(v["files"] for v in summ["by_kind"].values())}
        index.append({"id": m.id, "slug": m.slug, "title": m.title, "thesis": m.thesis, "tradition": m.tradition,
                      "corpora": [{"id": c.id, "title": c.title, "levels": c.levels} for c in m.corpora],
                      "has_passages": bool(pack.passages), "ego_buckets": res.stats.get("ego_buckets"),
                      "accent": m.ui.get("accent"),
                      # presentation the web reads instead of hard-coding packs: shelf position, copperplate art
                      # (process_assets.py → assets/<plate>.webp; none = an engraved title plate), short name
                      **{k: m.ui[k] for k in ("order", "plate", "short", "accent_light") if m.ui.get(k) is not None},
                      "hash": latest, "counts": {"entities": metrics["nodes"],
                      "edges": metrics["edges"], "karma_chains": metrics.get("karma_chains", 0),
                      "spine_verses": metrics.get("spine_verses"), "cited_verses": metrics.get("cited_verses")},
                      "layers": {k: v for k, v in layer_labels(m.id).items() if k in (metrics.get("by_layer") or {})},
                      "first_load_gz": summ["first_load_gz"]})
        tp = metrics.get("topology_persons")
        use_persons = bool(tp and tp.get("edges"))  # persons-only graph can be empty (Upaniṣads: verse→person only)
        topo = tp if use_persons else metrics.get("topology")
        comparator[m.slug] = {"title": m.title.get("en"), "scope": "persons" if use_persons else "all entities",
                              "topology": topo, "by_layer": metrics.get("by_layer")}

    # ---- bridges -------------------------------------------------------------------------------------
    bdir = out / "bridges"
    if bdir.exists():
        shutil.rmtree(bdir)
    bsum: dict = {}
    hubs_out: list[dict] = []
    textual: dict[str, list] = {}
    api_textual: list[dict] = []
    if links_p.exists():
        hubs = read_json(root / "bridges/hubs.json")["hubs"]
        links = links_all
        members = defaultdict(list)
        textual = defaultdict(list)
        pair_counts: dict[str, Counter] = defaultdict(Counter)
        for lk in links:
            if lk["kind"] == "hub":
                members[lk["t"]].append({"pack": _pack_of(lk["s"], corpus_owner), "id": lk["s"], "p": lk["p"],
                                         "locus": (lk.get("prov") or [{}])[0].get("locus"),
                                         "status": lk.get("status", "auto"), "why": lk.get("why")})
            else:
                a, b = sorted((_pack_of(lk["s"], corpus_owner), _pack_of(lk["t"], corpus_owner)))
                rec = {k: lk[k] for k in ("s", "s_to", "p", "t", "t_to", "props", "why", "status", "cite")
                       if lk.get(k) is not None}
                if lk["p"] == "RESONATES_WITH":  # both verses' own words, cut from the committed passages
                    rec["quotes"] = {pr["locus"]: pr["quote"] for pr in lk.get("prov", []) if pr.get("quote")}
                q = next((p.get("quote") for p in lk.get("prov", []) if p.get("quote")), None)
                if q:  # doctrinal bridges carry the verse's own words (cut from the committed passage)
                    rec["quote"] = q
                textual[f"{a}~{b}"].append(rec)
                # the API index's path graph needs the verse each textual link stands on (not shipped in the shards)
                api_textual.append({**rec, "prov_locus": next((pr["locus"] for pr in lk.get("prov", []) if pr.get("locus")),
                                                              None)})
                pair_counts[f"{a}~{b}"][lk["p"]] += 1
        hubs_out = [{"id": h["id"], "label": h["label"], "kind": h["kind"], "origin": h["origin"],
                     "members": members.get(h["id"], [])} for h in hubs]
        raw_hub = {h["id"]: h for h in hubs}  # curated split / desc notes travel to the API index only
        files = {"hubs.json": hubs_out}
        for pair, recs in textual.items():
            files[f"textual/{pair}.json"] = recs
        hub_pairs = Counter()
        for h in hubs_out:
            ps = sorted({mm["pack"] for mm in h["members"]})
            for i, a in enumerate(ps):
                for b in ps[i + 1:]:
                    hub_pairs[f"{a}~{b}"] += 1
        bsum = {"hubs": len(hubs_out), "hubs_multi_pack": sum(1 for h in hubs_out
                                                             if len({mm["pack"] for mm in h["members"]}) >= 2),
                "textual_links": sum(len(v) for v in textual.values()),
                "hub_links": sum(len(v) for v in members.values()),
                "textual_by_pair": {k: dict(v) for k, v in sorted(pair_counts.items())},
                "shared_hubs_by_pair": dict(sorted(hub_pairs.items()))}
        files["summary.json"] = bsum
        if packs3d:  # lazy: fetched only when the 3D Observatory opens
            uni = _universe(packs3d, hubs_out, pair_counts)
            b = dumps(uni)
            (out / "universe-3d.json").write_bytes(b)
            sizes["universe_gz"] = gz_size(b)
            sizes["universe"] = uni["stats"]
            if gz_size(b) > UNIVERSE_BUDGET:
                over.append(["universe", "universe-3d.json", gz_size(b), UNIVERSE_BUDGET])
        for name, obj in files.items():
            b = dumps(obj)
            p = bdir / name
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_bytes(b)
            gz = gz_size(b)
            sizes.setdefault("bridges", {})[name] = gz
            if gz > BRIDGE_BUDGET:
                over.append(["bridges", name, gz, BRIDGE_BUDGET])

    # cross-references a pack already records to a corpus no pack holds yet (e.g. the Upaniṣads' 'bs' = Brahma Sūtras
    # citations): the number of links a contributor's new text would close, read from the data, never typed
    awaiting: Counter = Counter()
    for d in pack_dirs:
        bc = d / "bridge_candidates.jsonl"
        for r in (orjson.loads(x) for x in bc.read_bytes().splitlines() if x.strip()) if bc.exists() else []:
            c = str(r.get("t_ref", "")).split(":")[0]
            if c and c not in corpus_owner and not str(r.get("t_ref", "")).startswith("canon:"):
                awaiting[c] += 1
    if bsum:
        bsum["awaiting"] = dict(sorted(awaiting.items()))
    # ---- global coverage (Digital Renaissance view) --------------------------------------------------
    live = {row["slug"] for row in index} | {row["id"] for row in index}
    cov = {"updated": None, "epics": {}, "packs": [],
           "ungraphed": [{**u, **({"closes": awaiting[u["awaits"]]} if u.get("awaits") in awaiting else {})}
                         for u in UNGRAPHED if u["slug"] not in live]}
    for d in pack_dirs:
        cp = d / "coverage.json"
        if cp.exists():
            c = read_json(cp)
            cov["epics"][d.name] = c
            cov["updated"] = max(filter(None, [cov["updated"], c.get("updated")]), default=None)
    for row in index:
        mt = read_json(out / row["slug"] / row["hash"] / "metrics.json")
        cov["packs"].append({"slug": row["slug"], "title": row["title"].get("en"), "entities": mt["nodes"],
                             "edges": mt["edges"], "by_layer": mt.get("by_layer"),
                             "status": "extracting" if row["slug"] in cov["epics"] else "imported"})
    write_json(out / "coverage.json", cov, pretty=False)
    sizes["coverage_gz"] = gz_size((out / "coverage.json").read_bytes())

    comp = {"pair": ["ramayana", "mahabharata"], "labels": {"ramayana": "Maryādā (the ordered ideal)",
                                                           "mahabharata": "Dharma-saṅkaṭa (dharma under strain)"},
            "packs": comparator,
            "note": "Persons-only entity graphs (co-presence + speech + extracted relations). Structural layer "
                    "covers 100% of both epics; extracted (causal) layer grows with the workqueue."}
    write_json(out / "comparator.json", comp, pretty=False)
    write_json(out / "index.json", {"packs": sorted(index, key=lambda x: x["slug"]), "bridges": bsum,
                                    "comparator": "comparator.json", "universe": "universe-3d.json",
                                    "epigraph": _epigraph(pack_dirs), "repo": _repo_url(root)}, pretty=False)
    sizes["index_gz"] = gz_size((out / "index.json").read_bytes())
    # ---- the cross-canon API index (MCP server, OG cards) + llms.txt ---------------------------------
    api_hubs = [{**h, **{k: raw_hub[h["id"]][k] for k in ("split", "desc") if raw_hub.get(h["id"], {}).get(k)}}
                for h in hubs_out] if hubs_out else []
    api = build_api_index(index, api_packs, api_hubs, api_textual, bsum, repo=_repo_url(root))
    raw, gz = write_api_index(out, api)
    sizes["api_index"] = {"bytes": raw, "gz": gz, "entities": len(api["ents"]), "hubs": len(api["hubs"]),
                          "adjacency": len(api["adj"]), "verses": len(api["verses"]), "chains": len(api["chains"])}
    if gz > API_INDEX_BUDGET:
        over.append(["api", "api-index.json", gz, API_INDEX_BUDGET])
    sizes["comparator_gz"] = gz_size((out / "comparator.json").read_bytes())
    return {"out": out.as_posix(), "packs": len(index), "sizes": sizes, "over_budget": over}
