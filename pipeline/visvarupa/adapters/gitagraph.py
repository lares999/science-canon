"""GitaGraph (D:\\GitaGraph, read-only) → packs/bhagavad-gita  (pack id `gita`, corpus `bg`).

Mapping (docs/ARCHITECTURE.md §8):
  BG_c.v → locus bg:c.v (implicit verse nodes) · Character → person · SanskritConcept → concept
  Emotion → emotion · LifeDilemma → dilemma · CH_n → text/adhyaya-n (class chapter)
  BELONGS_TO / NEXT_VERSE / NEXT_CHAPTER dropped (derived from the spine).
Edges without explicit verse refs get provenance from verses co-linked to both endpoints (props.prov_method).
English translations are NOT imported (licence unclear); Sanskrit/IAST come from gita/gita (Unlicense).
"""

from __future__ import annotations

from collections import defaultdict
from pathlib import Path

from ..gates import _norm_text, core_ontology
from ..ids import parse_locus
from ..translit import dev_to_iast
from ..util import nfc, read_json
from .common import PackBuilder, file_sha, git_commit

DEFAULT_SRC = r"D:\GitaGraph"
DEFAULT_SLUG = "bhagavad-gita"
PACK_ID = "gita"
CORPUS = "bg"

KIND = {"Character": "person", "SanskritConcept": "concept", "Emotion": "emotion", "LifeDilemma": "dilemma"}
VERSE_SRC = {  # predicate → basis for verse-sourced edges
    "DEFINES_CONCEPT": "editorial", "MENTIONS_CONCEPT": "derived", "MENTIONS_STATE": "derived",
    "MENTIONS_CHARACTER": "derived", "DEPICTS_STATE": "editorial", "HEALS": "editorial", "CULTIVATES": "editorial",
    "ADDRESSES_DILEMMA": "editorial", "ECHOES_VERSE": "editorial", "CULMINATES_IN": "editorial",
    "ANSWERS_QUESTION_IN": "editorial",
}
WHY = {
    "DEFINES_CONCEPT": "Curated (GitaGraph): this verse defines {t}.",
    "DEPICTS_STATE": "Curated (GitaGraph): this verse depicts the state {t}.",
    "HEALS": "Curated (GitaGraph): this verse is a remedy for {t}.",
    "CULTIVATES": "Curated (GitaGraph): this verse cultivates {t}.",
    "ECHOES_VERSE": "Curated thread (GitaGraph): the verse echoes {t}.",
    "CULMINATES_IN": "Curated thread (GitaGraph): the teaching culminates in {t}.",
    "ANSWERS_QUESTION_IN": "Curated dialogue (GitaGraph): answers the question raised in {t}.",
    "ANTIDOTE_TO": "Curated (GitaGraph): {s} is the antidote to {t}.",
    "CAUSES_STATE": "Curated chain (GitaGraph): {s} leads to {t}.",
    "RESOLVED_THROUGH": "Curated (GitaGraph): the dilemma resolves through {t}.",
    "EVOKES_STATE": "Curated (GitaGraph): the dilemma evokes {t}.",
    "EXPOUNDS": "Curated (GitaGraph): this chapter expounds {t}.",
}
SKIP = {"BELONGS_TO", "NEXT_VERSE", "NEXT_CHAPTER"}

ONTOLOGY = {
    "extends": "core",
    "kinds": {"text": {"classes": ["chapter", "scripture"], "orphan_ok": True}},
    "predicates": {
        "MENTIONS_CHARACTER": {"domain": ["verse"], "range": ["person"], "group": "lexical", "style": "dashed"},
        "MENTIONS_STATE": {"domain": ["verse"], "range": ["emotion"], "group": "lexical", "style": "dashed"},
        "DEPICTS_STATE": {"domain": ["verse"], "range": ["emotion"], "group": "doctrine"},
        "HEALS": {"domain": ["verse"], "range": ["emotion"], "group": "doctrine"},
        "CULTIVATES": {"domain": ["verse"], "range": ["emotion"], "group": "doctrine"},
        "ADDRESSES_DILEMMA": {"domain": ["verse"], "range": ["dilemma"], "group": "doctrine"},
        "ECHOES_VERSE": {"domain": ["verse"], "range": ["verse"], "group": "narrative"},
        "CULMINATES_IN": {"domain": ["verse"], "range": ["verse"], "group": "narrative"},
        "ANSWERS_QUESTION_IN": {"domain": ["verse"], "range": ["verse"], "group": "narrative"},
        "EXPOUNDS": {"domain": ["text"], "range": ["concept"], "group": "doctrine"},
        "ANTIDOTE_TO": {"domain": ["concept", "emotion"], "range": ["emotion"], "group": "doctrine"},
        "CAUSES_STATE": {"domain": ["emotion", "concept"], "range": ["emotion", "concept"], "group": "doctrine"},
        "RESOLVED_THROUGH": {"domain": ["dilemma"], "range": ["concept"], "group": "doctrine"},
        "EVOKES_STATE": {"domain": ["dilemma"], "range": ["emotion"], "group": "doctrine"},
        "NARRATED": {"domain": ["person"], "range": ["verse"], "group": "structure"},
    },
}


