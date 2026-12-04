"""Trikakosh (D:\\KashmiriSaivismKG, read-only) → packs/kashmiri-shaivism  (pack id `trika`, corpus `ks`).

Mapping (docs/ARCHITECTURE.md §8, REPO_AUDIT §4):
  PH.n → ks:ph.n · SS.u.n → ks:ss.u.n · SK.c.n → ks:sk.c.n · VBT.n → ks:vbt.n · BS.n → ks:bs.n (implicit verse nodes)
  Text → text · Tattva → concept/metaphysics · Concept → concept · Upāya → concept/upaya · Mala → concept/mala
  (Concept duplicates of an Upāya/Mala are merged into it) · Dhāraṇā → practice · Master → alias registry only.
Edges: edges.json + every inline array (verse- and ontology-side) projected and de-duplicated by (s, p, t).
Honesty rules (the Trikakosh lesson): values that Trikakosh's own build script (scripts/build_corpus.py) filled
from a template or a formula are never shipped as curated: templated text fields are dropped with quality flags,
and edges whose only evidence is a template default / formula are stored conf 0.3, status "review".
Edges without any verse (lineage, authorship) cannot be stored (G5) and go to TODO_REPAIR.json instead.
Passages are only written when every primary-text source may be redistributed (G10).
"""

from __future__ import annotations

import re
import unicodedata
from collections import Counter, defaultdict
from pathlib import Path

from rapidfuzz import fuzz

from ..gates import _norm_text, core_ontology
from ..ids import is_locus, parse_locus
from ..translit import dev_to_iast, match_key, slugify
from ..util import nfc, read_json
from .common import PackBuilder, file_sha, git_commit

DEFAULT_SRC = r"D:\KashmiriSaivismKG"
DEFAULT_SLUG = "kashmiri-shaivism"
PACK_ID = "trika"
CORPUS = "ks"

# Trikakosh text id → JSON file stem, locus slug, text-node class (stage order = Trikakosh's pedagogical order)
TEXTS = {
    "PH": ("pratyabhijnahrdayam", "ph", "treatise"),
    "SS": ("shivasutras", "ss", "scripture"),
    "SK": ("spandakarika", "sk", "treatise"),
    "VBT": ("vijnanabhairava", "vbt", "scripture"),
    "BS": ("bhairavastava", "bs", "hymn"),
}
ARRAYS = {
    "mappedTattvas": "MAPS_TO_TATTVA",
    "usesUpayas": "USES_UPAYA",
    "explainsConcepts": "EXPLAINS_CONCEPT",
}
ONTO_ARRAYS = {
    "Tattva": "MAPS_TO_TATTVA",
    "Concept": "EXPLAINS_CONCEPT",
    "Upaya": "USES_UPAYA",
    "Mala": "EXPLAINS_CONCEPT",
}  # ontology node.mappedVerses/linkedVerses → verse -p-> node

# Templates emitted by Trikakosh's build script (scripts/build_corpus.py) instead of real content.
TEMPLATE = {
    "iast": re.compile(r"^\S+ verse [\d.]+$"),
    "studyGloss": re.compile(
        r"^(Verse \d+ of the Vijñāna Bhairava Tantra"
        r"|Kārikā \d+\.\d+ on the dynamic, non-dual pulsation of Consciousness)\.$"
    ),
    "practicalContext": re.compile(
        r"^(Canonical contemplation verse from Vijñāna Bhairava Tantra"
        r"|Exposition of Spanda in Niḥsyanda \d+: .*)\.$"
    ),
    "contemplativeFocalPoint": re.compile(r"^Focus on \w+ in VBT\.\d+\.$"),
}
PADA_TEMPLATE_ROLES = {"sutra-pada", "karika-pada", "tantra-pada", "verse-pada"}  # one fake entry per verse
DEFAULT_DOORWAY = "body"  # get_doorway() fallback bucket
DEVA = re.compile(r"[\u0900-\u097F]")
SPEAKER = re.compile(r"[उु]वाच")
PERMISSIVE = re.compile(
    r"public domain|CC[- ]?BY(?![- ]?NC)|CC0|creative commons attribution(?! non)", re.IGNORECASE
)

ONTOLOGY = {
    "extends": "core",
    "kinds": {
        "practice": {
            "classes": ["dharana"],
            "notes": "contemplative practice (Vijñānabhairava dhāraṇā); grounded in verses",
        },
    },
    "predicates": {
        "MAPS_TO_TATTVA": {"domain": ["verse"], "range": ["concept"], "group": "doctrine"},
        "EXPLAINS_CONCEPT": {"domain": ["verse"], "range": ["concept"], "group": "doctrine"},
        "USES_UPAYA": {"domain": ["verse", "practice"], "range": ["concept"], "group": "doctrine"},
        "GROUNDED_IN": {"domain": ["practice"], "range": ["verse"], "group": "textual"},
        "DISSOLVES_MALA": {"domain": ["concept"], "range": ["concept"], "group": "doctrine"},
    },
}
WHY = {
    "MAPS_TO_TATTVA": "Curated (Trikakosh): this verse maps to {t}.",
    "USES_UPAYA": "Curated (Trikakosh): this verse teaches through {t}.",
    "EXPLAINS_CONCEPT": "Curated (Trikakosh): this verse explains {t}.",
    "RELATED_TO": "Curated cross-reference (Trikakosh relatedVerses).",
}
TEMPLATE_WHY = "Template default in Trikakosh's build script ({scope}); not verse-specific, needs review."


def _strip_paren(name: str) -> tuple[str, list[str]]:
    name = nfc(name.strip())
    m = re.match(r"^(.*?)\s*\(([^)]*)\)\s*$", name)
    if not m:
        return name, []
    return m[1].strip(), [x.strip() for x in m[2].split("/") if x.strip()]


