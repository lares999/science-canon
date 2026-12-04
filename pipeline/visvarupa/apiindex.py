"""`visvarupa compile` → web/public/data/api-index.json + web/public/llms.txt (Phase 10A).

One compact cross-canon shard that the stateless MCP server (`api/mcp.js`), the Open Graph cards (`api/og.js`) and
the browser can all load in one fetch:

  packs[]      every Sacred Text's manifest summary (corpora, counts, sources + licences, shard hash, ego buckets)
  totals       canon totals (summed here from the compiled data – never typed)
  ents[]       every entity, in each pack's entities.json order (global index = pack offset + local index):
               [id, label, kindIdx, rank 0–1000, firstLocus, hubIdx | -1, cited edges, "aka keys"]
  hubs[]       every cross-text hub with its members, verification status and the curated notes of bridges.py
               (identity verified · homonym · split: "the Vedic Sītā is the Furrow …")
  verses[]     the verses the path graph stands on (textual-bridge endpoints)
  adj[]        weighted, verse-cited adjacency for shortest paths: [a, b, predIdx, cost, locus, flags]
               nodes 0…E-1 entities · E…E+H-1 hubs · E+H… verses; flags 1 = review, 2 = cross-text,
               4 = causal layer, 8 = structural layer, 16 = doctrinal / semantic layer
  textual[]    every textual bridge (parallels, quotations, containment, retellings, doctrinal links)
  chains[]     every Karma Chain: steps (label, kind, locus, entity) and hops (predicate, causal, locus, status)
  episodes[]   named spine sections (upaparvans, kāṇḍa episodes, embedded texts)

Everything is derived deterministically from the packs and bridges; the shard is key-sorted, so rebuilds are
byte-identical, and it is gzip-budgeted like every other compiled file.
"""

from __future__ import annotations

import re
from collections import Counter, defaultdict
from pathlib import Path

import orjson

from .compile import _GROUP_WEIGHT
from .ids import is_locus
from .translit import dev_to_iast, iast_to_dev, match_key
from .util import dumps, gz_size

API_INDEX_BUDGET = 600_000  # gzip bytes
SITE_URL = "https://visvarupa.vercel.app"
MCP_PATH = "/api/mcp"
ADJ_PER_NODE = 10  # strongest verse-cited ties kept per entity for path finding
VERSE_ENTS = 3  # entities attached to each parallel verse (highest-ranked first)
COCITE_MAX = 12  # a verse naming more entities than this is a list, not a tie
AKA_MAX = 8  # alias search keys per entity
_DEVA = re.compile(r"[\u0900-\u097F]")
_IAST_NAME = re.compile(r"^[A-Za-z\u0100\u0101\u012A\u012B\u016A\u016B\u1E5A\u1E5B\u1E5C\u1E5D\u1E36\u1E37\u1E42\u1E43\u1E24\u1E25\u1E44\u1E45\u00D1\u00F1\u1E6C\u1E6D\u1E0C\u1E0D\u1E46\u1E47\u015A\u015B\u1E62\u1E63' -]+$")  # a plain IAST name: no English gloss, no parentheses
# path costs in tenths: cost = round(60 / strength); review ×1.5; hubs and parallels are cheap identities
HUB_COST = {("SAME_AS", "approved"): 10, ("SAME_AS", "auto"): 15, ("INSTANCE_OF", "approved"): 12,
            ("INSTANCE_OF", "auto"): 18}
HUB_COST_REVIEW = 30
MENTION_COST = 30
PARALLEL_COST = {"PARALLEL": 10, "QUOTES": 10, "RESONATES_WITH": 18}  # verse ↔ verse (a resonance is a reading)
F_REVIEW, F_CROSS, F_CAUSAL, F_STRUCTURAL, F_DOCTRINAL = 1, 2, 4, 8, 16
LAYER_FLAG = {"causal": F_CAUSAL, "structural": F_STRUCTURAL, "co-cited": F_STRUCTURAL}  # anything else: doctrinal


