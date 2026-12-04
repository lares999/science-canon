"""UpaSārathi (D:\\UpanishadGanga\\upasarathi, read-only) → packs/upanishads  (pack id `upan`, corpus `up`).

Mapping:
  <Abbr>_<ref> verse ids → loci up:<text-slug>.<ref> (śānti = verse 0 in the unit named by the text slug alone)
  Veda / Upanishad → text (classes veda / upanishad) · Concept → concept · Dilemma → dilemma · Person → person
  Story → story · CROSS_REFERENCES (internal) → PARALLEL · basis shankara → commentary
  Edges touching External nodes (BG_/RV_/YV_/BS_) and ROOTED_IN / READ_BY → bridge_candidates.jsonl (not pack edges).
  Not imported: Verse/Stem graph nodes, lemmas/words, Axis nodes + GROUNDS edges (harness), English translations,
  Sri Aurobindo readings, Śaṅkara bhāṣya text, audio.
Edges without explicit verse refs get provenance from co-linked / story verses (props.prov_method).
"""

from __future__ import annotations

import hashlib
import re
from collections import defaultdict
from pathlib import Path

from ..gates import _norm_text, core_ontology
from ..ids import parse_locus
from ..translit import dev_to_iast, match_key
from ..util import nfc, read_json, sha256_file, write_jsonl
from .common import PackBuilder, file_sha, git_commit

DEFAULT_SRC = r"D:\UpanishadGanga\upasarathi"
DEFAULT_SLUG = "upanishads"
PACK_ID = "upan"
CORPUS = "up"

ABBR = {"IU": "isha", "KeU": "kena", "KaU": "katha", "PU": "prashna", "MuU": "mundaka", "MaU": "mandukya",
        "TU": "taittiriya", "AiU": "aitareya", "ChU": "chandogya", "BU": "brihadaranyaka", "SvU": "shvetashvatara",
        "KauU": "kaushitaki", "MaiU": "maitri"}
WIKISOURCE = {"kaushitaki", "maitri"}  # Sanskrit from Sanskrit Wikisource; the rest from upanishads.org.in
VEDA_SLUG = {"rig": "rigveda", "yajur": "yajurveda", "sama": "samaveda", "atharva": "atharvaveda"}
BASIS = {"text": "text", "shankara": "commentary", "editorial": "editorial"}
BRIDGE_RANK = {"QUOTES": 0, "PARALLEL": 1, "CITES": 2}

ONTOLOGY = {
    "extends": "core",
    "kinds": {},  # text / concept filled in run() (core classes + Upasarathi's)
    "predicates": {
        "CITES": {"domain": ["verse"], "range": ["verse"], "group": "textual",
                  "notes": "Śaṅkara, commenting on the source passage, cites or quotes the target passage"},
        "DIAGNOSES": {"domain": ["verse", "concept"], "range": ["dilemma"], "group": "doctrine",
                      "notes": "passage or idea that names (or remedies, props.role) a modern-reader dilemma"},
        "PARALLEL": {"domain": ["verse"], "range": ["verse"], "symmetric": True, "group": "textual",
                     "notes": "the same or a closely parallel passage in two Upaniṣads (props.kind identical|parallel|echo)"},
        "DISTILLS": {"domain": ["text"], "range": ["text"], "group": "textual",
                     "notes": "an Upaniṣad belongs to / closes this Veda (lineage)"},
    },
}


# ---------------------------------------------------------------------------------------------- helpers
def _grounded(quote: str | None, passage: dict | None) -> str | None:
    if not quote or not passage:
        return None
    q = _norm_text(quote)
    hay = _norm_text(" ".join(x for x in (passage.get("sa"), passage.get("dev")) if x))
    return quote if len(q) >= 6 and q in hay else None


_QUOTE_RE = re.compile(r"\(([^()]{4,80})\)|[‘'“\"]([^’'”\"]{4,80})[’'”\"]|^([^:]{4,80}):")


def _quote_from_why(why: str | None, passage: dict | None) -> str | None:
    """Sanskrit fragments the curator wrote into `why` (parentheses, quotes, or a lead-in before ':'),
    kept only when they occur verbatim (normalised) in the passage."""
    if not why:
        return None
    for m in _QUOTE_RE.finditer(why):
        cand = next(g for g in m.groups() if g).strip()
        if _grounded(cand, passage):
            return cand
    return None