def _simple_to_iast(s: str) -> str:
    """GitaGraph 'transliteration' style (ṣh, śh, ṛi, ch) → IAST; hyphens removed."""
    s = nfc(s).replace("-", "")
    for a, b in (("ṣh", "ṣ"), ("śh", "ś"), ("ṛi", "ṛ"), ("chh", "C"), ("ch", "c"), ("C", "ch")):
        s = s.replace(a, b)
    return s


_PARASAVARNA = [("ṃk", "ṅk"), ("ṃg", "ṅg"), ("ṃc", "ñc"), ("ṃj", "ñj"), ("ṃṭ", "ṇṭ"), ("ṃḍ", "ṇḍ"),
                ("ṃt", "nt"), ("ṃd", "nd"), ("ṃp", "mp"), ("ṃb", "mb")]


def _cap(s: str) -> str:
    return s[:1].upper() + s[1:]


def _iast_from_dev(dev: str) -> str:
    """Deterministic IAST from GitaGraph's own Devanāgarī (never retyped), with the homorganic-nasal spelling
    of anusvāra before a stop (सांख्य → sāṅkhya), as printed editions do."""
    s = dev_to_iast(dev)
    for a, b in _PARASAVARNA:
        s = s.replace(a, b)
    return s


def _person_label(n: dict) -> str:
    """IAST from the source Devanāgarī (श्रीकृष्ण → Śrī Kṛṣṇa, भीष्म → Bhīṣma); ASCII label kept as an alias."""
    if not n.get("sa"):
        return n["label"]
    s = _iast_from_dev(n["sa"])
    if s.startswith("śrī") and len(s) > 3:
        return f"Śrī {_cap(s[3:])}"
    return _cap(s)


def _chapter_name(n: dict | None, c: int) -> str:
    """सांख्ययोग → 'Sāṅkhya Yoga' (from the chapter node's Devanāgarī)."""
    if not n or not n.get("name"):
        return (n or {}).get("title") or f"Chapter {c}"
    s = _iast_from_dev(n["name"])
    return f"{_cap(s[:-4])} Yoga" if s.endswith("yoga") and len(s) > 4 else _cap(s)


def _grounded(quote: str | None, passage: dict | None) -> str | None:
    if not quote or not passage:
        return None
    q = _norm_text(quote)
    hay = _norm_text(" ".join(x for x in (passage.get("sa"), passage.get("dev")) if x))
    return quote if q and q in hay else None


def _id_map(gid: str, ntype: str | None) -> str:
    if gid.startswith("BG_"):
        return f"{CORPUS}:{gid[3:]}"
    if gid.startswith("CH_"):
        return f"{PACK_ID}:text/adhyaya-{gid[3:]}"
    kind = KIND.get(ntype or "", gid.split(":")[0])
    return f"{PACK_ID}:{kind}/{gid.split(':', 1)[1]}"