def _cost(strength: float) -> int:
    return max(10, min(240, round(60 / max(strength, 0.25))))


def _path_pair(lk: dict) -> bool:
    """a verse ↔ verse bridge the path graph walks: single-verse parallels / quotations, and doctrinal resonances
    (which may name a range; the path stands on its first verse)"""
    if lk.get("kind") == "hub" or lk.get("p") not in PARALLEL_COST:
        return False
    if not (is_locus(lk.get("s", "")) and is_locus(lk.get("t", ""))):
        return False
    return lk["p"] == "RESONATES_WITH" or (not lk.get("s_to") and not lk.get("t_to"))


def textual_loci(links: list[dict]) -> set[str]:
    """Verse endpoints of every textual bridge: the verses the path graph needs entities for."""
    return {x for lk in links if lk.get("kind") != "hub" for x in (lk.get("s", ""), lk.get("t", "")) if is_locus(x)}


# other textual links walk the path graph too (Trika concept → Gītā verse, a commentary → its text, Rāmopākhyāna …);
# each hop stands on its verse endpoint, else on the link's own provenance locus
TEXTUAL_COST = {"RELATED_TO": 22, "COMMENTS_ON": 30, "CONTAINS_TEXT": 12, "RETELLS": 16, "QUOTES": 12, "CITES": 16,
                "DERIVED_FROM": 16, "PARALLEL": 12}
TEXTUAL_DOCTRINAL = {"RELATED_TO", "COMMENTS_ON"}


def _layer_flag(e) -> int:
    return LAYER_FLAG.get(e.props.get("layer") or "semantic", F_DOCTRINAL)