def _cls(category: str) -> str:
    """Plain ASCII class name (Sādhana → sadhana); slugify's readable c→ch fold is meant for ids, not classes."""
    s = "".join(ch for ch in unicodedata.normalize("NFKD", category.lower()) if not unicodedata.combining(ch))
    return re.sub(r"[^a-z0-9]+", "-", s).strip("-")


def _loc(vid: str) -> str:
    head, *rest = vid.split(".")
    return f"{CORPUS}:{TEXTS[head][1]}." + ".".join(str(int(x)) for x in rest)


def _skey(loc: str) -> tuple:
    return parse_locus(loc).sort_key


CLOSING_LINES = 12  # a signature must sit in the work's last lines (closing verse / colophon)


def _signature(raw_body: str, name_dev: str, verses: list[dict], words: int = 4) -> dict | None:
    """Where a work names its own author, in its own words (never the e-text header or editorial notes):
    * a spine verse whose Devanāgarī contains the name → {"verse": id, "quote"} (Spanda Kārikā 4.2: vasugupta-)
    * otherwise a closing signature among the pāṭha's last CLOSING_LINES lines → {"verse": None, "quote"}
      (Bhairavastava: 'abhinavaguptaḥ stavam imam akarot', unnumbered in the e-text)
    The quote is ≤ `words` verbatim words of the raw pāṭha starting at the name. Anything else → None."""
    stem = name_dev.strip().removesuffix("ः")
    if not stem or "## पाठः" not in raw_body:
        return None

    def phrase(line: str) -> str | None:
        ws = line.replace("॥", " ").replace("।", " ").split()
        return next((" ".join(ws[i:i + words]) for i, w in enumerate(ws) if w.startswith(stem)), None)

    lines = [ln for ln in raw_body.split("## पाठः", 1)[1].splitlines() if ln.strip()]
    for v in verses:
        dev = v.get("devanagari") or ""
        q = phrase(dev) if stem in dev else None
        if q and any(_norm_text(q) in _norm_text(ln) for ln in lines):  # verse text is grounded in the e-text
            return {"verse": v["id"], "quote": q}
    hits = [ln for ln in lines if stem in ln]
    if len(hits) == 1 and hits[0] in lines[-CLOSING_LINES:]:
        return {"verse": None, "quote": phrase(hits[0])}
    return None


def _templated(field: str, value: str | None) -> bool:
    return bool(value) and bool(TEMPLATE[field].match(nfc(value).strip()))


