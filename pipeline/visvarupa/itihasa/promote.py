"""`visvarupa promote <epic>`: gated workqueue outputs → packs/<epic>/{nodes,edges}/extracted-* + karma_chains.json.

* Handles resolve via the frozen snapshot written by `queue complete` (out/<batch>.handles.json).
* new: entities dedupe through the alias registry (same kind + unambiguous name key) or merge by slug across
  batches (mechanics/events/concepts get stable slugs per EXTRACTION_SPEC).
* Edges: one record per (s, p, t) (symmetric predicates normalised), provenance merged, conf < 0.75 or
  implied causation → status "review", props.layer = "causal" (LLM layer) vs "structural" (seed-topology).
* Missing shortcut edges (CURSED_BY, BOON_GRANTED, VOW_TAKEN, DHARMA_CONFLICT) are derived from the reified
  mechanic edges, never invented.
* Karma chains: maximal paths over the causal graph, each step with verse provenance.
"""

from __future__ import annotations

import json
import re
from collections import Counter, defaultdict
from pathlib import Path

from ..gates import core_ontology
from ..ids import is_locus, parse_locus
from ..translit import iast_to_dev, match_key, slugify
from ..util import nfc, read_json, read_jsonl, repo_root, write_json, write_jsonl
from .workqueue import EPIC, batch_handles, qdir

SLUG = {"mbh": "mahabharata", "vr": "ramayana"}
MECHANIC = {"curse", "boon", "vow", "conflict", "prophecy"}
ACTOR_P = {"UTTERED_BY", "CURSE_ON", "GRANTED_BY", "GRANTED_TO", "VOW_OF", "CONSTRAINS", "ADJUDICATED_BY", "PROPHESIED_BY",
           "PROPHECY_ABOUT"}
# causal graph orientation: (predicate → (from, to)) with 's'/'t' meaning the edge's source/target
CAUSAL_DIR = {"CAUSES": ("s", "t"), "ENABLES": ("s", "t"), "MOTIVATES": ("s", "t"), "PREVENTS": ("s", "t"),
              "TRIGGERED_BY": ("t", "s"), "EARNED_BY": ("t", "s"), "INVOKED_IN": ("s", "t"),
              "FULFILLED_IN": ("s", "t"), "RELEASED_BY": ("s", "t"), "KEPT_IN": ("s", "t"), "BROKEN_IN": ("s", "t"),
              "RESOLVED_BY": ("s", "t")}
MAX_CHAINS, MAX_DEPTH = 200, 12
MERGE_BY_LABEL = {"concept", "event", "curse", "boon", "vow", "conflict"}
CONCEPT_SLUG = {"karma": "karman", "atma": "atman", "atmanconcept": "atman", "brahma-concept": "brahman",
                "moksa": "moksha", "yajña": "yajna", "dharma-concept": "dharma"}
# curated: the same event coined under two slugs by different batches (reviewed by a human; never fuzzy-matched)
SLUG_SYNONYM = {
    ("event", "transformation-of-shikhandin"): "shikhandin-becomes-a-man",
    # Anuśāsana 13.154 recalls these under new slugs; they are the Udyoga duel (5.178ff) and the Ādi vow (1.94)
    ("event", "bhishma-parashurama-duel"): "duel-of-bhishma-and-parashurama",
    ("vow", "bhishma-celibacy"): "bhishma-vow-of-celibacy",
    # Mahāprasthānika 17.2 and 17.3 coined the same dog twice
    ("person", "yudhishthira-dog"): "dog-of-yudhishthira",
    # Svargārohaṇa 18.3 names Dharma's three tests; the first two are the Dvaitavana test and the dog (17.3)
    ("event", "dharma-first-test-of-yudhishthira"): "dharma-tests-yudhishthira-at-dvaitavana",
    ("event", "dharma-second-test-of-yudhishthira"): "yudhishthira-refuses-to-abandon-the-dog",
    ("conflict", "yudhishthira-heaven-vs-brothers"): "yudhishthira-heaven-without-his-brothers",
}