def collect_pack(pack, files: dict[str, bytes], need_loci: set[str]) -> dict:
    """Per-pack material for the API index, taken while the pack is in memory (compile_all frees it after)."""
    ents = orjson.loads(files["entities.json"])["rows"]
    fg = orjson.loads(files["fullgraph.json"]) if "fullgraph.json" in files else None
    ranks = [n[4] for n in fg["nodes"]] if fg else [0] * len(ents)
    idx = {r[0]: k for k, r in enumerate(ents)}
    nodes = {n.id: n for _, _, n in pack.nodes}
    preds = (pack.ontology or {}).get("_merged_predicates", {})

    # ---- alias search keys (the label itself is folded client-side) ----
    aka: dict[str, set[str]] = defaultdict(set)
    for nid, n in nodes.items():
        for name in (n.en, n.sa):
            if name:
                aka[nid].add(match_key(name))
    if pack.aliases:
        for ae in pack.aliases.entities:
            if ae.id in idx:
                for a in ae.aliases:
                    aka[ae.id].add(match_key(a.a))
    aka_s = {}
    for nid, ks in aka.items():
        own = match_key(nodes[nid].label) if nid in nodes else ""
        keep = sorted((k for k in ks if len(k) >= 3 and k != own), key=lambda k: (len(k), k))[:AKA_MAX]
        if keep:
            aka_s[nid] = " ".join(keep)

    # ---- strongest verse-cited tie per entity pair ----
    best: dict[tuple[str, str], tuple] = {}  # (a, b) → (strength, pred, s, t, locus, trusted)
    by_locus: dict[str, set[str]] = defaultdict(set)
    at_verse: dict[str, dict[str, tuple]] = defaultdict(dict)  # parallel verse → {entity: (predicate, verse is subject)}
    for _, _, e in pack.edges:
        trusted = e.status in ("auto", "approved")
        loc = next((p.locus for p in e.prov if p.locus), None)
        if e.s in idx and e.t in idx and e.s != e.t and loc:
            w = _GROUP_WEIGHT.get(preds.get(e.p, {}).get("group", ""), 1.0) * (1.0 if trusted else 0.5)
            key = (e.s, e.t) if e.s < e.t else (e.t, e.s)
            cand = (w, e.p, e.s, e.t, loc, trusted, _layer_flag(e))
            cur = best.get(key)
            if cur is None or (cand[0], cand[5], cur[1], cur[4]) > (cur[0], cur[5], cand[1], cand[4]):
                best[key] = cand
            continue
        if not trusted:
            continue
        for a, b in ((e.s, e.t), (e.t, e.s)):
            if is_locus(a) and b in idx:
                by_locus[a].add(b)
                if a in need_loci:
                    at_verse[a].setdefault(b, (e.p, a == e.s, _layer_flag(e)))
    # co-citation (two entities linked to the same verse) ties entities the text names together but no direct edge
    # joins – the Vedic seer and deity of one sūkta. A tie counts the verses; its locus is the first of them.
    co: dict[tuple[str, str], list] = {}
    for loc in sorted(by_locus):
        el = sorted(by_locus[loc])
        if 1 < len(el) <= COCITE_MAX:
            for i, a in enumerate(el):
                for b in el[i + 1:]:
                    if (a, b) not in best:
                        rec = co.setdefault((a, b), [0, loc])
                        rec[0] += 1
    for key, (n, loc) in co.items():
        best[key] = (0.25 * min(n, 8), "CO_CITED", key[0], key[1], loc, True, F_STRUCTURAL)
    nb: dict[str, list] = defaultdict(list)
    for key, c in best.items():
        nb[key[0]].append((-c[0], key))
        nb[key[1]].append((-c[0], key))
    keep: set[tuple[str, str]] = set()
    for lst in nb.values():
        lst.sort()
        keep.update(k for _, k in lst[:ADJ_PER_NODE])
    adj = []
    for key in sorted(keep):
        w, p, s, t, loc, trusted, lay = best[key]
        adj.append([idx[s], idx[t], p, _cost(w), loc, lay | (0 if trusted else F_REVIEW)])  # review: half strength
    verse_ents = {loc: sorted(m.items(), key=lambda kv: idx[kv[0]])[:VERSE_ENTS] for loc, m in at_verse.items()}

    m = pack.manifest
    man = orjson.loads(files["manifest.json"])
    books = orjson.loads(files["books.json"]) if "books.json" in files else {}
    chains = orjson.loads(files["chains.json"]) if "chains.json" in files else None
    dev = {nid: n.sa for nid, n in nodes.items() if n.sa and _DEVA.search(n.sa)}  # a node's own Devanāgarī name
    return {
        "id": m.id, "slug": m.slug, "ents": ents, "ranks": ranks, "aka": aka_s, "adj": adj, "dev": dev,
        "verse_ents": verse_ents, "sources": man.get("sources", []), "sections": books.get("sections", []),
        "chains": (chains or {}).get("chains", []),
    }