def run(src: Path, out: Path) -> dict:
    src = Path(src)
    data = src / "src" / "data"
    b = PackBuilder(PACK_ID, out)
    todo = b.todo.append
    pins = read_json(data / "provenance.json")
    texts = {tid: read_json(data / "texts" / f"{stem}.json") for tid, (stem, _, _) in TEXTS.items()}
    onto = {
        k: read_json(data / "ontology" / f"{k}.json")
        for k in ("tattvas", "lexicon", "upayas", "malas", "lineage", "dharanas")
    }
    epath = data / "graph" / "edges.json"
    src_edges = read_json(epath)
    cats = {_cls(c["category"]) for c in onto["lexicon"]} | {"upaya", "mala"}
    core_cls = set(core_ontology()["kinds"]["concept"]["classes"])
    b.ontology = {**ONTOLOGY, "kinds": {**ONTOLOGY["kinds"], "concept": {"classes": sorted(core_cls | cats)}}}

    # ---- sources: licence read from each raw file's own header ------------------------------------------
    sources, text_src, raw_norm, raw_body = [], {}, {}, {}
    for tid, (_, slug, _) in TEXTS.items():
        info = texts[tid]["textInfo"]
        raw = src / "data" / "raw" / f"{tid.lower()}.md"
        body = raw.read_text(encoding="utf-8") if raw.exists() else ""
        raw_norm[tid] = _norm_text(body)
        raw_body[tid] = body
        head = body.split("## पाठः")[0][:4000]
        sha, pin = file_sha(raw), pins.get(tid, {})
        if sha != pin.get("sha256"):
            todo({"kind": "raw-sha256-mismatch", "text": tid, "pinned": pin.get("sha256"), "found": sha})
        notes = [
            ln.strip()
            for ln in head.splitlines()
            if re.match(r"\s*(Encoded by|Input by|Based on|With the commentary|Srinagar|Date)", ln)
        ]
        if "REFERENCE PURPOSES ONLY" in head.upper():
            licence = "GRETIL header: 'for reference purposes only; copyright and terms of usage as for source file'"
        elif PERMISSIVE.search(head):
            licence = PERMISSIVE.search(head)[0]
        else:
            licence = "unknown (no licence statement in the file; sanskrit/raw_etexts collection)"
        sid = f"src:etext-{slug}"
        text_src[tid] = sid
        sources.append(
            {
                "id": sid,
                "role": "primary-text",
                "lang": "sa",
                "title": f"{info['titleIast']}: Sanskrit e-text ({info['provenance']['source']})",
                "url": pin.get("url") or info["provenance"].get("sourceUrl"),
                "licence": licence,
                "redistribute": bool(PERMISSIVE.search(head))
                and "REFERENCE PURPOSES ONLY" not in head.upper(),
                "sha256": sha,
                "notes": "; ".join(notes) or None,
            }
        )
    ship_passages = all(s["redistribute"] for s in sources)

    # ---- verses, spine, template detection --------------------------------------------------------------
    verses: dict[str, tuple[str, dict]] = {}
    for tid, doc in texts.items():
        for v in doc["verses"]:
            verses[v["id"]] = (tid, v)
    const_fields = {
        (tid, f)
        for tid, doc in texts.items()
        for f in (*ARRAYS, "relatedVerses")
        if len(doc["verses"]) >= 5 and len({tuple(v.get(f) or []) for v in doc["verses"]}) == 1
    }
    gloss_tmpl = {vid for vid, (_, v) in verses.items() if _templated("studyGloss", v.get("studyGloss"))}

    units: dict[str, list[int]] = defaultdict(list)
    unit_name: dict[str, str] = {}
    for vid, (tid, v) in verses.items():
        L = parse_locus(_loc(vid))
        units[L.unit].append(int(L.verse))
        unit_name.setdefault(
            L.unit, v["subDivision"] if "." in L.unit else texts[tid]["textInfo"]["titleIast"]
        )
    order = {slug: i for i, (_, slug, _) in enumerate(TEXTS.values())}
    unit_order = sorted(units, key=lambda u: (order[u.split(".")[0]], [int(x) for x in u.split(".")[1:]]))
    sections = []
    for tid, doc in texts.items():
        run_: list = []
        for v in doc["verses"]:
            if run_ and run_[-1][0] == v["subDivision"]:
                run_[-1][2] = v["id"]
            else:
                run_.append([v["subDivision"], v["id"], v["id"]])
        if (
            len(run_) > 1 and len({_loc(r[1]).rsplit(".", 1)[0] for r in run_}) == 1
        ):  # sections inside one unit
            sections += [{"name": n, "kind": "section", "from": _loc(a), "to": _loc(z)} for n, a, z in run_]
    b.spine(
        CORPUS,
        ["text", "section", "verse"],
        [{"path": u, "verses": [str(x) for x in sorted(units[u])], "name": unit_name[u]} for u in unit_order],
        sections=sections,
        books={slug: texts[tid]["textInfo"]["titleIast"] for tid, (_, slug, _) in TEXTS.items()},
    )

    # ---- entity specs (nodes are written only if they end up with ≥1 edge) ------------------------------
    tk: dict[str, dict] = {}  # Trikakosh id → spec (ids are assigned after label disambiguation)
    into: dict[str, str] = {}  # merged Trikakosh id → surviving Trikakosh id

    def add_spec(tk_id: str, kind: str, name: str, **f) -> None:
        main, alts = _strip_paren(name)
        tk[tk_id] = {"kind": kind, "label": main, "name": main, "alts": alts, "src_ids": [tk_id], **f}

    for t in onto["tattvas"]:
        add_spec(
            t["id"],
            "concept",
            t["nameIast"],
            cls="metaphysics",
            sa=t["nameDevanagari"],
            en=t["englishName"],
            desc=t["functionDescription"],
            qual=str(t["number"]),
            props={
                "number": t["number"],
                "order": t["order"],
                "taxonomy": "36 tattvas",
                "cosmicRole": t.get("cosmicRole"),
                "malaOrKancuka": t.get("malaOrKancuka"),
            },
        )
    for u in onto["upayas"]:
        add_spec(
            u["id"],
            "concept",
            u["nameIast"],
            cls="upaya",
            sa=u["nameDevanagari"],
            desc=u["orientation"],
            props={k: u.get(k) for k in ("level", "facultyEmployed", "practicalApproach", "canonicalAnchor")},
        )
    for m in onto["malas"]:
        add_spec(
            m["id"],
            "concept",
            m["nameIast"],
            cls="mala",
            sa=m["nameDevanagari"],
            desc=m["description"],
            props={k: m.get(k) for k in ("manifestation", "dissolutionMethod")},
        )
    dup_key = {match_key(s["label"]): i for i, s in tk.items() if s["cls"] in ("upaya", "mala")}
    for c in onto["lexicon"]:
        main, alts = _strip_paren(c["termIast"])
        target = dup_key.get(match_key(main))
        cprops = {"rootEtymology": c.get("rootEtymology"), "advaitaContrast": c.get("advaitaContrast")}
        if target:  # Concept duplicates an Upāya/Mala node → merge (names become aliases, fields go to props)
            s = tk[target]
            into[c["id"]] = target
            s["src_ids"].append(c["id"])
            s["alts"] += [x for x in (main, *alts) if x != s["label"]]
            s["props"].update(
                {**cprops, "definition": c.get("conciseDefinition"), "lexiconCategory": c["category"]}
            )
            continue
        add_spec(
            c["id"],
            "concept",
            c["termIast"],
            cls=_cls(c["category"]),
            sa=c["termDevanagari"],
            desc=c["conciseDefinition"],
            props=cprops,
        )
    for m in onto["lineage"]:
        add_spec(
            m["id"],
            "person",
            m["nameIast"],
            cls="teacher",
            sa=m["nameDevanagari"],
            props={k: m.get(k) for k in ("century", "lineageRole", "coreWorks")},
        )
    # names that fold to the same search key (Kalā/Kāla Tattva) get a qualifier; the bare name stays an alias
    by_key: dict[str, list[str]] = defaultdict(list)
    for i, s in tk.items():
        by_key[match_key(s["label"])].append(i)
    for ids in by_key.values():
        if len(ids) > 1:
            for i in ids:
                s = tk[i]
                s["alts"].insert(0, s["label"])
                s["label"] = f"{s['label']} ({s.get('qual') or s['cls']})"
    spec: dict[str, dict] = {}
    nid: dict[str, str] = {}  # Trikakosh id → pack id
    for i, s in tk.items():
        pid = f"{PACK_ID}:{s['kind']}/{slugify(s['label'])}"
        if pid in spec:
            raise ValueError(f"slug collision {pid}: {i} vs {spec[pid]['src_ids']}")
        spec[pid] = s
        nid.update(dict.fromkeys(s["src_ids"], pid))
    merged = {nid[t]: [c for c, x in into.items() if x == t] for t in sorted(set(into.values()))}
    for tid, doc in texts.items():
        nid[tid] = f"{PACK_ID}:text/{slugify(doc['textInfo']['titleIast'])}"
    for d in onto["dharanas"]:
        nid[d["id"]] = f"{PACK_ID}:practice/dharana-{d['number']:03d}"

    # label ↔ Devanāgarī consistency (deterministic check; never auto-"fixed")
    for pid, s in spec.items():
        if s.get("sa") and match_key(s["name"]) != match_key(dev_to_iast(s["sa"])):
            s.setdefault("quality", {})["sa"] = (
                f"Devanāgarī reads '{dev_to_iast(s['sa'])}', label '{s['name']}'"
            )
            todo(
                {
                    "kind": "label-devanagari-mismatch",
                    "id": pid,
                    "src_id": s["src_ids"][0],
                    "label": s["name"],
                    "sa": s["sa"],
                    "sa_iast": dev_to_iast(s["sa"]),
                    "note": "typo in label or Devanāgarī; verify",
                }
            )

    # ---- edge candidates: every source of evidence for (s, p, t) ---------------------------------------
    cand: dict[tuple[str, str, str], dict] = {}

    def claim(
        s: str,
        p: str,
        t: str,
        prov: list[dict],
        tag: str,
        why: str,
        templ: str | None = None,
        conf: float = 0.3,
    ) -> None:
        c = cand.setdefault(
            (s, p, t),
            {
                "prov": [],
                "src": set(),
                "curated": False,
                "why": None,
                "twhy": None,
                "method": set(),
                "conf": 1.0,
            },
        )
        c["prov"] += prov
        c["src"].add(tag)
        if templ:
            c["method"].add(templ)
            c["twhy"] = c["twhy"] or why
            c["conf"] = min(c["conf"], conf)
        else:
            c["curated"] = True
            c["why"] = c["why"] or why

    def lbl(x: str) -> str:
        return spec[x]["label"] if x in spec else x

    tmpl_counts: Counter[str] = Counter()
    for vid, (tid, v) in verses.items():
        loc = _loc(vid)
        for field, p in ARRAYS.items():
            for t0 in v.get(field) or []:
                t = nid[t0]
                if (tid, field) in const_fields:
                    scope = f"identical {field} on every {tid} verse"
                elif vid in gloss_tmpl:
                    scope = f"{field} default on a {tid} verse whose gloss is also templated"
                else:
                    scope = None
                if scope:
                    tmpl_counts[f"{tid}.{field}"] += 1
                claim(
                    loc,
                    p,
                    t,
                    [{"locus": loc}],
                    f"verse.{field}",
                    TEMPLATE_WHY.format(scope=scope) if scope else WHY[p].format(t=lbl(t)),
                    templ="template-default" if scope else None,
                )
        for r in v.get("relatedVerses") or []:
            a, z = sorted((loc, _loc(r)), key=_skey)
            if a == z:
                continue
            scope = (
                f"identical relatedVerses on every {tid} verse"
                if (tid, "relatedVerses") in const_fields
                else None
            )
            if scope:
                tmpl_counts[f"{tid}.relatedVerses"] += 1
            claim(
                a,
                "RELATED_TO",
                z,
                [{"locus": a}, {"locus": z}],
                "verse.relatedVerses",
                TEMPLATE_WHY.format(scope=scope) if scope else WHY["RELATED_TO"],
                templ="template-default" if scope else None,
            )
    for key in ("tattvas", "lexicon", "upayas", "malas"):
        for o in onto[key]:
            p = ONTO_ARRAYS[o["kind"]]
            for vv in o.get("mappedVerses") or o.get("linkedVerses") or []:
                loc, t = _loc(vv), nid[o["id"]]
                claim(loc, p, t, [{"locus": loc}], f"{key}.verses", WHY[p].format(t=lbl(t)))

    # dhāraṇās: every link hangs on Trikakosh's formula N → VBT.(N+23) or on a templated "whyItWorks" target
    rationale_n = Counter(d["whyItWorksGraphProof"]["rationale"] for d in onto["dharanas"])
    dh_tmpl: Counter[str] = Counter()
    for d in onto["dharanas"]:
        pid, n = nid[d["id"]], d["number"]
        vloc, proof = _loc(d["verseId"]), d["whyItWorksGraphProof"]
        formula = f"VBT.{n + 23}" == d["verseId"]
        meth = "formula N+23" if formula else "explicit verseId"
        claim(
            pid,
            "GROUNDED_IN",
            vloc,
            [{"locus": vloc}],
            "dharanas.verseId",
            f"Trikakosh maps Dhāraṇā {n} to {d['verseId']} by formula (N+23); verse alignment unverified."
            if formula
            else f"Trikakosh grounds Dhāraṇā {n} in {d['verseId']}.",
            templ=meth if formula else None,
        )
        ploc = _loc(proof["targetVerseId"])
        claim(
            pid,
            "GROUNDED_IN",
            ploc,
            [{"locus": ploc}],
            "dharanas.whyItWorks",
            f"Trikakosh 'why it works' target {proof['targetVerseId']}; its rationale is shared by "
            f"{rationale_n[proof['rationale']]} dhāraṇās (template), needs review.",
            templ="template-default",
        )
        claim(
            pid,
            "USES_UPAYA",
            nid[d["upayaId"]],
            [{"locus": vloc}],
            "dharanas.upayaId",
            f"Upāya inherited from {d['verseId']} via the N+23 formula; needs review.",
            templ=meth,
        )
        q = {}
        desc = d.get("instructionsSummary")
        if _templated("studyGloss", desc):
            q["desc"], desc = "instructionsSummary is the templated verse gloss; dropped", None
            dh_tmpl["instructionsSummary"] += 1
        if rationale_n[proof["rationale"]] > 1:
            q["rationale"] = f"identical rationale on {rationale_n[proof['rationale']]} dhāraṇās; dropped"
            dh_tmpl["rationale"] += 1
        if _templated("contemplativeFocalPoint", d.get("contemplativeFocalPoint")):
            q["contemplativeFocalPoint"] = "template 'Focus on <doorway> in VBT.n'; dropped"
            dh_tmpl["contemplativeFocalPoint"] += 1
        doorway = d.get("doorway")
        if doorway == DEFAULT_DOORWAY:
            q["doorway"], doorway = "default bucket 'body' of the build script; dropped", None
            dh_tmpl["doorway-default"] += 1
        q["level"] = "rule-derived from doorway (breath/sound/space → beginner …); dropped"
        if formula:
            q["verse"] = "dhāraṇā → verse mapping is formula N+23 (unverified)"
            dh_tmpl["formula-N+23"] += 1
        spec[pid] = {
            "kind": "practice",
            "label": f"Dhāraṇā {n}",
            "alts": [],
            "src_ids": [d["id"]],
            "cls": "dharana",
            "desc": desc,
            "quality": q,
            "status": "review",
            "prov": [{"locus": vloc}],
            "props": {"number": n, "doorway": doorway, "verse_by_formula": vloc if formula else None},
        }

    # edges.json: tag what we already projected; lineage/authorship → TODO (no verse can carry them)
    src_spt = set()
    for e in src_edges:
        s0, p, t0 = e["source"], e["type"], e["target"]
        src_spt.add((s0, p, t0))
        head = s0.split(".")[0]
        if head in TEXTS or head == "DHARANA":
            s = _loc(s0) if head in TEXTS else nid[s0]
            t = _loc(t0) if t0.split(".")[0] in TEXTS and "." in t0 else nid[t0]
            if (s, p, t) in cand:
                cand[(s, p, t)]["src"].add("edges.json")
            else:
                claim(
                    s,
                    p,
                    t,
                    [{"locus": s if is_locus(s) else t}],
                    "edges.json",
                    WHY.get(p, "Curated (Trikakosh edges.json).").format(t=lbl(t)),
                )
    linked: dict[str, set[str]] = defaultdict(set)
    for (s, p, t), c in cand.items():
        if c["curated"] and is_locus(s) and not is_locus(t):
            linked[t].add(s)
    attested: list[tuple[str, str, str, str]] = []  # (author, text node, text id, verbatim signature)
    for e in src_edges:
        s0, p, t0 = e["source"], e["type"], e["target"]
        if s0.split(".")[0] in TEXTS or s0.startswith("DHARANA."):
            continue
        s, t = nid[s0], nid[t0]
        if p == "AUTHORED" and t0 in TEXTS:
            sig = _signature(raw_body.get(t0, ""), spec[s].get("sa") or "", texts[t0]["verses"])
            if sig:  # the text's own signature verse names its author → storable, see below
                attested.append((s, t, t0, sig))
                continue
        co = sorted(linked.get(s, set()) & linked.get(t, set()), key=_skey)
        if p == "DISSOLVES_MALA" and co:
            claim(
                s,
                p,
                t,
                [{"locus": x} for x in co[:3]],
                "edges.json",
                f"Trikakosh edges.json ('{e['label']}'): {lbl(s)} dissolves {lbl(t)}. Loci are verses curated "
                "for both nodes, not a verse that states the link.",
                templ="co-linked-verses",
                conf=0.5,
            )
            continue
        note = (
            "no verse is curated for both nodes; needs a verse that states the link"
            if p == "DISSOLVES_MALA"
            else "No verse locus in the source; G5 forbids storing it. Needs a verse/colophon locus, or an "
            "ontology decision allowing bibliographic `cite` provenance for lineage/authorship."
        )
        todo(
            {
                "kind": "editorial-claim-needs-verse",
                "s": s,
                "p": p,
                "t": t,
                "label": e["label"],
                "src_id": e["id"],
                "note": note,
            }
        )
    for m in onto["lineage"]:
        pairs = [(m["id"], g) for g in m.get("guruOf") or []] + [
            (g, m["id"]) for g in m.get("studentOf") or []
        ]
        for a, z in pairs:
            if (a, "GURU_OF", z) in src_spt:
                continue
            missing = [x for x in (a, z) if x not in nid]
            todo(
                {
                    "kind": "dangling-reference" if missing else "editorial-claim-needs-verse",
                    "s": nid.get(a, a),
                    "p": "GURU_OF",
                    "t": nid.get(z, z),
                    "src": f"lineage.json {m['id']}",
                    "note": f"{missing} not defined in lineage.json"
                    if missing
                    else "lineage array only; no verse",
                }
            )

    # ---- write edges --------------------------------------------------------------------------------------
    for (s, p, t), c in cand.items():
        props = {"src": sorted(c["src"])}
        if c["curated"]:
            b.edge(s, p, t, "editorial", c["prov"], why=c["why"], props=props)
        else:
            props["method"] = "; ".join(sorted(c["method"]))
            b.edge(
                s, p, t, "editorial", c["prov"], why=c["twhy"], conf=c["conf"], status="review", props=props
            )
    # authorship that the work states in its own words (see _signature). A named spine verse is cited
    # directly; an unnumbered closing signature gets the work's span + the verbatim words (no locus is
    # invented). Attribution is interpretive, so these stay in review.
    for s, t, tid, sig in attested:
        title = texts[tid]["textInfo"]["titleIast"]
        who = spec[s]["label"]
        if sig["verse"]:
            loc = _loc(sig["verse"])
            prov = {"locus": loc, "quote": sig["quote"]}
            why = f"{title} {loc.split(':', 1)[1].split('.', 1)[1]} names {who} in the work's own words."
        else:
            slug = TEXTS[tid][1]
            us = [u for u in unit_order if u.split(".")[0] == slug]
            first, last = f"{CORPUS}:{us[0]}.{min(units[us[0]])}", f"{CORPUS}:{us[-1]}.{max(units[us[-1]])}"
            prov = {"locus": first, "to": last, "quote": sig["quote"],
                    "cite": f"{title}, GRETIL e-text: the unnumbered closing signature verse"}
            why = f"The {title}'s closing signature verse names {who} as its composer."
        b.edge(s, "AUTHORED", t, "text", [prov], status="review", why=why,
               props={"src": ["edges.json", "e-text signature"], "method": "signature-in-text"})
        spec[s].setdefault("prov", [{k: v for k, v in prov.items() if k != "cite"}])

    # ---- write nodes (only those that carry an edge; texts are orphan_ok) --------------------------------
    touched = {x for e in b.edges.values() for x in (e["s"], e["t"])}
    for pid, s in spec.items():
        if pid not in touched:
            todo(
                {
                    "kind": "node-not-materialised",
                    "id": pid,
                    "src_ids": s["src_ids"],
                    "label": s["label"],
                    "note": "no edge with verse provenance; kept in alias_registry.json only (G3 forbids orphans)",
                }
            )
            continue
        prov = s.get("prov") or [
            {"locus": x}
            for x in sorted(
                {
                    e["s"]
                    for e in b.edges.values()
                    if e["t"] == pid and is_locus(e["s"]) and e["status"] == "auto"
                }
                or {e["s"] for e in b.edges.values() if e["t"] == pid and is_locus(e["s"])},
                key=_skey,
            )[:1]
        ]
        props = {k: v for k, v in (s.get("props") or {}).items() if v not in (None, "", [], {})}
        props["trikakosh_ids"] = s["src_ids"]
        b.node(
            pid,
            s["kind"],
            s["label"],
            basis="editorial",
            prov=prov,
            sa=s.get("sa"),
            en=s.get("en"),
            cls=s.get("cls"),
            desc=s.get("desc"),
            props=props,
            quality=s.get("quality"),
            status=s.get("status"),
        )

    # ---- texts, passages, verse-level repairs ---------------------------------------------------------------
    stats: dict[str, Counter] = defaultdict(Counter)
    for tid, doc in texts.items():
        info, vs = doc["textInfo"], doc["verses"]
        st = stats[tid]
        bs_dev_words, pada_tmpl, speakers = [], [], []
        for v in vs:
            vid, loc = v["id"], _loc(v["id"])
            dev = nfc(re.sub(r"[ \t]+", " ", v["devanagari"]).strip())
            q: dict[str, str] = {}
            ndev = _norm_text(dev)
            if ndev and ndev in raw_norm[tid]:
                q["dev"], dev_ok = "found verbatim in the sha256-pinned raw source", True
                st["dev_exact"] += 1
            else:
                score = round(fuzz.partial_ratio(ndev, raw_norm[tid]))
                kind = "variant" if score >= 90 else "differs"
                q["dev"], dev_ok = (
                    (
                        f"{kind} from raw source (partial_ratio {score}); hand-typed in build script, "
                        "dropped (never ship retyped scripture)"
                    ),
                    False,
                )
                st[f"dev_{kind}"] += 1
                stats["_dev"][f"{kind}:{vid}:{score}"] += 1
            iast = nfc(v.get("iast") or "")
            if _templated("iast", iast) or not iast:
                iast = dev_to_iast(dev)
                q["sa"] = "regenerated-from-devanagari"
                st["iast_regenerated"] += 1
            if not dev_ok:
                dev = iast = None
                q.setdefault("sa", "transliterates the dropped Devanāgarī; dropped")
            en = v.get("studyGloss")
            if _templated("studyGloss", en):
                q["en"], en = "templated gloss; dropped", None
                st["gloss_template"] += 1
            else:
                q["en"] = "study-gloss (original, not a translation)"
            pc = v.get("practicalContext")
            if _templated("practicalContext", pc):
                q["practicalContext"], pc = "templated; dropped", None
                st["context_template"] += 1
            pada = v.get("padaccheda") or []
            if pada and all(x.get("grammaticalRole") in PADA_TEMPLATE_ROLES for x in pada):
                q["padaccheda"], pada = "single placeholder entry per verse; dropped", []
                pada_tmpl.append(loc)
            for x in v.get("padaccheda") or []:
                if DEVA.search(x.get("wordIast") or ""):
                    bs_dev_words.append(f"{loc}:{x['wordIast']}")
            if SPEAKER.search(v["devanagari"]):
                speakers.append(loc)
            reasons = [k for k, val in q.items() if "dropped" in val or "regenerated" in val]
            status = v["provenance"].get("verification_status")
            if status == "verified_canonical" and reasons:
                q["verification_status"] = f"downgraded from 'verified_canonical' ({', '.join(reasons)})"
                st["downgraded"] += 1
            rec = {
                "sa": iast,
                "dev": dev,
                "en": en,
                "gloss": {"padaccheda": pada} if pada else None,
                "quality": q,
                "props": {"trikakosh_id": vid, "subDivision": v.get("subDivision"), "practicalContext": pc},
            }
            st["verses"] += 1
            if ship_passages:
                b.passage(CORPUS, loc, {**rec, "props": {k: x for k, x in rec["props"].items() if x}})
        if pada_tmpl:
            todo(
                {
                    "kind": "padaccheda-missing",
                    "text": tid,
                    "count": len(pada_tmpl),
                    "note": "word-split is one placeholder entry per verse (real only for PH)",
                    "loci": pada_tmpl,
                }
            )
        if bs_dev_words:
            todo(
                {
                    "kind": "padaccheda-wordiast-is-devanagari",
                    "text": tid,
                    "count": len(bs_dev_words),
                    "note": "padaccheda.wordIast holds Devanāgarī, not IAST",
                    "items": bs_dev_words,
                }
            )
        if speakers:
            todo(
                {
                    "kind": "speaker-marker-inside-verse",
                    "text": tid,
                    "loci": speakers,
                    "note": "'… uvāca' speaker tag is part of the verse text; split into a segment/speaker field",
                }
            )
        for field, k in (
            ("iast", "iast_regenerated"),
            ("studyGloss", "gloss_template"),
            ("practicalContext", "context_template"),
        ):
            if st[k]:
                todo(
                    {
                        "kind": f"{field}-template",
                        "text": tid,
                        "count": st[k],
                        "note": "IAST was a placeholder; regenerated with translit.dev_to_iast (needs proofreading: "
                        "word division, sandhi)"
                        if field == "iast"
                        else f"templated {field}; set to null",
                    }
                )
        tq = {}
        if st["downgraded"]:
            tq["verification_status"] = (
                f"downgraded from 'verified_canonical': {st['downgraded']}/{len(vs)} verses "
                "carry templated or unverified content"
            )
            todo(
                {
                    "kind": "verification-status-downgraded",
                    "text": tid,
                    "count": st["downgraded"],
                    "of": len(vs),
                }
            )
        loci = sorted({_loc(v["id"]) for v in vs}, key=_skey)
        b.node(
            nid[tid],
            "text",
            info["titleIast"],
            basis="text",
            prov=[{"locus": loci[0], "to": loci[-1]}],
            sa=info.get("titleDevanagari"),
            cls=TEXTS[tid][2],
            desc=info.get("description"),
            quality=tq,
            props={
                "author": info.get("authorIast"),
                "century": info.get("century"),
                "stage": info.get("stage"),
                "verses": len(vs),
                "trikakosh_ids": [tid],
                "source": text_src[tid],
            },
        )
    devs = sorted(stats.pop("_dev", Counter()), key=lambda x: _skey(_loc(x.split(":")[1])))
    for kind in ("differs", "variant"):
        items = [
            {"locus": _loc(x.split(":")[1]), "partial_ratio": int(x.split(":")[2])}
            for x in devs
            if x.startswith(kind)
        ]
        if items:
            todo(
                {
                    "kind": f"devanagari-{kind}-from-raw",
                    "count": len(items),
                    "items": items,
                    "note": "Trikakosh's build script hand-typed this Devanāgarī; it is not a substring of the pinned "
                    "raw source. Re-extract from the raw file (never retype).",
                }
            )

    # known segmentation defects (checked against the data, not assumed)
    vbt = {v["id"]: v for v in texts["VBT"]["verses"]}
    if "श्रीभैरव उवाच" in vbt.get("VBT.24", {}).get("devanagari", ""):
        todo(
            {
                "kind": "segmentation",
                "locus": f"{CORPUS}:vbt.24",
                "note": "VBT.24 merges the tail of the Devī's question (end of 23), 'śrībhairava uvāca' and verse 24",
            }
        )
    raw_vbt = (src / "data" / "raw" / "vbt.md").read_text(encoding="utf-8")
    if raw_vbt.count("१५५") >= 2:
        todo(
            {
                "kind": "segmentation",
                "locus": f"{CORPUS}:vbt.155",
                "note": "the raw source numbers two verses '155'; Trikakosh merged them into one VBT.155",
            }
        )
    if "VBT.163" not in vbt and "१६३" in raw_vbt:
        todo(
            {
                "kind": "missing-verse",
                "locus": "ks:vbt.163 (not in spine)",
                "note": "raw source has a verse numbered 163; Trikakosh dropped it. Not invented here: add after "
                "re-segmenting the raw text",
            }
        )

    # dhāraṇā summary
    for k, n in sorted(dh_tmpl.items()):
        todo(
            {
                "kind": f"dharana-{k}",
                "count": n,
                "of": len(onto["dharanas"]),
                "note": {
                    "rationale": "all 'why it works' rationales are identical; dropped (GROUNDED_IN to the "
                    "proof verse stored as review)",
                    "formula-N+23": "Dhāraṇā N ↔ VBT.(N+23) by formula; GROUNDED_IN/USES_UPAYA stored as review",
                }.get(k, "templated field; dropped"),
            }
        )
    for k, n in sorted(tmpl_counts.items()):
        todo(
            {
                "kind": "template-array-edges",
                "field": k,
                "count": n,
                "note": "inline-array entries filled by a build-script default; their edges are conf 0.3 / status "
                "review unless another curated source (edges.json is not one) states the same link",
            }
        )

    # free-text works that should become text nodes
    known = {match_key(_strip_paren(t["textInfo"]["titleIast"])[0]) for t in texts.values()}
    known |= {match_key("Spanda Sūtras / Kārikās"), match_key("Śiva Sūtras")}
    works: dict[str, set[str]] = defaultdict(set)
    for m in onto["lineage"]:
        for w in m.get("coreWorks") or []:
            main = _strip_paren(w)[0]
            if match_key(main) not in known and len(main.split()) <= 3:  # longer entries are descriptions
                works[main].add(m["id"])
    for u in onto["upayas"]:
        for w in list(works):
            if w in (u.get("canonicalAnchor") or ""):
                works[w].add(f"{u['id']}.canonicalAnchor")
    for e in src_edges:
        for w in list(works):
            if w in e.get("label", ""):
                works[w].add(e["id"])
    for w, refs in sorted(works.items()):
        todo(
            {
                "kind": "free-text-work-needs-text-node",
                "work": w,
                "mentioned_by": sorted(refs),
                "note": "work named only in free text (coreWorks/canonicalAnchor/edge label); make it a text node "
                "when a corpus or bibliographic cite exists",
            }
        )
    if not ship_passages:
        todo(
            {
                "kind": "passages-withheld",
                "sources": [s["id"] for s in sources if not s["redistribute"]],
                "note": "primary-text sources are not redistributable (GRETIL 'reference purposes only' / no licence); "
                "Devanāgarī, regenerated IAST and study glosses are not committed (G10). Clear the licence or "
                "switch to a redistributable edition to ship them.",
            }
        )

    # ---- alias registry --------------------------------------------------------------------------------------
    owners: dict[str, set[str]] = defaultdict(set)
    reg = {pid: s for pid, s in spec.items() if s["kind"] != "practice"}
    for pid, s in reg.items():
        for x in (s["label"], *s["alts"]):
            owners[match_key(x)].add(pid)
    # short names used in Trikakosh's own edge labels ("Guru of Kallaṭa") for masters
    for e in src_edges:
        m = re.match(r"^Guru of (.+)$", e.get("label", ""))
        pid = nid.get(e["target"])
        if m and pid in reg and match_key(m[1]) != match_key(reg[pid]["label"]):
            reg[pid]["alts"].append(m[1])
            owners[match_key(m[1])].add(pid)
    for pid, s in reg.items():
        als = [
            {"a": x, "t": "name", **({"ambiguous": True} if len(owners[match_key(x)]) > 1 else {})}
            for x in dict.fromkeys(s["alts"])
        ]
        note = (
            None
            if pid in b.nodes
            else "not materialised as a node (no verse-cited edge); see TODO_REPAIR.json"
        )
        b.alias_entity(
            pid, s["label"], s["kind"], als, sa=s.get("sa"), en=s.get("en"), cls=s.get("cls"), note=note
        )
    for tid, doc in texts.items():
        info = doc["textInfo"]
        b.alias_entity(
            nid[tid], info["titleIast"], "text", [], sa=info.get("titleDevanagari"), cls=TEXTS[tid][2]
        )

    # ---- manifest --------------------------------------------------------------------------------------------
    n_v = {tid: len(doc["verses"]) for tid, doc in texts.items()}
    pc = Counter(e["p"] for e in b.edges.values())
    review = sum(1 for e in b.edges.values() if e["status"] == "review")
    b.manifest = {
        "contract": "visvarupa.pack/1",
        "id": PACK_ID,
        "slug": DEFAULT_SLUG,
        "version": "0.1.0",
        "title": {"en": "Kashmir Śaivism (Trika)", "iast": "trika", "sa": "त्रिक"},
        "tradition": "kashmir-shaivism",
        "thesis": "Consciousness is free and can recognise itself: five Trika texts, read in Trika's own "
        "order, link philosophy, verbatim Sanskrit and Bhairava contemplation.",
        "corpora": [
            {
                "id": CORPUS,
                "title": "Trika core texts (PH, SS, SK, VBT, BS)",
                "edition": "GRETIL / sanskrit raw_etexts e-texts as segmented by Trikakosh (sha256-pinned)",
                "levels": ["text", "section", "verse"],
                "structure": f"corpus/{CORPUS}.structure.json",
                "passages": f"corpus/{CORPUS}/" if ship_passages else None,
                "sources": [*text_src.values(), "src:trikakosh"],
            }
        ],
        "sources": [
            *sources,
            {
                "id": "src:trikakosh",
                "role": "adapter-source",
                "lang": "en",
                "title": "Trikakosh (KashmiriSaivismKG): curated ontology, verse mappings, dhāraṇās, study glosses",
                "url": "local:D:/KashmiriSaivismKG",
                "licence": "MIT (relicensed by owner for Viśvarūpa)",
                "redistribute": True,
                "commit": git_commit(src),
                "sha256": file_sha(epath),
                "notes": "sha256 is of src/data/graph/edges.json; texts/*.json and ontology/*.json are read too",
            },
        ],
        "ontology": "ontology.json",
        "licence": {
            "graph": "CC-BY-4.0",
            "text": "not redistributed (GRETIL 'reference purposes only' / unknown); loci only"
            if not ship_passages
            else "see sources",
        },
        "coverage": {
            "verses": {
                **n_v,
                "total": sum(n_v.values()),
                "note": "VBT.163 exists in the raw source but not in Trikakosh: not invented",
            },
            "passages": "committed" if ship_passages else "withheld (primary sources redistribute:false)",
            "devanagari": {
                tid: {k[4:]: n for k, n in st.items() if k.startswith("dev_")} for tid, st in stats.items()
            },
            "iast_regenerated_from_devanagari": {
                tid: st["iast_regenerated"] for tid, st in stats.items() if st["iast_regenerated"]
            },
            "glosses_templated_dropped": {
                tid: st["gloss_template"] for tid, st in stats.items() if st["gloss_template"]
            },
            "practical_context_templated_dropped": {
                tid: st["context_template"] for tid, st in stats.items() if st["context_template"]
            },
            "padaccheda": "real only for PH; placeholder for SS/SK/VBT/BS (dropped)",
            "dharanas": {"count": len(onto["dharanas"]), **dict(dh_tmpl)},
            "template_array_entries": dict(tmpl_counts),
            "edges": {"total": len(b.edges), "review": review, "by_predicate": dict(sorted(pc.items()))},
            "merged_concepts": {k: v for k, v in sorted(merged.items())},
            "not_materialised": f"{len(onto['lineage'])} masters and their lineage/authorship edges (no verse "
            "provenance); Tantrāloka and other works named only in free text",
            "translations": "none; studyGloss is the owner's original English (ships with passages only)",
        },
        "ui": {"accent": "#8F242B", "default_view": "focus", "featured": [nid["CONCEPT.SPANDA"]]},
        "maintainers": [],
    }
    res = b.write(
        edge_shard=lambda e: (
            "cross-refs"
            if e["p"] == "RELATED_TO"
            else "verse-links"
            if is_locus(e["s"])
            else "dharanas"
            if e["s"].startswith(f"{PACK_ID}:practice/")
            else "doctrine"
        )
    )
    orig_touched = {x for s, _, t in src_spt for x in (s, t)}
    orig_orphans = [
        x for x in (*verses, *texts, *(o["id"] for k in onto.values() for o in k)) if x not in orig_touched
    ]
    res.update(
        {
            "edges_source": len(src_edges),
            "edges_written": len(b.edges),
            "edges_review": review,
            "by_predicate": dict(sorted(pc.items())),
            "nodes_by_kind": dict(Counter(n["kind"] for n in b.nodes.values())),
            "orphans_in_source": len(orig_orphans),
            "orphans_still_edgeless": [
                x for x in orig_orphans if not (nid.get(x) in touched or (x in verses and _loc(x) in touched))
            ],
            "orphans_resolved": sum(
                1 for x in orig_orphans if (nid.get(x) in touched) or (x in verses and _loc(x) in touched)
            ),
            "merged": {k: v for k, v in merged.items()},
            "passages_shipped": ship_passages,
            "todo_by_kind": dict(Counter(t["kind"] for t in b.todo)),
        }
    )
    return res