def _ext_ref(xid: str) -> str:
    """BG_2.20 → bg:2.20 · RV_1.164.20 → rv:1.164.20 · YV_31.18 → yv:31.18 · BS_1.1.2 → bs:1.1.2"""
    pre, ref = xid.split("_", 1)
    return f"{pre.lower()}:{ref}"


def _sortloc(xs):
    return sorted(set(xs), key=lambda x: parse_locus(x).sort_key)


def _ranges(locs: list[str]) -> list[dict]:
    """One {locus, to} span per text for a set of loci (story / whole-text provenance)."""
    by_text: dict[str, list[str]] = defaultdict(list)
    for x in locs:
        by_text[parse_locus(x).path[0]].append(x)
    out = []
    for _, xs in sorted(by_text.items()):
        xs = _sortloc(xs)
        out.append({"locus": xs[0], "to": xs[-1]} if len(xs) > 1 else {"locus": xs[0]})
    return out


def _combined_sha(paths: list[Path]) -> str:
    h = hashlib.sha256()
    for p in paths:
        h.update(sha256_file(p).encode())
    return h.hexdigest()


# ---------------------------------------------------------------------------------------------- run
def run(src: Path, out: Path) -> dict:
    src = Path(src)
    gpath = src / "public/data/graph.json"
    g, ix = read_json(gpath), read_json(src / "public/data/index.json")
    cur = src / "data/curated"
    concepts = read_json(cur / "concepts.json")
    dilemmas = read_json(cur / "dilemmas.json")["dilemmas"]
    stories_j = read_json(cur / "stories.json")
    roots = read_json(cur / "vedic-roots.json")
    takeaways = read_json(cur / "takeaways.json")["verses"]
    glossary = read_json(cur / "glossary.json")["terms"]
    paths_j = read_json(src / "public/data/paths.json")

    b = PackBuilder(PACK_ID, out)
    b.ontology = ONTOLOGY
    core_k = core_ontology()["kinds"]
    b.ontology["kinds"] = {
        "text": {"classes": sorted(set(core_k["text"]["classes"]) | {"upanishad", "veda"}), "orphan_ok": True},
        "concept": {"classes": sorted(set(core_k["concept"]["classes"]) | set(concepts["categories"]))},
    }
    gnode = {n["id"]: n for n in g["nodes"]}

    # ---- spine + passages -------------------------------------------------------------------------
    texts = sorted(ix["texts"], key=lambda t: t["order"])
    vloc: dict[str, str] = {}  # Upasarathi verse id → locus
    units: dict[str, dict] = {}
    sections, books, text_locs = [], {}, {}
    corpus_files: dict[str, list[Path]] = {"org": [], "wiki": []}
    for t in texts:
        slug = t["id"]
        meta = read_json(src / "data/corpus" / slug / "meta.json")
        vpath = src / "data/corpus" / slug / "verses.json"
        corpus_files["wiki" if slug in WIKISOURCE else "org"].append(vpath)
        locs = []
        for v in read_json(vpath):
            loc = f"{CORPUS}:{slug}.{v['ref']}"
            vloc[v["id"]] = loc
            locs.append(loc)
            L = parse_locus(loc)
            u = units.setdefault(L.unit, {"path": L.unit, "verses": [], "name": None})
            u["verses"].append(L.verse)
            if not u["name"] or (u.get("_shanti") and not v.get("shanti")):
                u["name"], u["_shanti"] = v.get("section"), bool(v.get("shanti"))
            dev = nfc(" ".join(x.strip() for x in v.get("sa", [])))
            iast = nfc(" ".join(x.strip() for x in v.get("iast", []))) or dev_to_iast(dev)
            props = {}
            if v.get("shanti"):
                props = {"shanti": True, "name": (meta.get("ingest") or {}).get("shanti")}
            if takeaways.get(v["id"]):
                props["takeaway"] = takeaways[v["id"]]
                props["takeaway_basis"] = "editorial (UpaSārathi; not a translation)"
            b.passage(CORPUS, loc, {"sa": iast, "dev": dev, "props": {k: x for k, x in props.items() if x}})
        locs = _sortloc(locs)
        text_locs[slug] = locs
        label = f"{t['iast']} Upaniṣad"
        books[slug] = label
        sections.append({"name": label, "kind": "upanishad", "from": locs[0], "to": locs[-1],
                         "note": f"{t['veda']}; levels: {' › '.join(t['levels'])}; śānti mantra = verse 0"})
    order = {t["id"]: t["order"] for t in texts}
    unit_list = []
    for u in units.values():
        u.pop("_shanti", None)
        u["verses"].sort(key=int)
        unit_list.append({k: x for k, x in u.items() if x})
    unit_list.sort(key=lambda u: (order[u["path"].split(".")[0]], parse_locus(f"{CORPUS}:{u['path']}.0").sort_key))
    b.spine(CORPUS, ["upanishad", "part", "section", "mantra"], unit_list, sections=sections, books=books)

    def ploc(vid: str) -> str:
        return vloc[vid]

    def passage(loc: str) -> dict | None:
        return b.passages[CORPUS].get(loc)

    # ---- text nodes (13 Upaniṣads, 4 Vedas) ------------------------------------------------------------
    tid = {t["id"]: f"{PACK_ID}:text/{t['id']}" for t in texts}
    for t in texts:
        lin = roots["lineage"].get(t["id"], {})
        b.node(tid[t["id"]], "text", f"{t['iast']} Upaniṣad", basis="text", prov=_ranges(text_locs[t["id"]]),
               sa=t.get("sa"), en=t.get("en"), cls="upanishad", desc=t.get("tagline"),
               props={"abbrev": t["abbrev"], "veda": t.get("veda"), "levels": t.get("levels"), "order": t["order"],
                      "scope": t.get("scope"), "passages": len(text_locs[t["id"]]),
                      "lineage": {k: lin[k] for k in ("school", "seat", "kind", "section") if lin.get(k)}})
    veda_texts: dict[str, list[str]] = defaultdict(list)
    for slug, lin in roots["lineage"].items():
        veda_texts[lin["veda"]].append(slug)
    vid_of = {}
    for v in roots["vedas"]:
        nid = f"{PACK_ID}:text/{VEDA_SLUG[v['id']]}"
        vid_of[f"veda:{v['id']}"] = nid
        prov = [p for s in sorted(veda_texts[v["id"]]) for p in _ranges(text_locs[s])]
        b.node(nid, "text", v["label"], basis="editorial", prov=prov, sa=v.get("sa"), cls="veda",
               desc=v.get("essence"), props={"code": v.get("vedanvaya"),
                                             "sections": [s["label"] for s in v.get("sections", [])] or None})

    # ---- concept / dilemma / person / story nodes ------------------------------------------------------
    cid = {f"concept:{c['id']}": b.eid("concept", c["id"]) for c in concepts["concepts"]}
    for c in concepts["concepts"]:
        n = gnode[f"concept:{c['id']}"]
        first = [ploc(x["verse"]) for x in c["teaches"][:1]]
        b.node(cid[f"concept:{c['id']}"], "concept", n["label"], basis="editorial",
               prov=[{"locus": x} for x in first], sa=c.get("sa"), en=c.get("en"), cls=c.get("category"),
               desc=c.get("desc"), props={"iast": c.get("iast")})
    did = {f"dilemma:{d['id']}": b.eid("dilemma", d["id"]) for d in dilemmas}
    for d in dilemmas:
        b.node(did[f"dilemma:{d['id']}"], "dilemma", d["en"], basis="editorial",
               prov=[{"locus": ploc(x["verse"])} for x in d["verses"][:1]], desc=d.get("desc"),
               props={"preyas": d.get("preyas"), "shreyas": d.get("shreyas")})
    sid = {f"story:{s['id']}": b.eid("story", s["id"]) for s in stories_j["stories"]}
    story_locs = {s["id"]: [ploc(x) for x in s["verses"]] for s in stories_j["stories"]}
    for s in stories_j["stories"]:
        b.node(sid[f"story:{s['id']}"], "story", s["title"], basis="editorial", prov=_ranges(story_locs[s["id"]]),
               desc=s.get("summary"), props={"verses": len(s["verses"])})
    pid = {f"person:{p['id']}": b.eid("person", p["id"]) for p in stories_j["persons"]}
    first_story = {}
    for s in stories_j["stories"]:
        for c in s["cast"]:
            first_story.setdefault(c, s["id"])
    for p in stories_j["persons"]:
        st = first_story.get(p["id"])
        b.node(pid[f"person:{p['id']}"], "person", p["iast"], basis="text",
               prov=[{"locus": x} for x in story_locs.get(st, [])[:1]], sa=p.get("sa"),
               props={"role": p.get("role")})
    ent = {**{f"up:{slug}": nid for slug, nid in tid.items()}, **vid_of, **cid, **did, **sid, **pid}

    # ---- edges ------------------------------------------------------------------------------------------
    teach_v: dict[str, set[str]] = defaultdict(set)  # concept → verses teaching it
    diag_v: dict[str, set[str]] = defaultdict(set)  # dilemma → verses diagnosing it
    for e in g["edges"]:
        if e["type"] == "TEACHES":
            teach_v[e["t"]].add(ploc(e["s"]))
        elif e["type"] == "DIAGNOSES" and e["s"] in vloc:
            diag_v[e["t"]].add(ploc(e["s"]))

    bridges: dict[tuple[str, str], dict] = {}
    dropped = defaultdict(int)
    n_quotes = {True: 0, False: 0}

    def bridge(s: str, p: str, t_ref: str, e: dict, **extra) -> None:
        rec = {"s": s, "p": p, "t_ref": t_ref, "kind": e.get("kind"), "why": e.get("why"), "src": "upasarathi",
               "orig": [e["type"]], **extra}
        rec = {k: v for k, v in rec.items() if v is not None}
        key = (s, t_ref)
        old = bridges.get(key)
        if old is None:
            bridges[key] = rec
        else:  # same pair from two Upasarathi relations: keep the stronger predicate, remember both origins
            orig = sorted(set(old["orig"]) | {e["type"]})
            if BRIDGE_RANK[p] < BRIDGE_RANK[old["p"]]:
                bridges[key] = rec
            bridges[key]["orig"] = orig

    def end(x: str) -> str | None:
        return vloc.get(x) or ent.get(x)

    for e in g["edges"]:
        p, s0, t0 = e["type"], e["s"], e["t"]
        basis = BASIS[e["basis"]]
        props = {"reviewed": e["reviewed"]} if "reviewed" in e else {}
        why = e.get("why")
        ext_s, ext_t = gnode.get(s0, {}).get("type") == "External", gnode.get(t0, {}).get("type") == "External"
        if p == "GROUNDS":  # concept → harness Axis: eval artefact, not imported
            dropped["GROUNDS→axis (harness)"] += 1
            continue
        if ext_t or ext_s or p in ("ROOTED_IN", "READ_BY"):
            s = end(s0)
            if p == "ROOTED_IN":
                bridge(s, "QUOTES" if e.get("kind") == "identical" else "PARALLEL", _ext_ref(t0), e)
            elif p == "READ_BY":  # the Brahma Sūtra reads (cites) this passage: t_ref → s
                bridge(s, "CITES", _ext_ref(t0), e, inverse=True, basis=basis, reviewed=e.get("reviewed"))
            else:
                bridge(s, "PARALLEL", _ext_ref(t0), e)
            continue
        s, t = end(s0), end(t0)
        if p == "CITES":
            b.edge(s, "CITES", t, basis, [{"locus": s, "src": "src:shankara-bhashya"}], why=why)
        elif p in ("TEACHES", "DIAGNOSES") and s0 in vloc:
            q = _quote_from_why(why, passage(s))
            n_quotes[bool(q)] += 1
            b.edge(s, p, t, basis, [{"locus": s, "quote": q}], why=why, props={**props, "role": e.get("role")})
        elif p == "IN_STORY" and s0 in vloc:
            b.edge(s, p, t, basis, [{"locus": s}])
        elif p == "IN_STORY":  # person → story (cast): evidence is the story's own verses
            locs = story_locs[t0.split(":", 1)[1]][:3]
            b.edge(s, p, t, basis, [{"locus": x} for x in locs], props={"prov_method": "story-verses"})
        elif p == "DIAGNOSES":  # concept → dilemma
            common = _sortloc(teach_v[s0] & diag_v[t0])[:3]
            method = "co-linked-verses"
            if not common:
                common, method = _sortloc(diag_v[t0])[:3], "dilemma-verses"
            b.edge(s, p, t, basis, [{"locus": x} for x in common], why=why, props={**props, "prov_method": method})
        elif p == "CONTRASTS_WITH":
            loc = ploc(e["verse"])
            q = _quote_from_why(why, passage(loc))
            n_quotes[bool(q)] += 1
            b.edge(s, p, t, basis, [{"locus": loc, "quote": q}], why=why, props=props)
        elif p == "CROSS_REFERENCES":
            b.edge(s, "PARALLEL", t, basis, [{"locus": s}, {"locus": t}], why=why, props={"kind": e.get("kind")})
        elif p == "DISTILLS":
            slug = gnode[s0]["up"]
            b.edge(s, p, vid_of[t0], basis, _ranges(text_locs[slug]), why=why,
                   props={"prov_method": "whole-text", **{k: v for k, v in roots["lineage"][slug].items()
                                                          if k in ("school", "seat", "kind")}})
        else:
            raise ValueError(f"unmapped Upasarathi edge {p}: {s0} → {t0}")

    # ---- aliases ----------------------------------------------------------------------------------------
    cand: dict[str, list[dict]] = defaultdict(list)  # entity → alias dicts (pre-dedup)

    def add(nid: str, a: str | None, t: str, lang: str = "sa") -> None:
        if not a:
            return
        a = nfc(a.strip())
        if re.search(r"[\u0900-\u097F]", a):  # Devanāgarī keys normalise to empty → keep as IAST
            a = dev_to_iast(a)
        cand[nid].append({"a": a, "t": t, "lang": lang})

    for t in texts:
        nid = tid[t["id"]]
        add(nid, t["iast"], "name")
        add(nid, t["abbrev"], "title", "en")
        for a in t.get("aliases", []):
            add(nid, a, "name", "en" if a.isascii() else "sa")
    for v in roots["vedas"]:
        add(vid_of[f"veda:{v['id']}"], v.get("vedanvaya"), "title", "en")
        add(vid_of[f"veda:{v['id']}"], v["label"], "name")
    for c in concepts["concepts"]:
        nid = cid[f"concept:{c['id']}"]
        for x in re.split(r",\s*", c["iast"]) if "," in c["iast"] else [c["iast"]]:
            add(nid, x, "translit")
        add(nid, c.get("en"), "name", "en")
    for gt in glossary:
        if not gt.get("concept"):
            continue
        nid = cid[f"concept:{gt['concept']}"]
        iast_keys = {match_key(x) for x in [gt["term"], *gt["forms"]] if not x.isascii()} | {match_key(gt["term"])}
        add(nid, gt["term"], "name")
        for f in sorted(gt["forms"], key=lambda x: (x.isascii(), x)):
            variant = match_key(f) in iast_keys  # spelling variant vs synonym (guru, praṇava, that thou art)
            add(nid, f, "translit" if variant else "name", "en" if f.isascii() and " " in f and not variant else "sa")
    for p in stories_j["persons"]:
        nid = pid[f"person:{p['id']}"]
        add(nid, p["iast"], "name")
        add(nid, p["id"].replace("-", " ").title(), "translit", "en")

    labels = {nid: b.nodes[nid]["label"] for nid in cand}
    owners: dict[str, set[str]] = defaultdict(set)
    for nid, als in cand.items():
        owners[match_key(labels[nid])].add(nid)
        for a in als:
            owners[match_key(a["a"])].add(nid)
    for nid, als in cand.items():
        seen = {match_key(labels[nid])}
        keep = []
        for a in als:
            k = match_key(a["a"])
            if not k or k in seen:
                continue
            seen.add(k)
            if len(owners[k]) > 1:
                a["ambiguous"] = True
            keep.append(a)
        n = b.nodes[nid]
        b.alias_entity(nid, n["label"], n["kind"], keep, sa=n.get("sa"), en=n.get("en") if n["kind"] == "text" else None)

    # ---- guided paths (not validated) --------------------------------------------------------------------
    def conv(node: str) -> str:
        return vloc.get(node) or ent.get(node) or node

    b.extra_files["paths.json"] = {"paths": [
        {**p, "steps": [{**st, "node": conv(st["node"])} for st in p["steps"]]} for p in paths_j["paths"]],
        "categories": paths_j.get("categories", {})}

    # ---- manifest -------------------------------------------------------------------------------------------
    n_shanti = sum(1 for r in b.passages[CORPUS].values() if (r.get("props") or {}).get("shanti"))
    n_pass = len(b.passages[CORPUS])
    b.manifest = {
        "contract": "visvarupa.pack/1", "id": PACK_ID, "slug": DEFAULT_SLUG, "version": "0.1.0",
        "title": {"en": "The Principal Upaniṣads", "iast": "upaniṣadaḥ", "sa": "उपनिषदः"},
        "tradition": "shruti-vedanta",
        "thesis": "Thirteen Upaniṣads on the choice that comes to every person: the good that lasts (śreyas) "
                  "or the pleasant that pleases now (preyas). The wise examine both and choose the good.",
        "corpora": [{"id": CORPUS, "title": "The Thirteen Principal Upaniṣads",
                     "edition": "upanishads.org.in (11 texts) + Sanskrit Wikisource (Kauṣītaki, Maitrī), as segmented "
                                "by UpaSārathi; Bṛhadāraṇyaka and Īśā in the Kāṇva recension; Maitrī in Wikisource "
                                "numbering; each text's śānti mantra is verse 0",
                     "levels": ["upanishad", "part", "section", "mantra"],
                     "structure": f"corpus/{CORPUS}.structure.json", "passages": f"corpus/{CORPUS}/",
                     "sources": ["src:upanishads-org-in", "src:sa-wikisource", "src:upasarathi"]}],
        "sources": [
            {"id": "src:upanishads-org-in", "role": "primary-text", "lang": "sa",
             "title": "upanishads.org.in: Sanskrit text (Devanāgarī + IAST) of 11 Principal Upaniṣads",
             "url": "https://upanishads.org.in/",
             "licence": "Public domain (ancient śruti text); the site states no licence and UpaSārathi records none",
             "redistribute": True, "sha256": _combined_sha(sorted(corpus_files["org"])),
             "notes": "Retrieved via UpaSārathi data/corpus/<text>/verses.json; sha256 = sha256 over each file's "
                      "sha256 in path order. English translations on the site are NOT imported."},
            {"id": "src:sa-wikisource", "role": "primary-text", "lang": "sa",
             "title": "Sanskrit Wikisource: Kauṣītaki-brāhmaṇa- and Maitrāyaṇīya-Upaniṣad",
             "url": "https://sa.wikisource.org/",
             "licence": "CC BY-SA 4.0 (Wikisource transcription); underlying text public domain",
             "redistribute": True, "sha256": _combined_sha(sorted(corpus_files["wiki"])),
             "notes": "IAST transliterated from the Devanāgarī by UpaSārathi."},
            {"id": "src:shankara-bhashya", "role": "commentary", "lang": "en",
             "title": "Śaṅkara's bhāṣya in English translation (Wisdom Library / archive.org scans), as mined by "
                      "UpaSārathi for cross-citations",
             "url": "https://www.wisdomlib.org/",
             "licence": "Translations © their translators/publishers; text NOT imported (CITES edges only)",
             "redistribute": False},
            {"id": "src:upasarathi", "role": "adapter-source", "lang": "en",
             "title": "UpaSārathi knowledge graph (curated concepts, dilemmas, stories, parallels, Veda lineage, "
                      "guided paths, takeaways)",
             "url": "local:D:/UpanishadGanga/upasarathi", "licence": "MIT (relicensed by owner for Viśvarūpa)",
             "redistribute": True, "commit": git_commit(src), "sha256": file_sha(gpath)},
        ],
        "ontology": "ontology.json",
        "licence": {"graph": "CC-BY-4.0",
                    "text": "Public domain Sanskrit (upanishads.org.in); CC BY-SA 4.0 (Sanskrit Wikisource: "
                            "Kauṣītaki, Maitrī)"},
        "coverage": {"texts": len(texts), "passages": n_pass, "shanti_mantras": n_shanti,
                     "translations": "not imported (modern translations under copyright; Hume excluded)",
                     "commentary": "not imported; Śaṅkara's cross-citations kept as CITES edges",
                     "takeaways": "UpaSārathi editorial notes as passage props.takeaway (not translations)",
                     "lemmas": "not imported (word-by-word, stems)",
                     "harness": "not imported (axes, rubric, runs)",
                     "cross_pack": "Gītā / Saṃhitā / Brahma Sūtra links in bridge_candidates.jsonl"},
        "ui": {"accent": "#b0782a", "default_view": "focus", "featured": [cid["concept:shreyas"]]},
        "maintainers": [],
    }
    res = b.write(edge_shard=lambda e: "commentary" if e["p"] == "CITES"
                  else "verse-links" if e["s"].startswith(f"{CORPUS}:") else "curated")
    blines = sorted(bridges.values(), key=lambda r: (r["s"], r["p"], r["t_ref"]))
    write_jsonl(Path(out) / "bridge_candidates.jsonl", blines)
    res["dropped"] = len(b.dropped)
    res["not_imported"] = dict(dropped)
    res["bridge_candidates"] = len(blines)
    res["quotes"] = {"grounded": n_quotes[True], "none": n_quotes[False]}
    return res