def run(src: Path, out: Path) -> dict:
    src = Path(src)
    gpath, vpath = src / "public/data/gita-graph.json", src / "public/data/gita-verses.json"
    g, vj = read_json(gpath), read_json(vpath)
    b = PackBuilder(PACK_ID, out)
    b.ontology = ONTOLOGY
    core_cls = core_ontology()["kinds"]["concept"]["classes"]
    cats = sorted({n["category"] for n in g["nodes"] if n["type"] == "SanskritConcept" and n.get("category")})
    b.ontology["kinds"]["concept"] = {"classes": sorted(set(core_cls) | set(cats))}
    gtype = {n["id"]: n["type"] for n in g["nodes"]}
    gnode = {n["id"]: n for n in g["nodes"]}

    # ---- spine + passages -------------------------------------------------------------------------
    by_ch: dict[int, list[int]] = defaultdict(list)
    for v in vj["verses"]:
        by_ch[int(v["chapter"])].append(int(v["verse"]))
        loc = f"{CORPUS}:{v['chapter']}.{v['verse']}"
        dev = nfc(" ".join(x.strip() for x in v.get("sanskrit", [])))
        iast = nfc(" ".join(x.strip() for x in v.get("iast", []))) or dev_to_iast(dev)
        rec = {"sa": iast, "dev": dev, "meter": (v.get("meter") or {}).get("family"),
               "speaker": f"{PACK_ID}:person/{v['speaker']}" if v.get("speaker") else None}
        if v.get("canonical") is False:
            rec["props"] = {"canonical": False, "note": "present in some recensions only"}
        b.passage(CORPUS, loc, rec)
    units = [{"path": str(c), "verses": [str(x) for x in sorted(vs)],
              "name": _chapter_name(gnode.get(f"CH_{c}"), c)} for c, vs in sorted(by_ch.items())]
    b.spine(CORPUS, ["adhyaya", "shloka"], units,
            books={str(c): _chapter_name(gnode.get(f"CH_{c}"), c) for c in by_ch})

    # ---- verse links per node (for derived provenance) -----------------------------------------------
    linked: dict[str, set[str]] = defaultdict(set)
    for e in g["edges"]:
        for a, bb in ((e["source"], e["target"]), (e["target"], e["source"])):
            if a.startswith("BG_") and not bb.startswith("BG_"):
                linked[bb].add(_id_map(a, None))

    def first_locs(xs, k=3):
        return sorted(xs, key=lambda x: parse_locus(x).sort_key)[:k]

    # ---- nodes --------------------------------------------------------------------------------------
    for n in g["nodes"]:
        t = n["type"]
        if t == "Verse":
            continue
        nid = _id_map(n["id"], t)
        if t == "Chapter":
            c = n["number"]
            b.node(nid, "text", f"Bhagavad Gītā {c} · {_chapter_name(n, c)}", basis="text",
                   prov=[{"locus": f"{CORPUS}:{c}.1", "to": f"{CORPUS}:{c}.{max(by_ch[c])}"}],
                   en=n.get("meaning"), sa=n.get("name"), cls="chapter", desc=n.get("summary"),
                   props={"number": c, "title": n.get("title")})
            continue
        locs = first_locs(linked.get(n["id"], set()), 1)
        props = {k: n[k] for k in ("role", "side", "versesSpoken", "category", "valence", "guna", "modern",
                                   "keywords", "lexicon") if k in n}
        kind = KIND[t]
        label = n.get("iast", n["label"]).strip() if t != "LifeDilemma" else n["label"]
        if t == "Character":
            label = _person_label(n)
        b.node(nid, kind, label, basis="editorial", prov=[{"locus": x} for x in locs],
               sa=n.get("sa"), en=n.get("en"), desc=n.get("desc"),
               cls=n.get("category") if kind == "concept" else None, props=props)

    # ---- edges --------------------------------------------------------------------------------------
    n_quotes = {True: 0, False: 0}
    spoke: dict[str, list[str]] = defaultdict(list)
    for e in g["edges"]:
        if e["type"] == "SPOKE":
            spoke[e["source"]].append(_id_map(e["target"], None))
    for e in g["edges"]:
        p, s0, t0 = e["type"], e["source"], e["target"]
        if p in SKIP:
            continue
        s, t = _id_map(s0, gtype.get(s0)), _id_map(t0, gtype.get(t0))
        props = e.get("props") or {}
        tl = gnode.get(t0, {}).get("label", t0)
        sl = gnode.get(s0, {}).get("label", s0)
        why = props.get("why") or WHY.get(p, "").format(s=sl, t=tl) or None
        keep = {k: props[k] for k in ("threads", "dialogues", "chains", "step", "rank") if k in props}
        if p in VERSE_SRC:
            quote = None
            if p == "MENTIONS_CONCEPT" or p == "MENTIONS_STATE":
                quote = (props.get("terms") or [None])[0]
            elif p == "MENTIONS_CHARACTER":
                q0 = (props.get("epithets") or [None])[0]
                quote = _simple_to_iast(q0) if q0 else None
            quote = _grounded(quote, b.passages[CORPUS].get(s))
            n_quotes[bool(quote)] += 1
            prov = [{"locus": s, "quote": quote}]
            if t.startswith(f"{CORPUS}:"):
                prov.append({"locus": t})
            b.edge(s, p, t, VERSE_SRC[p], prov, why=why if VERSE_SRC[p] != "derived" else None, props=keep)
        elif p in ("SPOKE", "NARRATED"):
            b.edge(s, p, t, "text", [{"locus": t}])
        elif p == "ADDRESSES":
            locs = first_locs(spoke.get(s0, []), 1)
            b.edge(s, p, t, "derived", [{"locus": x} for x in locs], props={"turns": props.get("verses")})
        else:
            vs = props.get("verses")
            if isinstance(vs, list) and vs:
                prov = [{"locus": f"{CORPUS}:{x}"} for x in vs]
                method = "explicit"
            else:
                common = linked.get(s0, set()) & linked.get(t0, set())
                if s0.startswith("CH_"):
                    ch = s0[3:]
                    common = {x for x in linked.get(t0, set()) if parse_locus(x).path[0] == ch}
                prov = [{"locus": x} for x in first_locs(common)]
                method = "co-linked-verses"
            b.edge(s, p, t, "editorial", prov, why=why, props={**keep, "prov_method": method})

    # ---- aliases (from GitaGraph's own epithet matches) ---------------------------------------------
    epi: dict[str, set[str]] = defaultdict(set)
    for e in g["edges"]:
        if e["type"] == "MENTIONS_CHARACTER":
            for x in (e.get("props") or {}).get("epithets", []):
                k = _simple_to_iast(x)
                k = k.removesuffix("ḥ")
                epi[k].add(_id_map(e["target"], "Character"))
    owners: dict[str, set[str]] = defaultdict(set)
    for x, ids in epi.items():
        owners[x] |= ids
    for n in g["nodes"]:
        if n["type"] != "Character":
            continue
        nid = _id_map(n["id"], "Character")
        names = {x for x, ids in epi.items() if nid in ids}
        if n.get("iast"):
            names.add(nfc(n["iast"]))
        aliases = [{"a": x, "t": "epithet", "ambiguous": len(owners.get(x, set())) > 1 or None}
                   for x in sorted(names)]
        aliases = [{k: v for k, v in a.items() if v is not None} for a in aliases]
        if n["label"] != b.nodes[nid]["label"]:  # GitaGraph's ASCII label stays findable
            aliases.append({"a": n["label"], "t": "source-label", "lang": "en"})
        b.alias_entity(nid, b.nodes[nid]["label"], "person", aliases, sa=n.get("sa"))
    for n in g["nodes"]:
        if n["type"] in ("SanskritConcept", "Emotion"):
            nid = _id_map(n["id"], n["type"])
            als = [{"a": n["iast"], "t": "translit"}] if n.get("iast") else []
            if n.get("en"):
                als.append({"a": n["en"], "t": "translit", "lang": "en"})
            b.alias_entity(nid, b.nodes[nid]["label"], KIND[n["type"]], als, sa=n.get("sa"))

    b.manifest = {
        "contract": "visvarupa.pack/1", "id": PACK_ID, "slug": DEFAULT_SLUG, "version": "0.1.0",
        "title": {"en": "Bhagavad Gītā", "iast": "bhagavadgītā", "sa": "भगवद्गीता"},
        "tradition": "itihasa-embedded-text",
        "thesis": "Seven hundred verses on acting rightly when every option costs something.",
        "corpora": [{"id": CORPUS, "title": "Bhagavad Gītā", "edition": "Vulgate (700 + 13.1 non-canonical)",
                     "levels": ["adhyaya", "shloka"], "structure": f"corpus/{CORPUS}.structure.json",
                     "passages": f"corpus/{CORPUS}/", "sources": ["src:gita-gita", "src:gitagraph"]}],
        "sources": [
            {"id": "src:gita-gita", "role": "primary-text", "lang": "sa", "title": "The Gita Initiative: gita/gita",
             "url": "https://github.com/gita/gita", "licence": "Unlicense", "redistribute": True},
            {"id": "src:gitagraph", "role": "adapter-source", "lang": "en",
             "title": "GitaGraph / GitaViśva knowledge graph (curated ontology, threads, dilemmas)",
             "url": "local:D:/GitaGraph", "licence": "MIT (relicensed by owner for Viśvarūpa)",
             "redistribute": True, "commit": git_commit(src), "sha256": file_sha(gpath)},
        ],
        "ontology": "ontology.json",
        "licence": {"graph": "CC-BY-4.0", "text": "Unlicense (gita/gita)"},
        "coverage": {"verses": "700 + 13.1", "translations": "not imported (licence review pending)",
                     "commentary": "not imported (33.7 MB; link-out)"},
        "ui": {"accent": "#9a5a0c", "default_view": "focus", "featured": [f"{PACK_ID}:person/arjuna"]},
        "maintainers": [],
    }
    b.extra_files["paths.json"] = {"threads": g.get("threads", []), "dialogues": g.get("dialogues", []),
                                   "chains": g.get("chains", [])}
    res = b.write(edge_shard=lambda e: "verse-links" if e["s"].startswith(f"{CORPUS}:") else "curated")
    res["dropped"] = len(b.dropped)
    res["quotes"] = {"grounded": n_quotes[True], "dropped_unverifiable": n_quotes[False]}
    return res