_PAREN = re.compile(r"^(?P<name>[^()]{2,}?)\s*\((?P<gloss>[^()]{3,})\)\s*$")
NAMED_KINDS = ("person", "place", "group", "lineage", "object")


def tidy_labels(nodes: dict, seed_nodes: dict, reg: dict | None = None) -> None:
    """Extractors sometimes coin descriptive labels ("Munisuta (the young ascetic slain by Daśaratha)"). Keep the
    name as the label and move the gloss to props.summary – unless the short name would collide with another
    entity's label in this pack (IAST labels stay unique; the qualifier then stays). Lower-case descriptive
    labels for unnamed figures ("the blind ascetic") are capitalised, never invented into names."""
    taken = {match_key(n.get("label", "")) for n in list(seed_nodes.values()) + list(nodes.values())}
    for e in (reg or {}).values():  # registry names too: "Bhīmasena (son of the elder Parikṣit)" ≠ Bhīma's alias
        taken.add(match_key(e.get("label", "")))
        taken.update(match_key(a["a"]) for a in e.get("aliases", []))
    for n in sorted(nodes.values(), key=lambda x: x["id"]):
        if n["kind"] not in NAMED_KINDS:
            continue
        lab = n.get("label") or ""
        m = _PAREN.match(lab)
        if m:
            short = m["name"].strip()
            if match_key(short) not in taken:
                taken.discard(match_key(lab))
                taken.add(match_key(short))
                n["label"] = short
                n.setdefault("props", {})["summary"] = m["gloss"].strip()
                n["props"]["label_raw"] = lab
                if n["kind"] in ("person", "place", "group", "lineage", "object"):
                    n["sa"] = iast_to_dev(short)
        lab = n["label"]
        if lab[:1].islower():
            n["label"] = lab[:1].upper() + lab[1:]
            n.setdefault("props", {})["descriptive"] = True


def promote_epic(epic: str) -> dict:
    cfg = EPIC[epic]
    corpus, pack = cfg["corpus"], cfg["pack"]
    return promote_into(epic, repo_root() / "packs" / SLUG[corpus], pack, corpus, qdir(epic))