def build_api_index(index_rows: list[dict], api_packs: dict[str, dict], hubs_out: list[dict],
                    textual: list[dict], bsum: dict, repo: str | None = None) -> dict:
    from .bridges import HUB_HOMONYMS, HUB_VERIFIED

    rows = sorted(index_rows, key=lambda r: r["slug"])
    kinds: list[str] = sorted({e[2] for p in api_packs.values() for e in p["ents"]})
    kix = {k: i for i, k in enumerate(kinds)}
    pred_set: set[str] = set()
    ents, packs, offset = [], [], 0
    gidx: dict[str, int] = {}
    for r in rows:
        ap = api_packs[r["slug"]]
        for k, e in enumerate(ap["ents"]):
            gidx[e[0]] = offset + k
        packs.append({
            "id": r["id"], "slug": r["slug"], "title": r["title"].get("en"), "title_sa": r["title"].get("sa"),
            "short": r.get("short"), "thesis": r["thesis"], "tradition": r["tradition"], "corpora": r["corpora"],
            "hash": r["hash"], "has_passages": r["has_passages"], "ego_buckets": r["ego_buckets"],
            "accent": r.get("accent"), "order": r.get("order"), "counts": r["counts"], "offset": offset,
            "n": len(ap["ents"]),
            "sources": [{k: s.get(k) for k in ("id", "title", "url", "licence", "redistribute", "role", "corpora", "author")}
                        for s in ap["sources"]],
        })
        offset += len(ap["ents"])
    n_ent = offset

    # ---- hubs ----
    hub_of: dict[str, int] = {}
    hubs = []
    for hi, h in enumerate(sorted(hubs_out, key=lambda h: h["id"])):
        members = []
        for mm in sorted(h["members"], key=lambda mm: (mm["pack"], mm["id"])):
            g = gidx.get(mm["id"], -1)
            if g >= 0:
                hub_of.setdefault(mm["id"], hi)
            members.append([g if g >= 0 else mm["id"], mm.get("locus"), mm.get("status", "auto")])
        st = [mm.get("status", "auto") for mm in h["members"]]
        status = ("review" if h["id"] in HUB_HOMONYMS or (st and all(s == "review" for s in st))
                  else "verified" if st and all(s == "approved" for s in st) else "auto")
        rec = {"id": h["id"], "label": h["label"], "kind": h["kind"], "origin": h["origin"], "status": status,
               "m": members, "packs": len({mm["pack"] for mm in h["members"]})}
        # the hub's Devanāgarī: a form its member nodes carry (from the packs, never typed here) that spells the hub's
        # own name back (Māyā = माया; not Śakti = शक्तितत्त्व or Śiva = रुद्र); the most common such form, else none
        key = match_key(h["label"])
        devs = Counter(d for mm in h["members"] for ap in api_packs.values()
                       if (d := ap["dev"].get(mm["id"])) and match_key(dev_to_iast(d)) == key)
        if devs:
            rec["dev"] = min(devs.items(), key=lambda kv: (-kv[1], kv[0]))[0]
        elif _IAST_NAME.match(h["label"]):
            # no member spells the name (Śakti's members carry शक्तितत्त्व …): transliterate the hub's own IAST label
            # deterministically (translit.iast_to_dev), marked as such
            rec["dev"] = iast_to_dev(h["label"])
            rec["dev_src"] = "translit"
        if HUB_VERIFIED.get(h["id"]) or h.get("desc"):
            rec["note"] = HUB_VERIFIED.get(h["id"]) or h.get("desc")
        if h["id"] in HUB_HOMONYMS:
            rec["homonym"] = HUB_HOMONYMS[h["id"]]
        if h.get("split"):
            rec["split"] = h["split"]
        hubs.append(rec)
    hub_ix = {h["id"]: i for i, h in enumerate(hubs)}

    # ---- entities ----
    for r in rows:
        ap = api_packs[r["slug"]]
        for k, e in enumerate(ap["ents"]):
            ents.append([e[0], e[1], kix[e[2]], ap["ranks"][k], e[6], hub_of.get(e[0], -1), e[4],
                         ap["aka"].get(e[0], "")])

    # ---- verses of the path graph: endpoints of single-verse parallels / quotations ----
    vpairs = [t for t in textual if _path_pair({**t, "kind": "textual"})]
    others = [t for t in textual if not _path_pair({**t, "kind": "textual"})]
    verses = sorted({x for t in vpairs for x in (t["s"], t["t"])}
                    | {x for t in others for x in (t["s"], t["t"]) if is_locus(x)})
    n_hub = len(hubs)
    vix = {v: n_ent + n_hub + i for i, v in enumerate(verses)}

    # ---- adjacency ----
    adj: list[list] = []
    for r in rows:
        ap = api_packs[r["slug"]]
        off = next(p["offset"] for p in packs if p["slug"] == r["slug"])
        for a, b, p, cost, loc, fl in ap["adj"]:
            pred_set.add(p)
            adj.append([off + a, off + b, p, cost, loc, fl])
        for loc, lst in sorted(ap["verse_ents"].items()):
            if loc in vix:
                for eid, (p, verse_first, lay) in lst:
                    pred_set.add(p)
                    a, b = (vix[loc], gidx[eid]) if verse_first else (gidx[eid], vix[loc])  # the edge's own direction
                    adj.append([a, b, p, MENTION_COST, loc, lay])
    for h in hubs_out:
        hi = n_ent + hub_ix[h["id"]]
        for mm in h["members"]:
            g = gidx.get(mm["id"])
            if g is None:
                continue
            st = mm.get("status", "auto")
            p = mm.get("p") or ("SAME_AS" if h["kind"] in ("person", "place") else "INSTANCE_OF")
            pred_set.add(p)
            cost = HUB_COST_REVIEW if st == "review" or h["id"] in HUB_HOMONYMS else HUB_COST.get((p, st), 15)
            adj.append([g, hi, p, cost, mm.get("locus") or "", F_CROSS | (F_REVIEW if cost == HUB_COST_REVIEW else 0)])
    for t in vpairs:
        pred_set.add(t["p"])
        adj.append([vix[t["s"]], vix[t["t"]], t["p"], PARALLEL_COST[t["p"]], t["s"],
                    F_CROSS | (F_DOCTRINAL if t["p"] == "RESONATES_WITH" else 0)
                    | (F_REVIEW if t.get("status") == "review" else 0)])
    for t in others:
        ends = [gidx[x] if x in gidx else n_ent + hub_ix[x] if x in hub_ix else vix.get(x) for x in (t["s"], t["t"])]
        loc = next((x for x in (t["s"], t["t"]) if is_locus(x)), None) or t.get("prov_locus")
        if None in ends or not loc or ends[0] == ends[1]:
            continue  # a hop must stand on a verse
        pred_set.add(t["p"])
        adj.append([ends[0], ends[1], t["p"], TEXTUAL_COST.get(t["p"], 24), loc,
                    F_CROSS | (F_DOCTRINAL if t["p"] in TEXTUAL_DOCTRINAL else 0)
                    | (F_REVIEW if t.get("status") == "review" else 0)])
    pred_set.update(t["p"] for t in textual)
    preds = sorted(pred_set)
    pix = {p: i for i, p in enumerate(preds)}
    adj = sorted([[a, b, pix[p], c, loc, fl] for a, b, p, c, loc, fl in adj], key=lambda x: (x[0], x[1], x[2]))

    # ---- textual bridges, chains, episodes ----
    hub_ids = {h["id"] for h in hubs}

    def trow(t: dict) -> list:
        pr = t.get("props") or {}
        tags = [h for h in pr.get("hubs", []) if h in hub_ids] or None
        # a resonance carries both verses' words (locus: quote | …); other bridges their one quotation
        quote = " | ".join(f"{k}: {v}" for k, v in sorted(t["quotes"].items())) if t.get("quotes") else t.get("quote")
        return [t["s"], t["t"], pix[t["p"]], t.get("s_to"), t.get("t_to"), t.get("status"),
                pr.get("relation") or pr.get("kind"), t.get("why"), quote, t.get("cite"), tags]

    tex = sorted([trow(t) for t in textual], key=lambda x: (x[0], x[1], x[2]))
    chains = []
    episodes = []
    for pi, r in enumerate(rows):
        ap = api_packs[r["slug"]]
        for c in ap["chains"]:
            sx = {s["id"]: i for i, s in enumerate(c["steps"])}
            steps = [[s["label"], s["kind"], s.get("locus"), s["id"]] for s in c["steps"]]
            rec = {"id": f"{r['id']}:{c['id']}", "pack": pi, "length": c["length"],
                   "explicit_ratio": c.get("explicit_ratio"), "books": c.get("books", []), "steps": steps,
                   "links": [[lk["p"], sx.get(lk["from"], -1), sx.get(lk["to"], -1), lk.get("causal"),
                              lk.get("locus"), lk.get("status")] for lk in c["links"]]}
            if c.get("title") and c["title"] != " → ".join(s[0] for s in steps):
                rec["title"] = c["title"]
            chains.append(rec)
        for s in ap["sections"]:
            if s.get("name") and s.get("from"):
                episodes.append([pi, s["name"], s.get("kind"), s["from"], s.get("to")])

    counts = Counter()
    for p in packs:
        for k, v in p["counts"].items():
            counts[k] += v or 0
    totals = {"texts": len(packs), "verses": counts["spine_verses"], "cited_verses": counts["cited_verses"],
              "entities": counts["entities"], "connections": counts["edges"], "karma_chains": counts["karma_chains"],
              "hubs": len(hubs), "multi_text_hubs": sum(1 for h in hubs if h["packs"] >= 2),
              "textual_links": len(textual), "hub_links": bsum.get("hub_links", 0),
              "parallels": sum(1 for t in textual if t["p"] == "PARALLEL"),
              "resonances": sum(1 for t in textual if t["p"] == "RESONATES_WITH")}
    return {
        "contract": "visvarupa.api-index/1", "site": SITE_URL, "mcp": SITE_URL + MCP_PATH,
        "licence": {"data": "CC BY 4.0", "code": "MIT"}, "repo": repo, "totals": totals, "packs": packs, "kinds": kinds,
        "preds": preds,
        "ent_cols": ["id", "label", "kind", "rank", "first", "hub", "cited", "aka"], "ents": ents,
        "hubs": hubs, "verses": verses,
        "adj_cols": ["a", "b", "pred", "cost", "locus", "flags"], "adj": adj,
        "node_ranges": {"entities": [0, n_ent], "hubs": [n_ent, n_ent + n_hub],
                        "verses": [n_ent + n_hub, n_ent + n_hub + len(verses)]},
        "textual_cols": ["s", "t", "pred", "s_to", "t_to", "status", "kind", "why", "quote", "cite", "hubs"],
        "textual": tex, "chains": chains,
        "episode_cols": ["pack", "name", "kind", "from", "to"], "episodes": episodes,
    }