def promote_into(epic: str, root: Path, pack: str, corpus: str, qd: Path, text: bool = False) -> dict:
    """Gated outputs of workqueue/<epic>/ → root/{nodes,edges}/extracted-*. `text`: a Sacred Text pack built by
    new-text (no seed-topology): every non-extracted node file is a seed, concepts dedupe against the pack's own
    nodes too, and the agents' explicit speaker resolutions and rejected hub tags are applied."""
    onto = core_ontology()
    preds, kinds = onto["predicates"], onto["kinds"]
    op = root / "ontology.json"
    if op.exists():  # a pack's own predicates/kinds extend core
        po = read_json(op)
        preds, kinds = {**preds, **po.get("predicates", {})}, {**kinds, **po.get("kinds", {})}
    reg = {e["id"]: e for e in read_json(root / "alias_registry.json")["entities"]}
    # dedupe key: the epics fold spellings (Bhīṣma/Bhishma). A Sacred Text pack compares exact IAST labels, because
    # vowel length is identity there: Bhīmā (the Devī's form) is not Bhīma, Śivā is not Śiva, Kṛṣṇā is not Kṛṣṇa
    dk = (lambda s: nfc(s).strip().lower()) if text else match_key
    key_index: dict[tuple[str, str], set[str]] = defaultdict(set)
    for e in reg.values():
        # names only: an inflected surface form (new-text's 'śivā') or a speaker word ('devī') is not a name and
        # must never pull a different figure into this entity
        for name in [e["label"]] + [a["a"] for a in e.get("aliases", [])
                                    if not a.get("ambiguous") and a.get("t") not in ("inflected", "speaker")]:
            key_index[(e["kind"], dk(name))].add(e["id"])
    seed_nodes = {}
    for f in (root / "nodes").glob("*.jsonl" if text else "seed-*.jsonl"):
        if f.name.startswith("extracted-"):
            continue
        for n in read_jsonl(f):
            seed_nodes[n["id"]] = n
            if text:  # the pack's tagged hub figures/ideas are dedupe targets under their exact labels
                key_index[(n["kind"], dk(n.get("label", "")))].add(n["id"])
    dedupe_kinds = ("person", "place", "group", "lineage", "object") + (("concept",) if text else ())
    speaker_maps: list[tuple[str, str, str, dict]] = []  # (batch, speaker_raw, entity id, prov)
    rejects: list[dict] = []

    st = read_json(qd / "state.json")
    label_canon: dict[tuple, str] = {}
    nodes: dict[str, dict] = {}
    edges: dict[tuple, dict] = {}
    stats: Counter = Counter()
    rejected: list[dict] = []

    def ensure_node(eid: str, label: str | None, kind: str, cls: str | None, prov: dict) -> None:
        if eid in seed_nodes:
            return
        n = nodes.get(eid)
        if n is None:
            r = reg.get(eid, {})
            n = {"id": eid, "kind": kind, "label": label or r.get("label") or eid.split("/")[-1], "basis": "text",
                 "prov": [], "props": {"layer": "causal" if kind in MECHANIC | {"event"} else "extracted"}}
            c = cls or r.get("class")
            allowed = kinds.get(kind, {}).get("classes")
            if c and (not allowed or c in allowed):
                n["class"] = c
            elif c:  # extractor-invented class: keep it visible, outside the closed vocabulary
                n["props"]["class_raw"] = c
            if kind in ("person", "place", "group", "lineage", "object"):
                n["sa"] = iast_to_dev(n["label"])
            nodes[eid] = n
            stats["nodes_new"] += 1
        if prov and prov not in n["prov"] and len(n["prov"]) < 5:
            n["prov"].append(prov)

    for bid, x in sorted(st["batches"].items()):
        if x["status"] != "done":
            continue
        outp = repo_root() / x["out"]
        try:
            data = json.loads(outp.read_text(encoding="utf-8"))
        except Exception:
            stats["unreadable"] += 1
            continue
        hp = outp.with_suffix(".handles.json")
        handles = read_json(hp) if hp.exists() else batch_handles((repo_root() / x["file"]).read_text(encoding="utf-8"))
        by = f"agent:{data.get('extractor', 'unknown')}/{data.get('prompt_version', '?')}"
        stats["batches"] += 1
        new_map: dict[str, str] = {}
        for e in data.get("new_entities", []):
            h = e["handle"]
            kind, slug = h[4:].split("/", 1)
            target = None
            if kind in dedupe_kinds:
                # a text pack's hymn epithets are aliases of the praised one, not other figures (the Devī's 'Śivā'
                # is not Śiva): there a new entity dedupes by its own label only
                for name in [e.get("label", "")] + ([] if text else list(e.get("aliases", []))):
                    hits = key_index.get((kind, dk(name)), set())
                    if len(hits) == 1:
                        target = next(iter(hits))
                        stats["new_deduped_to_registry"] += 1
                        break
            raw = CONCEPT_SLUG.get(slug, slug) if kind == "concept" else SLUG_SYNONYM.get((kind, slug), slug)
            # agent slugs are already ASCII-English ("shurpanakha-complains") – IAST folding (c→ch) would mangle them
            eid = target or f"{pack}:{kind}/{raw if re.fullmatch(r'[a-z0-9-]+', raw) else slugify(raw)}"
            if not target and kind in MERGE_BY_LABEL:  # same idea/event named twice across batches → one node
                lk = (kind, match_key(CONCEPT_SLUG.get(match_key(e.get("label", "")), e.get("label", ""))))
                eid = label_canon.setdefault(lk, eid)
            new_map[h] = eid
            prov = {"locus": e["locus"], "quote": e.get("quote"), "by": by, "run": bid}
            ensure_node(eid, e.get("label"), kind, e.get("class"), {k: v for k, v in prov.items() if v})

        def resolve(ref: str) -> str | None:
            if ref in handles:
                return handles[ref]
            if ref in new_map:
                return new_map[ref]
            if is_locus(ref):
                return ref
            return None

        for c in data.get("claims", []):
            s, t, p = resolve(c["s"]), resolve(c["t"]), c["p"]
            pm = preds.get(p)
            if not s or not t or pm is None or s == t:
                rejected.append({"batch": bid, "claim": c, "reason": "unresolved/unknown/self"})
                continue
            prov = {k: v for k, v in {"locus": c["locus"], "to": c.get("to"), "quote": c.get("quote"),
                                      "by": by, "run": bid}.items() if v}
            for end in (s, t):
                if not is_locus(end):
                    kind = end.split(":", 1)[1].split("/", 1)[0]
                    ensure_node(end, None, kind, None, {"locus": c["locus"], "by": by, "run": bid})
            ks = "verse" if is_locus(s) else s.split(":", 1)[1].split("/", 1)[0]
            kt = "verse" if is_locus(t) else t.split(":", 1)[1].split("/", 1)[0]
            dom, rng = pm.get("domain", ["*"]), pm.get("range", ["*"])
            if ("*" not in dom and ks not in dom) or ("*" not in rng and kt not in rng):
                rejected.append({"batch": bid, "claim": c, "reason": f"domain/range {ks}->{kt}"})
                continue
            if pm.get("symmetric") and s > t:
                s, t = t, s
            key = (s, p, t)
            props = dict(c.get("props") or {})
            props["layer"] = "causal"
            e = edges.get(key)
            if e is None:
                e = {"s": s, "p": p, "t": t, "basis": "text", "prov": [], "props": {}, "conf": 0.0}
                edges[key] = e
            if prov not in e["prov"]:
                e["prov"].append(prov)
            e["conf"] = max(e["conf"], float(c.get("conf", 0)))
            if c.get("why") and not e.get("why"):
                e["why"] = c["why"][:240]
            for k, v in props.items():
                if k == "causal" and e["props"].get("causal") == "explicit":
                    continue
                e["props"][k] = v
            stats["claims_promoted"] += 1
        if text:
            for sp in data.get("speakers", []):  # an agent's explicit resolution of 'ṛṣir uvāca' in this batch
                who = resolve(sp.get("who", ""))
                if who and not is_locus(who) and float(sp.get("conf", 1)) >= 0.75:
                    kind = who.split(":", 1)[1].split("/", 1)[0]
                    ensure_node(who, None, kind, None, {"locus": x["from"], "by": by, "run": bid})
                    speaker_maps.append((bid, sp["raw"], who, {"by": by, "run": bid, "from": x["from"], "to": x["to"]}))
            for rj in data.get("rejects", []):
                tid = handles.get(rj.get("handle", ""))
                if tid and rj.get("locus"):
                    rejects.append({"locus": rj["locus"], "node": tid, "why": (rj.get("why") or "")[:240], "run": bid})

    # ---- derive missing shortcut edges from reified mechanics -------------------------------------
    by_s: dict[str, list] = defaultdict(list)
    for (s, p, t), e in edges.items():
        by_s[s].append(e)
    derived = 0

    def add_shortcut(s: str, p: str, t: str, parts: list[dict]) -> None:
        nonlocal derived
        if s == t or (s, p, t) in edges:
            return
        prov = [pr for e in parts for pr in e["prov"][:1]]
        edges[(s, p, t)] = {"s": s, "p": p, "t": t, "basis": "derived", "prov": prov[:4],
                            "conf": min(e["conf"] for e in parts),
                            "why": f"Shortcut derived from {' + '.join(e['p'] for e in parts)}.",
                            "props": {"layer": "causal", "derived_from": [e["p"] for e in parts]}}
        derived += 1

    for mid in {k for k in list(nodes) + list(seed_nodes) if k.split(":", 1)[1].split("/", 1)[0] in MECHANIC}:
        out = by_s.get(mid, [])
        kind = mid.split(":", 1)[1].split("/", 1)[0]
        get = lambda p: [e for e in out if e["p"] == p]  # noqa: E731
        if kind == "curse":
            for u in get("UTTERED_BY"):
                for v in get("CURSE_ON"):
                    if v["t"].split(":", 1)[1].split("/", 1)[0] in ("person", "group"):
                        add_shortcut(v["t"], "CURSED_BY", u["t"], [u, v])
        elif kind == "boon":
            for g in get("GRANTED_BY"):
                for r in get("GRANTED_TO"):
                    add_shortcut(g["t"], "BOON_GRANTED", r["t"], [g, r])
        elif kind == "vow":
            for v in get("VOW_OF"):
                add_shortcut(v["t"], "VOW_TAKEN", mid, [v])
    for (s, p, t), e in list(edges.items()):
        if p == "FACES":
            add_shortcut(s, "DHARMA_CONFLICT", t, [e])

    # ---- text packs: agent-resolved speakers → SPOKE edges over their turns -------------------------
    speaker_of: dict[str, str] = {}  # locus → entity id
    if text:
        segp = root / "segments.jsonl"
        segs = list(read_jsonl(segp)) if segp.exists() else []
        units = _spine_loci(root, corpus)
        for bid, raw, who, meta in speaker_maps:
            lo, hi = parse_locus(meta["from"]).sort_key, parse_locus(meta["to"]).sort_key
            for sg in segs:
                if sg.get("speaker_raw") != raw:
                    continue
                a, b = parse_locus(sg["from"]).sort_key, parse_locus(sg["to"]).sort_key
                if b < lo or a > hi:
                    continue
                for loc in units:
                    k = parse_locus(loc).sort_key
                    if max(a, lo) <= k <= min(b, hi):
                        speaker_of[loc] = who
        sp_path = root / "edges/speakers.jsonl"  # new-text's own SPOKE edges (speaker resolved from the hub lexicon)
        structural = {(e["s"], e["t"]) for e in read_jsonl(sp_path)} if sp_path.exists() else set()
        for loc, who in sorted(speaker_of.items()):
            if who.split(":", 1)[1].startswith("person/") and (who, "SPOKE", loc) not in edges \
                    and (who, loc) not in structural:
                edges[(who, "SPOKE", loc)] = {"s": who, "p": "SPOKE", "t": loc, "basis": "text",
                                              "prov": [{"locus": loc, "by": "promote:speaker-resolution"}],
                                              "conf": 0.9, "props": {"layer": "structural",
                                                                     "method": "speaker-line+agent-resolution"}}
    # ---- finalise statuses ------------------------------------------------------------------------
    for e in edges.values():
        causal = preds.get(e["p"], {}).get("causal")
        if causal and e["props"].get("causal") not in ("explicit", "implied"):
            e["props"]["causal"] = "implied"
        e["status"] = "review" if (e["conf"] < 0.75 or (causal and e["props"]["causal"] == "implied")) else "auto"
        e["prov"].sort(key=lambda pr: parse_locus(pr["locus"]).sort_key)
    used = {x for e in edges.values() for x in (e["s"], e["t"])} | set(speaker_of.values())
    dropped_nodes = [n for n in nodes if n not in used]
    for n in dropped_nodes:
        del nodes[n]
    for n in nodes.values():
        n["prov"].sort(key=lambda pr: parse_locus(pr["locus"]).sort_key)
    tidy_labels(nodes, seed_nodes, reg)

    # ---- write --------------------------------------------------------------------------------------
    for d in ("nodes", "edges"):
        for f in (root / d).glob("extracted-*.jsonl"):
            f.unlink()
    by_kind: dict[str, list] = defaultdict(list)
    for n in nodes.values():
        by_kind[n["kind"]].append(n)
    for k, ns in by_kind.items():
        write_jsonl(root / "nodes" / f"extracted-{k}.jsonl", ns, sort_key="id")
    by_book: dict[str, list] = defaultdict(list)
    for e in edges.values():
        by_book[parse_locus(e["prov"][0]["locus"]).path[0]].append(e)
    for b, es in by_book.items():
        es.sort(key=lambda e: (e["s"], e["p"], e["t"]))
        write_jsonl(root / "edges" / f"extracted-{int(b):02d}.jsonl", es)
    chains = karma_chains(edges, {**seed_nodes, **nodes})
    write_json(root / "karma_chains.json", chains)
    write_json(root / "coverage.json", coverage_snapshot(epic, st, root, edges, nodes))
    write_json(qd / "promote_rejected.json", {"count": len(rejected), "items": rejected[:500]})
    text_out = _apply_text_layers(root, corpus, speaker_of, speaker_maps, rejects, {**seed_nodes, **nodes}) \
        if text else {}
    pc = Counter(e["p"] for e in edges.values())
    return {**text_out, "epic": epic, "batches_promoted": stats["batches"], "claims_promoted": stats["claims_promoted"],
            "rejected_claims": len(rejected), "new_nodes": len(nodes), "nodes_by_kind": {k: len(v) for k, v in by_kind.items()},
            "deduped_to_registry": stats["new_deduped_to_registry"], "edges": len(edges),
            "edges_auto": sum(1 for e in edges.values() if e["status"] == "auto"),
            "edges_review": sum(1 for e in edges.values() if e["status"] == "review"),
            "shortcuts_derived": derived, "mechanics": {k: sum(1 for n in nodes if f":{k}/" in n) for k in MECHANIC},
            "shortcut_edges": {p: pc[p] for p in ("CURSED_BY", "BOON_GRANTED", "VOW_TAKEN", "DHARMA_CONFLICT")},
            "karma_chains": chains["count"], "orphan_new_nodes_dropped": len(dropped_nodes)}


def coverage_snapshot(epic: str, st: dict, root, edges: dict, nodes: dict) -> dict:
    """Committed per-book extraction progress (read by `compile` → web coverage view; no workqueue needed)."""
    from datetime import date

    books = read_json(root / "corpus" / f"{st['corpus']}.structure.json").get("books", {})
    per: dict[int, Counter] = defaultdict(Counter)
    for x in st["batches"].values():
        b = x.get("book") or int(x["from"].split(":")[1].split(".")[0])
        per[b]["batches"] += 1
        per[b][x["status"]] += 1
        if x["priority"] == "causal":
            per[b]["causal_batches"] += 1
            per[b]["causal_done"] += x["status"] == "done"
    for e in edges.values():
        b = int(parse_locus(e["prov"][0]["locus"]).path[0])
        per[b]["causal_edges"] += 1
        per[b]["review_edges"] += e["status"] == "review"
    rows = []
    for b in sorted(per):
        c = per[b]
        rows.append({"n": b, "name": books.get(str(b), str(b)), "batches": c["batches"], "done": c["done"],
                     "pct": round(100 * c["done"] / max(c["batches"], 1), 1), "needs_fix": c["needs-fix"],
                     "claimed": c["claimed"], "causal_batches": c["causal_batches"], "causal_done": c["causal_done"],
                     "causal_edges": c["causal_edges"], "review_edges": c["review_edges"]})
    tot = sum(r["batches"] for r in rows)
    done = sum(r["done"] for r in rows)
    mech = Counter(i.split(":", 1)[1].split("/", 1)[0] for i in nodes)
    return {"epic": epic, "updated": date.today().isoformat(), "prompt_version": st.get("prompt_version"),
            "totals": {"batches": tot, "done": done, "pct": round(100 * done / max(tot, 1), 2),
                       "causal_edges": len(edges), "review_edges": sum(1 for e in edges.values()
                                                                       if e["status"] == "review"),
                       "mechanics": {k: mech[k] for k in sorted(MECHANIC)}},
            "books": rows}