# ---------------------------------------------------------------- llms.txt (https://llmstxt.org)
TOOLS = [
    ("search_canon", "{ query, text?, kind?, limit? }",
     ("diacritic-insensitive search across all Sacred Texts: entities, cross-text hubs, episodes, karma chains "
      "(`krishna` finds Kṛṣṇa, `sakti` finds Śakti)")),
    ("get_verse", "{ locus }", ("one verse by address (`bg:2.19`): Sanskrit where redistributable, Indian "
                                "public-domain English where available, speaker/frame, linked entities, cross-text "
                                "parallels, deep link")),
    ("get_entity_network", "{ entity_id, limit? }",
     "an entity's profile, first cited verse, top verse-cited connections, homonym notes, cross-text hub"),
    ("compare_concept", "{ concept }", ("a shared hub (Māyā, Śakti, Dharma, Ātman, Puruṣa, Yoga, Janaka, Śiva…) "
                                        "across every Sacred Text that attests it, with verse citations and notes")),
    ("trace_karma_chain", "{ query_or_id }", "a curse, boon, vow or dharma-conflict chain, hop by hop, every hop cited"),
    ("find_sutra_path", "{ from, to }", ("the shortest hub-penalised, verse-cited path between any two figures, "
                                         "places or concepts across the canon")),
]


def render_llms_txt(api: dict) -> str:
    t = api["totals"]
    site = api["site"]
    host = site.split("://")[-1]
    f = "{:,}".format
    lines = [
        "# Viśvarūpa",
        "",
        (f"> An open-source, federated knowledge graph of {t['texts']} classical Indian Sacred Texts: "
         f"{f(t['verses'])} verses, {f(t['entities'])} entities and {f(t['connections'])} connections, every one "
         f"citing the Sanskrit verse it stands on. {f(t['multi_text_hubs'])} hubs join figures and concepts across "
         f"texts; {f(t.get('parallels', 0))} verbatim verse parallels and {f(t.get('resonances', 0))} curated "
         f"doctrinal resonances join their verses; {f(t['karma_chains'])} karma chains trace curses, boons and vows "
         "hop by hop."),
        "",
        ("Viśvarūpa is a reference, not a commentary: every edge carries a verse locus (`corpus:path`, e.g. "
         "`bg:2.47`, `mbh:6.24.47`, `vr:2.64.53`, `up:katha.1.2.19`, `rv:1.164.20`), Sanskrit is never retyped, and "
         "translations come only from Indian public-domain translators (K. M. Ganguli, M. N. Dutt, Swami Vivekananda, "
         "Swami Swarupananda). Where no such translation aligns verse by verse, a clearly labelled study rendering "
         "(“Study rendering · Viśvarūpa”, CC BY 4.0, under review) is written from the committed Sanskrit; it never "
         "replaces a translator. Ambiguous names are never silently merged: homonyms (the Vedic Sītā and the Rāmāyaṇa's Sītā) stay separate "
         "and are flagged."),
        "",
        "## Remote MCP server (no key, no install)",
        "",
        (f"- [MCP endpoint]({api['mcp']}): stateless Streamable HTTP (JSON-RPC 2.0; MCP 2024-11-05 to 2025-11-25), "
         f"read-only, no key. Claude Code: `claude mcp add --transport http visvarupa {api['mcp']}`"),
    ]
    lines += [f"- `{name}({sig})`: {desc}" for name, sig, desc in TOOLS]
    lines += [
        "",
        f"Every tool answer carries structured JSON, Markdown, exact verse loci and canonical `{site}` links; cite them.",
        "",
        "## Sacred Texts",
        "",
    ]
    for p in sorted(api["packs"], key=lambda p: (p.get("order") or 99, p["slug"])):
        c = p["counts"]
        lines.append(f"- [{p['title']}]({site}/explore/{p['slug']}): {f(c.get('spine_verses') or 0)} verses, "
                     f"{f(c.get('entities') or 0)} entities, {f(c.get('edges') or 0)} connections"
                     + (f", {f(c['karma_chains'])} karma chains" if c.get("karma_chains") else "")
                     + f". Corpora: {', '.join('`' + x['id'] + '`' for x in p['corpora'])}.")
    lines += [
        "",
        "## Data",
        "",
        (f"- [api-index.json]({site}/data/api-index.json): the compact cross-canon index this server reads "
         "(entities, hubs, weighted verse-cited adjacency, textual bridges, karma chains)"),
        f"- [index.json]({site}/data/index.json): per-text manifests and shard hashes for the lazily loaded pack data",
        f"- [Source code and data]({api.get('repo') or site}): MIT code; graph data CC BY 4.0",
        "",
        "## Licence and citation",
        "",
        (f"- Graph data: CC BY 4.0. Cite as “Viśvarūpa ({host})” with the verse locus and the page link. Each source "
         "text keeps its own licence; where a source cannot be redistributed (the BORI Critical Edition of the "
         "Mahābhārata), only verse addresses and short quotations are given. The Vedic Saṃhitās' and Kashmir Śaivism's Sanskrit comes from Sanskrit Wikisource (CC BY-SA 4.0), aligned verse by verse to the spine. `get_verse` returns each verse's "
         "Devanāgarī, IAST and English with the translator (or study-rendering label) and licence; quote them with "
         "that attribution."),
        "",
        "## Optional",
        "",
        f"- [Sūtra Path]({site}/paths): the verse-cited thread between any two figures, places or concepts",
        f"- [Concept Evolution]({site}/concepts/maya): one concept across every Sacred Text that attests it",
        f"- [3D Cosmos]({site}/cosmos): every entity of every text in one sky",
        f"- [Open Renaissance]({site}/renaissance): coverage, contribution and the MCP connector",
        f"- [About]({site}/about): the maker's colophon",
        "",
    ]
    return "\n".join(lines)


def write_api_index(out: Path, api: dict) -> tuple[int, int]:
    """Writes api-index.json into the data dir and llms.txt beside it (web/public/). Returns (bytes, gzip bytes)."""
    b = dumps(api)
    (out / "api-index.json").write_bytes(b)
    (out.parent / "llms.txt").write_text(render_llms_txt(api), encoding="utf-8", newline="\n")
    return len(b), gz_size(b)