def karma_chains(edges: dict, nodes: dict) -> dict:
    succ: dict[str, list] = defaultdict(list)
    indeg: Counter = Counter()
    for (s, p, t), e in edges.items():
        if p not in CAUSAL_DIR:
            continue
        a, b = (s, t) if CAUSAL_DIR[p] == ("s", "t") else (t, s)
        succ[a].append((b, e))
        indeg[b] += 1
    cast: dict[str, list] = defaultdict(list)
    for (s, p, t), e in edges.items():
        if p in ACTOR_P or p == "FACES":
            mech, person = (s, t) if p != "FACES" else (t, s)
            lab = nodes.get(person, {}).get("label", person)
            cast[mech].append({"role": p, "id": person, "label": lab})
    starts = [n for n in succ if indeg[n] == 0] or list(succ)
    paths: list[list] = []

    def dfs(n: str, path: list, seen: set) -> None:
        if len(paths) > 5000:
            return
        nxt = [(b, e) for b, e in succ.get(n, []) if b not in seen]
        if not nxt or len(path) >= MAX_DEPTH:
            if len(path) >= 2:
                paths.append(list(path))
            return
        for b, e in nxt:
            path.append((b, e))
            seen.add(b)
            dfs(b, path, seen)
            seen.discard(b)
            path.pop()

    for s in starts:
        dfs(s, [(s, None)], {s})

    def kind(i: str) -> str:
        return "verse" if is_locus(i) else i.split(":", 1)[1].split("/", 1)[0]

    out = []
    for path in paths:
        if not any(kind(n) in MECHANIC for n, _ in path):
            continue
        links = [e for _, e in path[1:]]
        expl = sum(1 for e in links if e["props"].get("causal") == "explicit") / len(links)
        steps = []
        for n, _ in path:
            nd = nodes.get(n, {})
            loc = (nd.get("prov") or [{}])[0].get("locus")
            steps.append({"id": n, "label": nd.get("label", n), "kind": kind(n), "locus": loc,
                          "cast": cast.get(n, [])[:6]})
        out.append({
            "title": " → ".join(s["label"] for s in steps),
            "length": len(links), "explicit_ratio": round(expl, 2),
            "steps": steps,
            "links": [{"p": e["p"], "from": e["s"], "to": e["t"], "causal": e["props"].get("causal"),
                       "locus": e["prov"][0]["locus"], "quote": e["prov"][0].get("quote"), "status": e["status"]}
                      for e in links],
            "books": sorted({parse_locus(e["prov"][0]["locus"]).path[0] for e in links}, key=int),
        })
    # drop chains that are strict sub-paths of a longer kept chain
    out.sort(key=lambda c: (-c["length"], -c["explicit_ratio"], c["title"]))
    kept, seen_sig = [], []
    for c in out:
        sig = [s["id"] for s in c["steps"]]
        if any(_is_sub(sig, k) for k in seen_sig):
            continue
        seen_sig.append(sig)
        kept.append(c)
        if len(kept) >= MAX_CHAINS:
            break
    for i, c in enumerate(kept):
        c["id"] = f"chain-{i + 1:03d}"
    return {"count": len(kept), "chains": kept}


def _is_sub(a: list, b: list) -> bool:
    n = len(a)
    return any(b[i:i + n] == a for i in range(len(b) - n + 1))


def _spine_loci(root: Path, corpus: str) -> list[str]:
    sp = read_json(root / "corpus" / f"{corpus}.structure.json")
    out = []
    for u in sp["units"]:
        vs = u.get("verses") or [str(i) for i in range(1, (u.get("n") or 0) + 1)]
        out += [f"{corpus}:{u['path']}.{v}" for v in vs]
    return out


def _apply_text_layers(root: Path, corpus: str, speaker_of: dict[str, str], speaker_maps: list, rejects: list,
                       nodes: dict) -> dict:
    """Text packs: write the agents' speaker resolutions into the passages, segments and alias registry (so a later
    `new-text --refresh` resolves them again), and drop hub tags the agents rejected (kept in rejected_tags.json,
    which new-text honours)."""
    from ..newtext import apply_rejects, speaker_name

    out: Counter = Counter()
    pdir = root / "corpus" / corpus
    if speaker_of and pdir.exists():
        for f in sorted(pdir.glob("*.jsonl")):
            recs = list(read_jsonl(f))
            for r in recs:
                if r["locus"] in speaker_of and r.get("speaker") != speaker_of[r["locus"]]:
                    r["speaker"] = speaker_of[r["locus"]]
                    out["passage_speakers"] += 1
            write_jsonl(f, recs)
    segp = root / "segments.jsonl"
    if speaker_of and segp.exists():
        segs = list(read_jsonl(segp))
        for sg in segs:
            if speaker_of.get(sg["from"]):
                sg["speaker"] = speaker_of[sg["from"]]
                out["segments_resolved"] += 1
        write_jsonl(segp, segs, sort_key="id")
    regp = root / "alias_registry.json"
    reg = read_json(regp)
    by_id = {e["id"]: e for e in reg["entities"]}
    for e in by_id.values():  # speaker aliases are re-derived from the batch outputs on every promote
        e["aliases"] = [a for a in e.get("aliases", []) if not (a.get("t") == "speaker" and "resolved by" in
                                                                (a.get("note") or ""))]
    for _bid, raw, who, meta in speaker_maps:
        e = by_id.setdefault(who, {"id": who, "label": nodes.get(who, {}).get("label", who.split("/")[-1]),
                                   "kind": who.split(":", 1)[1].split("/", 1)[0], "aliases": []})
        name = speaker_name(raw)
        scope = f"{meta['from']}..{meta['to']}"  # the batch's verse range: the same line can be another speaker elsewhere
        if not any(a["a"] == name and a.get("t") == "speaker" and a.get("scope") == scope for a in e["aliases"]):
            e["aliases"].append({"a": name, "t": "speaker", "lang": "sa", "scope": scope,
                                 "note": f"speaker line ‘{raw}’, resolved by {meta['by']} in {meta['run']}"})
            out["speaker_aliases"] += 1
    # rejected hub tags: a pre-tagged form that, in that verse, is not the figure/idea (bhīma 'terrible')
    rp = root / "rejected_tags.json"
    old = read_json(rp)["items"] if rp.exists() else []
    seen = {(r["locus"], r["node"]) for r in old}
    items = old + [r for r in rejects if (r["locus"], r["node"]) not in seen]
    if items:
        write_json(rp, {"note": "hub tags rejected by an extraction agent (explicit choice in a batch); "
                                "new-text --refresh and promote honour this list", "count": len(items),
                        "items": sorted(items, key=lambda r: (r["node"], r["locus"]))})
        hp, mp = root / "nodes/hub-linked.jsonl", root / "edges/mentions.jsonl"
        if hp.exists() and mp.exists():
            from ..newtext import edge_loci

            keep = edge_loci((root / "edges").glob("extracted-*.jsonl"))
            for loc, who in speaker_of.items():
                keep.setdefault(who, loc)
            hub_nodes, m_edges = list(read_jsonl(hp)), list(read_jsonl(mp))
            n0, e0 = len(hub_nodes), len(m_edges)
            hub_nodes, m_edges = apply_rejects(hub_nodes, m_edges, {(r["locus"], r["node"]) for r in items}, keep)
            write_jsonl(hp, hub_nodes, sort_key="id")
            write_jsonl(mp, m_edges)
            alive = {n["id"] for n in hub_nodes}
            gone = {i for i in by_id if i not in alive and i not in keep and i not in nodes and
                    any(a.get("t") == "inflected" for a in by_id[i].get("aliases", []))}
            for i in gone:
                del by_id[i]
            out.update({"rejected_tags": len(items), "mentions_dropped": e0 - len(m_edges),
                        "hub_nodes_dropped": n0 - len(hub_nodes)})
    reg["entities"] = sorted(by_id.values(), key=lambda e: e["id"])
    write_json(regp, reg)
    return dict(out)


def _unused() -> None:  # keep imports referenced for linters in minimal builds
    _ = Path, slugify
