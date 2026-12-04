"""VedaGraph (D:\\VedaGraph, read-only) → packs/vedas  (pack id `veda`; corpora `rv`, `av`, `yv`).

Inputs (canonical JSONL builds first; never the Neo4j .dump):
  data/canonical/<work>/passages.jsonl                    mantra spine (MANTRA rows, status CANONICAL)
  data/knowledge/<veda>_deterministic_v1/knowledge_assertions.jsonl   Anukramaṇī HAS_RISHI / HAS_DEVATA / HAS_CHANDAS
  data/knowledge/rigveda_deterministic_v1/entities_*.jsonl          RV ṛṣi / devatā / chandas registries
  data/domain/vedagraph_domain_v2/devata_taxonomy_resolved.jsonl     devatā structure (INDIVIDUAL, PAIR, …)
  data/enrichment/vedagraph_enrichment_v1/concepts.jsonl + concept_assertions.jsonl   ABOUT_CONCEPT
  data/staging/samaveda_music_002_final/backup/{nodes,relationships}.jsonl  LOGICAL JSONL export of the live graph;
      streamed ONLY for MENTIONS_DEVATA, which has no canonical build (it is computed at graph-load time).

Mapping
  VG:RV:SAK:M01:S001:V001 → rv:1.1.1 · VG:AV:SAU:K01:S001:V001 → av:1.1.1 · VG:YV:VSM:A02:V003 → yv:2.3
  Rishi → person/rishi · Chandas → meter (pack kind) · AV devatā descriptor → ascription (pack kind; NOT a deity)
  Devata → by VedaGraph's curated `structure`: INDIVIDUAL → person deva|devi (a few addressed objects → object,
      animals → person animal|bird), HUMAN → person human, PAIR/GROUP → group devata-pair|devata-group,
      ABSTRACT → concept devata-abstraction, PATRON_PRAISE → concept danastuti.
  Concept lexicon → concept (class = VedaGraph node_type).
  Anukramaṇī edges: basis text (SOURCE_EXPLICIT, TIER_A, PER_PASSAGE) or derived (SOURCE_DERIVED_SCOPE, TIER_B,
      CONTAINER_INHERITED); prov = the mantra. MENTIONS_DEVATA: DEITY_CERTAIN|PROBABLE only. ABOUT_CONCEPT: only
      Sanskrit-grounded methods (translation-only rows retired, as VedaGraph itself does).
No passages are committed: the RV text (GRETIL/VedaWeb Aufrecht) is CC BY-NC-SA and the translations are Western.
"""

from __future__ import annotations

import re
from collections import Counter, defaultdict
from pathlib import Path

import orjson

from ..ids import parse_locus
from ..translit import dev_to_iast, iast_to_dev, match_key, slugify
from ..util import log, nfc, read_json, read_jsonl
from .common import PackBuilder, file_sha, git_commit

DEFAULT_SRC = r"D:\VedaGraph"
DEFAULT_SLUG = "vedas"
PACK_ID = "veda"

CORPORA = {  # corpus → (VedaGraph veda code, canonical dir, levels, book word)
    "rv": ("RV", "rigveda_full_v1", ["mandala", "sukta", "rc"], "Maṇḍala"),
    "av": ("AV", "atharvaveda_saunaka_digital_working_v1", ["kanda", "sukta", "mantra"], "Kāṇḍa"),
    "yv": ("YV", "yajurveda_vsm_v1", ["adhyaya", "mantra"], "Adhyāya"),
}
VEDA_CORPUS = {v[0]: c for c, v in CORPORA.items()}
KNOWLEDGE = {"rv": "rigveda_deterministic_v1", "av": "atharvaveda_deterministic_v1", "yv": "yajurveda_deterministic_v1"}
EXPORT_DIR = "data/staging/samaveda_music_002_final/backup"
SRC_OF = {"WSC2023": "src:wsc2023-anukramani", "WIKISOURCE_WHITNEY_AV": "src:whitney-av-anukramani",
          "WIKISOURCE_SA": "src:wikisource-sa-vsm-rsisuci"}

# ---- devatā classification (VedaGraph `structure` + a small, documented adapter override list) -------
DEVI = {"ADITIH", "ARANYANI", "PRTHIVI", "RAKA", "RATRIH", "SARAMA", "SARANYUH", "SARASVATI", "SASARPARI-VAK",
        "SAVITRI-SURYA", "SINIVALI", "SITA", "USAH", "VAK", "YAMI"}
OVERRIDE = {  # INDIVIDUAL/UNSPECIFIED devatās that are addressed objects, animals or a non-divine role
    "DHANUH": ("object", "bow"), "JYA": ("object", "bow"), "ISUDHIH": ("object", "weapon"),
    "HASTAGHNAH": ("object", "other"), "DUNDUBHIH": ("object", "other"), "PRATODAH": ("object", "other"),
    "RATHAH": ("object", "chariot"), "VARMA": ("object", "garment"), "ULUKHALAM": ("object", "vessel"),
    "YUPAH": ("object", "other"), "BARHIH": ("object", "plant"),
    "ASHVAH": ("person", "animal"), "GAUH": ("person", "animal"), "SUNAH": ("person", "animal"),
    "SAKUNTAH": ("person", "bird"), "SYENAH": ("person", "bird"),
    "URVASI": ("person", "apsaras"), "RATHAGOPAH": ("person", "human"),
}
STRUCTURE = {"INDIVIDUAL": ("person", "deva"), "UNSPECIFIED": ("person", "other"), "HUMAN": ("person", "human"),
             "PAIR": ("group", "devata-pair"), "GROUP": ("group", "devata-group"),
             "ABSTRACT": ("concept", "devata-abstraction"), "PATRON_PRAISE": ("concept", "danastuti")}
# label-collision priority (lower keeps the plain label) and qualifier used otherwise
ROLE = {"devata": (0, None), "concept": (1, None), "rishi-rv": (2, "ṛṣi"), "rishi-av": (3, "ṛṣi, AV"),
        "rishi-yv": (4, "ṛṣi, VS"), "meter": (5, "metre"), "ascription": (6, "AV ascription")}
AV_RISHI_APPARATUS = re.compile(r"\d|\betc\b|\bas above\b|\(\?.*\?\)")  # cross-refs / verse splits, not names
UNCERTAIN = re.compile(r"\s*(\(\?\)|⌊\?⌋)")  # Whitney's doubt marks → edge props.uncertain
PARTICLES = {"ca", "vā", "uta", "iti"}

ONTOLOGY = {
    "extends": "core",
    "kinds": {
        "meter": {"notes": "Chandas named by a traditional index (RV Sarvānukramaṇī via WSC2023; AV Bṛhatsarvānukramaṇī "
                           "as printed by Whitney). Labels are the indices' own strings; identical names are merged."},
        "ascription": {"notes": "AV Anukramaṇī deity DESCRIPTOR (e.g. āgneya 'belonging to Agni', mantroktadevatya). "
                                "Never a deity and never unioned with devatā entities."},
    },
    "predicates": {
        "HAS_RISHI": {"domain": ["verse"], "range": ["person"], "group": "textual",
                      "notes": "A traditional index names this ṛṣi as the seer of the mantra."},
        "HAS_DEVATA": {"domain": ["verse"], "range": ["person", "group", "concept", "object"], "group": "textual",
                       "notes": "The RV Sarvānukramaṇī ascribes the mantra to this devatā (addressee/subject)."},
        "HAS_CHANDAS": {"domain": ["verse"], "range": ["meter"], "group": "structure",
                        "notes": "A traditional index states the mantra's metre."},
        "HAS_DEVATA_ASCRIPTION": {"domain": ["verse"], "range": ["ascription"], "group": "textual",
                                  "notes": "The AV index ascribes the hymn with a deity descriptor (hymn-wide)."},
        "MENTIONS_DEVATA": {"domain": ["verse"], "range": ["person", "group", "concept", "object"],
                            "group": "lexical", "style": "dashed", "derived_ok": True,
                            "notes": "The mantra names this devatā in its own Sanskrit (VedaGraph theonym layer; "
                                     "referent DEITY_CERTAIN or DEITY_PROBABLE only). Not a dedication."},
        "ABOUT_CONCEPT": {"domain": ["verse"], "range": ["concept"], "group": "lexical", "style": "dashed",
                          "derived_ok": True,
                          "notes": "One of ≤4 lexicon concepts the mantra names on Sanskrit evidence (alias match)."},
    },
}


# ------------------------------------------------------------------------------------------------ helpers
def _locus(key: str) -> str | None:
    """VG canonical key → unpadded locus, or None for works not imported (SV) / non-mantra keys."""
    p = key.split(":")
    if len(p) < 5 or p[0] != "VG" or p[1] not in VEDA_CORPUS:
        return None
    c = VEDA_CORPUS[p[1]]
    nums = p[3:]
    if len(nums) != len(CORPORA[c][2]) or not all(x[:1].isalpha() and x[1:].isdigit() for x in nums):
        return None
    return f"{c}:{'.'.join(str(int(x[1:])) for x in nums)}"


def _cap(s: str, hyphen: bool = False) -> str:
    parts = re.split(r"([ \-])" if hyphen else r"( )", s)
    return "".join(x[:1].upper() + x[1:] if x[:1].isalpha() and (i == 0 or x not in PARTICLES) else x
                   for i, x in enumerate(parts))


def _whitney(s: str) -> str:
    """Whitney/Lanman AV transliteration (as OCR'd on Wikisource) → IAST: ç→ś, āi/āu→ai/au, n̄→ṅ, stray quotes."""
    s = nfc(s)
    s = re.sub(r"\s*[”“’‘\"]\s*", "", s)
    for a, b in (("ç", "ś"), ("Ç", "Ś"), ("n̄", "ṅ"), ("N̄", "Ṅ"), ("n̈", "ṅ"), ("ṁ", "ṃ"),
                 ("āi", "ai"), ("āu", "au"), ("Āi", "Ai"), ("Āu", "Au")):
        s = s.replace(a, b)
    s = re.sub(r"[\s.\-–,;:]+$", "", s)
    s = re.sub(r"\(\s+", "(", re.sub(r"\s+\)", ")", s))
    return re.sub(r"\s+", " ", s).strip()


def _fold_visarga(s: str) -> str:
    return s.removesuffix("ḥ")


def _yv_label(dev: str) -> str:
    s = _fold_visarga(dev_to_iast(dev.strip()))
    s = re.sub(r"\s+\)", ")", re.sub(r"\s*\(", " (", s)).strip()
    head, sep, tail = s.partition(" (")
    return _cap(head) + sep + tail  # capitalise the name, not the index's parenthetical gloss


def _first(locs) -> str:
    rank = {c: i for i, c in enumerate(CORPORA)}  # rv, then av, then yv
    return min(locs, key=lambda x: (rank[parse_locus(x).corpus], parse_locus(x).sort_key))


def _slug(label: str) -> str:
    """slugify the Sanskrit name; ASCII (English / key-tail) qualifiers are only lower-cased, so the c→ch
    readable fold of translit.slugify never turns 'sacred' into 'sachred'."""
    quals = re.findall(r"\(([^()]*)\)", label)
    out = [slugify(re.sub(r"\s*\([^()]*\)", "", label))]
    out += [slugify(q) if not q.isascii() else re.sub(r"[^a-z0-9]+", "-", q.lower()).strip("-") for q in quals]
    return re.sub(r"-{2,}", "-", "-".join(x for x in out if x)).strip("-") or "x"


class Ent:
    __slots__ = ("aliases", "cls", "desc", "en", "id", "kind", "label", "props", "role", "sa", "vg")

    def __init__(self, vg, role, kind, cls, label, en=None, sa=None, desc=None, props=None):
        self.vg, self.role, self.kind, self.cls, self.label = vg, role, kind, cls, nfc(label)
        self.en, self.sa, self.desc, self.props = en, sa, desc, props or {}
        self.aliases: list[dict] = []
        self.id = ""

    def alias(self, a: str | None, t: str = "translit", lang: str = "sa") -> None:
        a = nfc(a or "").strip()
        if a and match_key(a) and all(x["a"] != a for x in self.aliases):
            self.aliases.append({"a": a, "t": t, "lang": lang})


# ------------------------------------------------------------------------------------------------ run
def run(src: Path, out: Path) -> dict:
    src = Path(src)
    D = src / "data"
    b = PackBuilder(PACK_ID, out)
    b.ontology = orjson.loads(orjson.dumps(ONTOLOGY))
    from ..gates import core_ontology

    core = core_ontology()["kinds"]
    stats: dict = {"edges_in": Counter(), "edges_kept": Counter()}
    quarantine_runtime: dict[str, Counter] = defaultdict(Counter)

    # ---- spine ------------------------------------------------------------------------------------
    units: dict[str, dict[str, list[int]]] = {c: defaultdict(list) for c in CORPORA}
    for c, (_, d, _, _) in CORPORA.items():
        for r in read_jsonl(D / "canonical" / d / "passages.jsonl"):
            if r.get("entity_type") == "MANTRA" and r.get("status") == "CANONICAL":
                loc = _locus(r["canonical_key"])
                if loc:
                    L = parse_locus(loc)
                    units[c][L.unit].append(int(L.verse))
    spine: set[str] = set()
    for c, (_, _, levels, book) in CORPORA.items():
        us = []
        for path in sorted(units[c], key=lambda u: tuple(int(x) for x in u.split("."))):
            vs = sorted(set(units[c][path]))
            spine.update(f"{c}:{path}.{v}" for v in vs)
            if vs == list(range(1, len(vs) + 1)):
                us.append({"path": path, "n": len(vs)})
            else:
                us.append({"path": path, "verses": [str(v) for v in vs]})
                b.todo.append({"kind": "spine-gap", "corpus": c, "unit": path,
                               "missing": sorted(set(range(1, max(vs) + 1)) - set(vs)),
                               "reason": "canonical build mints no key for these verse numbers"})
        books = sorted({u["path"].split(".")[0] for u in us}, key=int)
        b.spine(c, levels, us, books={k: f"{book} {k}" for k in books} if len(levels) > 2 else {})
    stats["spine"] = {c: sum(len(set(v)) for v in units[c].values()) for c in CORPORA}

    # ---- entity registries ----------------------------------------------------------------------------
    ents: dict[str, Ent] = {}  # VG key → Ent (meters: group key)
    kd = D / "knowledge" / KNOWLEDGE["rv"]
    for r in read_jsonl(kd / "entities_rishis.jsonl"):
        e = Ent(r["entity_key"], "rishi-rv", "person", "rishi", _cap(r["preferred_label_iast"], True),
                sa=iast_to_dev(r["preferred_label_iast"]), props={"vg_key": r["entity_key"], "index": "RV"})
        for x in [r["preferred_label_iast"], *r.get("source_labels", [])]:
            e.alias(x)
        for a in r.get("aliases", []):
            e.alias(a.get("alias"))
        e.alias(r["canonical_urn"].rsplit(":", 1)[-1].replace("-", " "))
        ents[e.vg] = e
    tax = {r["entity_key"]: r for r in read_jsonl(D / "domain/vedagraph_domain_v2/devata_taxonomy_resolved.jsonl")}
    for r in read_jsonl(kd / "entities_devatas.jsonl"):
        k = r["entity_key"]
        t = tax.get(k, {})
        st = t.get("structure", "INDIVIDUAL")
        kind, cls = STRUCTURE.get(st, ("person", "deva"))
        short = k.split(":", 2)[2]
        if st == "INDIVIDUAL" and short in DEVI:
            cls = "devi"
        kind, cls = OVERRIDE.get(short, (kind, cls))
        base = t.get("label_iast") or r["preferred_label_iast"]
        if st in ("PAIR", "GROUP"):
            base = r["preferred_label_iast"]
        label = base if kind == "concept" else _cap(base, hyphen=kind == "group")
        e = Ent(k, "devata", kind, cls, label, en=t.get("label_en"), sa=iast_to_dev(base),
                desc=t.get("short_description"),
                props={"vg_key": k, "vg_structure": st, "anukramani_label": r["preferred_label_iast"]})
        for x in [r["preferred_label_iast"], *r.get("source_labels", []), *t.get("aliases_iast", [])]:
            e.alias(x, "name")
        e.alias(r["canonical_urn"].rsplit(":", 1)[-1].replace("-", " "))
        if t.get("label_en"):
            e.alias(t["label_en"], "translit", "en")
        ents[k] = e

    meter_of: dict[str, str] = {}  # VG chandas key → meter group key (match_key of label)

    def meter(vgk: str, label: str, index: str, raw: list[str]) -> None:
        g = "METER:" + match_key(label)
        meter_of[vgk] = g
        e = ents.get(g)
        if e is None:
            e = ents[g] = Ent(g, "meter", "meter", None, label, sa=iast_to_dev(label),
                              props={"vg_keys": [], "index": []})
        e.props["vg_keys"].append(vgk)
        if index not in e.props["index"]:
            e.props["index"].append(index)
        for x in raw:
            e.alias(x)

    for r in read_jsonl(kd / "entities_chandas.jsonl"):
        meter(r["entity_key"], _fold_visarga(r["preferred_label_iast"]), "RV",
              [r["preferred_label_iast"], *r.get("source_labels", []), *(a["alias"] for a in r.get("aliases", []))])

    # ---- Anukramaṇī assertions ---------------------------------------------------------------------------
    # agg[(locus, pred, vgkey)] = best record (explicit beats derived)
    agg: dict[tuple, dict] = {}
    labels: dict[tuple[str, str], Counter] = defaultdict(Counter)  # (corpus, vgkey) → source label counts
    uncertain: dict[tuple, bool] = {}
    unproj: list[dict] = []
    apparatus: Counter = Counter()
    for c in CORPORA:
        for r in read_jsonl(D / "knowledge" / KNOWLEDGE[c] / "knowledge_assertions.jsonl"):
            pred, ok = r["predicate"], r["object_key"]
            stats["edges_in"][pred] += 1
            if r.get("subject_entity_type") == "HYMN":
                # hymn-scope rows are already projected onto every mantra, except a few MANTRA_RANGE rows
                unproj.append(r)
                continue
            loc = _locus(r["subject_key"])
            if not loc or loc not in spine:
                quarantine_runtime["anukramani_unresolved_locus"][pred] += 1
                continue
            raw = r.get("source_label") or ""
            labels[(c, ok)][raw] += 1
            if c == "av" and pred == "HAS_RISHI" and AV_RISHI_APPARATUS.search(raw):
                apparatus[(ok, raw)] += 1
                continue
            explicit = r["provenance_class"] == "SOURCE_EXPLICIT"
            rec = {"basis": "text" if explicit else "derived", "scope_origin": r["scope_origin"],
                   "attribution_precision": "PER_PASSAGE" if explicit else "CONTAINER_INHERITED",
                   "provenance_class": r["provenance_class"], "tier": "TIER_A" if explicit else "TIER_B",
                   "source_id": SRC_OF.get(r["source_id"], r["source_id"])}
            if pred == "HAS_DEVATA_ASCRIPTION":  # AV descriptor ascriptions are hymn-wide by construction
                rec.update(basis="derived", attribution_precision="CONTAINER_INHERITED", tier="TIER_B")
            key = (loc, pred, ok)
            unc = bool(UNCERTAIN.search(raw))
            uncertain[key] = uncertain.get(key, True) and unc
            cur = agg.get(key)
            if cur is None or (rec["basis"] == "text" and cur["basis"] != "text"):
                agg[key] = rec
    mset = {(k[0].rsplit(".", 1)[0], k[1], k[2]) for k in agg}
    for r in unproj:
        if r["predicate"] == "HAS_RISHI" and AV_RISHI_APPARATUS.search(r.get("source_label") or ""):
            continue  # already reported as av-rishi-apparatus-label
        hyl = _locus(r["subject_key"] + ":V001")
        hy = hyl.rsplit(".", 1)[0] if hyl else None
        if (hy, r["predicate"], r["object_key"]) not in mset:
            b.todo.append({"kind": "av-hymn-range-unprojected", "hymn": hy, "p": r["predicate"],
                           "value": r["source_label"], "locator": r.get("source_locator"),
                           "reason": "MANTRA_RANGE row resolved only to the hymn; the verse range is not projected"})
    for (vgk, raw), n in sorted(apparatus.items()):
        b.todo.append({"kind": "av-rishi-apparatus-label", "vg_key": vgk, "value": raw, "mantra_rows": n,
                       "reason": "index cross-reference / per-verse split parsed as one ṛṣi name; edges withheld"})

    # AV / YV entities from the assertion labels (their registries are YAML; labels are the indices' own strings)
    for (c, vgk), cnt in sorted(labels.items()):
        if vgk in ents or vgk in meter_of:
            continue
        raws = [x for x, _ in sorted(cnt.items(), key=lambda kv: (-kv[1], kv[0]))]
        if vgk.startswith("VG:CHANDAS:"):
            lab = _whitney(_fold_visarga(raws[0])) if c == "av" else _fold_visarga(raws[0])
            meter(vgk, _fold_visarga(lab), c.upper(), [*raws, *(_whitney(x) for x in raws)])
        elif vgk.startswith("VG:RISHI:"):
            if c == "yv":
                lab = _yv_label(raws[0])
                e = Ent(vgk, "rishi-yv", "person", "rishi", lab, sa=raws[0].strip().removesuffix("ः"),
                        props={"vg_key": vgk, "index": "VS"})
                for x in raws:
                    e.alias(dev_to_iast(x))
            else:
                lab = _fold_visarga(_whitney(UNCERTAIN.sub("", raws[0])))
                e = Ent(vgk, "rishi-av", "person", "rishi", lab[:1].upper() + lab[1:],
                        props={"vg_key": vgk, "index": "AV"})
                for x in raws:
                    e.alias(x)
            ents[vgk] = e
        elif vgk.startswith("VG:ASCRIPTION:"):
            e = Ent(vgk, "ascription", "ascription", None, _whitney(raws[0]), props={"vg_key": vgk})
            for x in raws:
                e.alias(x)
            ents[vgk] = e

    # AV ṛṣi entities whose only difference is Whitney's "(?)" or trailing OCR punctuation → one entity
    av_by_key: dict[str, str] = {}
    for vgk in sorted(k for k, e in ents.items() if e.role == "rishi-av"):
        mk = match_key(ents[vgk].label)
        if mk in av_by_key:
            keep = ents[av_by_key[mk]]
            for a in ents[vgk].aliases:
                keep.alias(a["a"])
            keep.props.setdefault("vg_keys_merged", []).append(vgk)
            ents[vgk] = keep
        else:
            av_by_key[mk] = vgk

    # ---- ABOUT_CONCEPT (canonical enrichment; Sanskrit-grounded methods only) --------------------------
    concepts = {r["concept_id"]: r for r in read_jsonl(D / "enrichment/vedagraph_enrichment_v1/concepts.jsonl")}
    for k, r in concepts.items():
        cls = r["node_type"].lower().replace("_", "-")
        e = Ent(k, "concept", "concept", cls, r["preferred_label_sa"], en=r.get("preferred_label_en"),
                sa=iast_to_dev(r["preferred_label_sa"]), desc=r.get("definition"), props={"vg_key": k})
        for x in r.get("aliases_sa", []):
            e.alias(x, "name")
        for x in [r.get("preferred_label_en"), *r.get("aliases_en", [])]:
            e.alias(x, "translit", "en")
        ents[k] = e
    about: dict[tuple, dict] = {}
    for r in read_jsonl(D / "enrichment/vedagraph_enrichment_v1/concept_assertions.jsonl"):
        stats["edges_in"]["ABOUT_CONCEPT"] += 1
        m = r["method"]
        if "sanskrit" not in m:
            quarantine_runtime["about_concept_translation_only"][r["veda"]] += 1
            continue
        loc = _locus(r["passage_key"])
        if not loc or loc not in spine:
            quarantine_runtime["about_concept_corpus_not_imported"][r["veda"]] += 1
            continue
        sa_forms = set(concepts.get(r["concept_id"], {}).get("aliases_sa", []))
        notes = (r.get("notes") or "").split(":", 1)[-1]
        forms = sorted({x.strip() for x in notes.split(",") if x.strip() in sa_forms})
        about[(loc, "ABOUT_CONCEPT", r["concept_id"])] = {
            "basis": "derived", "tier": "TIER_B", "method": m, "attribution_precision": "TEXTUAL_MENTION",
            "forms": forms or None}

    # ---- MENTIONS_DEVATA (logical export; no canonical build exists) ------------------------------------
    exp = src / EXPORT_DIR
    ment_raw: list[tuple[int, int, dict]] = []
    with open(exp / "relationships.jsonl", "rb") as fh:
        for line in fh:
            if b'"MENTIONS_DEVATA"' not in line:
                continue
            r = orjson.loads(line)
            if r.get("type") == "MENTIONS_DEVATA":
                ment_raw.append((r["start"], r["end"], r["props"]))
    need = {s for s, _, _ in ment_raw} | {t for _, t, _ in ment_raw}
    key_of: dict[int, str] = {}
    id_re = re.compile(rb'^\{"id": (\d+),')
    with open(exp / "nodes.jsonl", "rb") as fh:
        for line in fh:
            m = id_re.match(line)
            if not m or int(m.group(1)) not in need:
                continue
            r = orjson.loads(line)
            p = r["props"]
            key_of[r["id"]] = p.get("canonical_key") or p.get("entity_key")
    mentions: dict[tuple, dict] = {}
    for s, t, p in ment_raw:
        stats["edges_in"]["MENTIONS_DEVATA"] += 1
        veda, cert = p.get("veda"), p.get("referent_certainty")
        loc = _locus(key_of.get(s, ""))
        dk = key_of.get(t)
        if not loc or loc not in spine:
            quarantine_runtime["mentions_devata_corpus_not_imported"][veda] += 1
            continue
        if cert not in ("DEITY_CERTAIN", "DEITY_PROBABLE") or p.get("state") != "ACCEPTED":
            quarantine_runtime["mentions_devata_ambiguous"][f"{veda}:{cert}"] += 1
            continue
        if dk not in ents:
            quarantine_runtime["mentions_devata_unknown_devata"][veda] += 1
            continue
        mentions[(loc, "MENTIONS_DEVATA", dk)] = {
            "basis": "derived", "tier": p.get("quality_tier"), "referent_certainty": cert,
            "method": p.get("method"), "attribution_precision": "TEXTUAL_MENTION",
            "roles": sorted(p.get("morphological_roles") or []) or None}

    # ---- resolve entity keys, keep only entities that carry edges ---------------------------------------
    def ent_of(vgk: str) -> Ent | None:
        return ents.get(meter_of.get(vgk, vgk))

    edges: list[tuple[str, str, Ent, dict, bool]] = []
    for key, rec in agg.items():
        loc, pred, vgk = key
        e = ent_of(vgk)
        if e is None:
            quarantine_runtime["anukramani_unknown_entity"][pred] += 1
            continue
        edges.append((loc, pred, e, rec, uncertain.get(key, False)))
    for d in (about, mentions):
        for (loc, pred, vgk), rec in d.items():
            edges.append((loc, pred, ents[vgk], rec, False))
    used: dict[int, Ent] = {}
    locs_of: dict[int, list[str]] = defaultdict(list)
    for loc, _, e, _, _ in edges:
        used[id(e)] = e
        locs_of[id(e)].append(loc)

    # label disambiguation: match_key(label) must be unique across the registry (gate G7)
    pool = sorted(used.values(), key=lambda e: (ROLE[e.role][0], e.vg))
    for rnd in range(3):
        by: dict[str, list[Ent]] = defaultdict(list)
        for e in pool:
            by[match_key(e.label)].append(e)
        clashes = [es for es in by.values() if len(es) > 1]
        if not clashes:
            break
        for es in clashes:
            for e in es[1:]:
                if rnd == 0:
                    q = ROLE[e.role][1] or (e.en if e.role == "concept" else e.props.get("anukramani_label"))
                else:
                    q = e.vg.split(":")[-1].lower()
                    b.todo.append({"kind": "label-key-collision", "label": e.label, "vg_key": e.vg,
                                   "clashes_with": es[0].vg,
                                   "reason": "labels differ only in diacritics/visarga; VedaGraph keeps two "
                                             "entities; disambiguated with the VG key tail pending review"})
                e.label = f"{e.label} ({q})"
    ids: set[str] = set()
    for e in pool:
        base = f"{PACK_ID}:{e.kind}/{_slug(e.label)}"
        nid, n = base, 2
        while nid in ids:
            nid, n = f"{base}-{n}", n + 1
        e.id = nid
        ids.add(nid)

    # ---- possible duplicates VedaGraph itself keeps apart (never auto-merged) ---------------------------
    by_stem: dict[tuple, list[Ent]] = defaultdict(list)
    for e in pool:
        if e.role == "devata":
            stem = re.sub(r"\s*\(.*\)$", "", e.label)
            by_stem[(e.kind, match_key(stem))].append(e)
    for es in by_stem.values():
        if len(es) > 1:
            b.todo.append({"kind": "possible-duplicate-devata", "ids": sorted(x.id for x in es),
                           "vg_keys": sorted(x.vg for x in es),
                           "reason": "same stem, kept separate by VedaGraph; merge only after review"})

    # ---- nodes -------------------------------------------------------------------------------------------
    node_basis = {"concept": "editorial"}
    for e in pool:
        b.node(e.id, e.kind, e.label, basis=node_basis.get(e.role, "text"),
               prov=[{"locus": _first(locs_of[id(e)])}], sa=e.sa, en=e.en, desc=e.desc, cls=e.cls,
               props=e.props)

    # ---- edges -------------------------------------------------------------------------------------------
    for loc, pred, e, rec, unc in sorted(edges, key=lambda x: (parse_locus(x[0]).sort_key, x[1], x[2].id)):
        props = {k: v for k, v in rec.items() if k != "basis"}
        if unc:
            props["uncertain"] = True
        b.edge(loc, pred, e.id, rec["basis"], [{"locus": loc}], props=props)
        stats["edges_kept"][pred] += 1

    # ---- aliases (ambiguity = a key owned by >1 entity, via label or alias) -----------------------------
    owners: dict[str, set[str]] = defaultdict(set)
    for e in pool:
        owners[match_key(e.label)].add(e.id)
        for a in e.aliases:
            owners[match_key(a["a"])].add(e.id)
    n_amb = 0
    for e in pool:
        als = []
        for a in e.aliases:
            if a["a"] == e.label:
                continue
            a = dict(a)
            if len(owners[match_key(a["a"])]) > 1:
                a["ambiguous"] = True
                n_amb += 1
            if a.get("lang") == "sa":
                a.pop("lang")
            als.append(a)
        b.alias_entity(e.id, e.label, e.kind, als, cls=e.cls, sa=e.sa, en=e.en)
    stats["ambiguous_aliases"] = n_amb

    # ---- coverage / quarantine / TODO --------------------------------------------------------------------
    b.todo.append({"kind": "corpus-not-imported", "corpus": "sv",
                   "work": "VG:WORK:SV:KAU (Kauthuma ārcika)",
                   "reason": "key_pattern declared FINAL (2026-09-07) but coverage_status INCOMPLETE_BOUNDED: 31 of "
                             "1,875 printed verses withheld (non-contiguous daśati runs), gāna collections unaddressed, "
                             "and VedaGraph's own docs disagree on the freeze (ID_SPEC 'not frozen'). No Anukramaṇī "
                             "layer exists for SV; its MENTIONS_DEVATA / ABOUT_CONCEPT rows are quarantined until the "
                             "spine is clean.",
                   "source": "data/canonical/samaveda_arcika_v1/"})
    b.todo.append({"kind": "meter-normalisation",
                   "reason": "metre names are merged only when their visarga-folded match keys are identical; pausal "
                             "variants (triṣṭup~triṣṭubh, anuṣṭup~anuṣṭubh, virāṭ~virāj, kakup~kakubh) and the "
                             "AV compound descriptions stay separate entities pending a reviewed metre lexicon"})

    em = read_json(exp / "MANIFEST.json")
    fp_l, fp_r = em["fingerprint"]["labels"], em["fingerprint"]["relationship_types"]
    q_items = [
        {"layer": "SemanticAssertion (reified LLM/rule candidates)",
         "graph_nodes": fp_l.get("SemanticAssertion"),
         "graph_edges": {k: fp_r.get(k) for k in ("HAS_SEMANTIC_ASSERTION", "ASSERTION_AGENT", "ASSERTION_PREDICATE",
                                                  "ASSERTION_ROLE", "ASSERTION_TARGET")},
         "sources": ["data/semantic/", "data/enrichment/vedagraph_enrichment_v1/semantic_candidates.jsonl",
                     "data/staging/semantic_roles/"],
         "reason": "candidate assertions (TIER_B rule co-location + TIER_C/D model output); noisy, reified n-ary "
                   "nodes would explode the graph; re-extract through Viśvarūpa's checkpointed queue with verified "
                   "quotes"},
        {"layer": "Lemma + MENTIONS_LEMMA", "graph_nodes": fp_l.get("Lemma"),
         "graph_edges": {"MENTIONS_LEMMA": fp_r.get("MENTIONS_LEMMA")},
         "sources": ["data/knowledge/rigveda_lexical_v1/lemmas.jsonl", "data/knowledge/rigveda_lexical_v1/mentions.jsonl",
                     "data/knowledge/rigveda_lexical_v1/tokens.jsonl"],
         "reason": "lexical tooling, not graph content (lemmas are never drawn as dots); keep as a lookup service"},
        {"layer": "TextVersion / Translation", "graph_nodes": {k: fp_l.get(k) for k in ("TextVersion", "Translation")},
         "graph_edges": {k: fp_r.get(k) for k in ("HAS_TEXT_VERSION", "HAS_TRANSLATION")},
         "sources": [f"data/canonical/{v[1]}/text_versions.jsonl" for v in CORPORA.values()]
                    + [f"data/canonical/{v[1]}/translations.jsonl" for v in CORPORA.values()],
         "reason": "RV Sanskrit (GRETIL/VedaWeb Aufrecht) is CC BY-NC-SA, AV GRETIL is reference-only; translations "
                   "are Griffith/Whitney (excluded by the authenticity rule). Loci only; choose a redistributable "
                   "Sanskrit source in Phase 1b"},
        {"layer": "QualityVerdict / DerivedMetric / QAIssue / Formula internals",
         "graph_nodes": {k: fp_l.get(k) for k in ("QualityVerdict", "DerivedMetric", "QAIssue", "Formula",
                                                  "FormulaFamily", "PadaParallelGroup", "Internal")},
         "graph_edges": {k: fp_r.get(k) for k in ("QUALITY_VERDICT_ABOUT", "MEASURES", "QA_ISSUE_ON", "USES_FORMULA",
                                                  "HAS_FORMULA", "MEMBER_OF_FAMILY", "SHARES_FORMULA_WITH",
                                                  "HAS_PARALLEL_PADA")},
         "sources": ["data/enrichment/vedagraph_enrichment_v1/formula*.jsonl", "data/domain/vedagraph_domain_v2/",
                     "data/qa/"],
         "reason": "pipeline internals and measurements, not textual claims"},
        {"layer": "Cross-Veda verse parallels", "graph_edges": {k: fp_r.get(k) for k in (
            "EXACT_PARALLEL_OF", "NEAR_PARALLEL_OF", "VARIANT_OF", "REUSES_TEXT_FROM")},
         "sources": ["data/enrichment/vedagraph_enrichment_v1/cross_veda_parallels.jsonl"],
         "reason": "verse↔verse links belong in bridges/textual (and touch the unimported SV corpus); not imported"},
        {"layer": "Domain entities / ritual / AV ascription bridge",
         "graph_nodes": {k: fp_l.get(k) for k in ("DomainEntity", "Ritual", "RitualStep", "RishiFamily",
                                                  "InterpretiveClaim", "ScholarlyDisagreement")},
         "graph_edges": {k: fp_r.get(k) for k in ("MENTIONS_ENTITY", "USED_FOR_RITE", "HAS_RITUAL_STEP",
                                                  "HAS_DEVATA_DERIVED", "ASCRIBES_TO_DEVATA", "BELONGS_TO_FAMILY",
                                                  "PROTECTS_FROM", "TREATS")},
         "sources": ["data/domain/vedagraph_domain_v2/", f"{EXPORT_DIR}/relationships.jsonl"],
         "reason": "graph-load-time layers without a canonical build, mixed tiers (incl. TIER_D TREATS); "
                   "HAS_DEVATA_DERIVED is a morphological bridge over descriptors that needs review before it "
                   "may assert a deity; not imported in this pass"},
        {"layer": "MENTIONS_DEVATA filtered", "counts": {k: dict(v) for k, v in quarantine_runtime.items()
                                                         if k.startswith("mentions_devata")},
         "sources": [f"{EXPORT_DIR}/relationships.jsonl"],
         "reason": "DEITY_AMBIGUOUS referents (name also a common noun; no annotation to settle it) need closed-"
                   "candidate adjudication (CLAUDE.md rule 8); SV rows wait for the sv spine"},
        {"layer": "ABOUT_CONCEPT filtered", "counts": {k: dict(v) for k, v in quarantine_runtime.items()
                                                       if k.startswith("about_concept")},
         "sources": ["data/enrichment/vedagraph_enrichment_v1/concept_assertions.jsonl"],
         "reason": "translation-only matches measure Griffith/Whitney's English, not the mantra (VedaGraph retires "
                   "them too); SV rows wait for the sv spine"},
    ]
    other = {k: dict(v) for k, v in quarantine_runtime.items() if k.startswith("anukramani")}
    if other:
        q_items.append({"layer": "Anukramaṇī rows not resolvable", "counts": other,
                        "sources": [f"data/knowledge/{v}/knowledge_assertions.jsonl" for v in KNOWLEDGE.values()],
                        "reason": "subject key not in the canonical spine or object not in a registry"})
    q_items.append({"layer": "AV ṛṣi apparatus labels", "counts": {"mantra_rows": sum(apparatus.values()),
                                                                   "labels": len(apparatus)},
                    "sources": [f"data/knowledge/{KNOWLEDGE['av']}/knowledge_assertions.jsonl"],
                    "reason": "see TODO_REPAIR av-rishi-apparatus-label"})
    b.extra_files["QUARANTINE.json"] = {
        "contract": "visvarupa.quarantine/1", "pack": PACK_ID,
        "source": {"repo": "local:D:/VedaGraph", "commit": git_commit(src),
                   "graph_export": {"path": EXPORT_DIR, "nodes": em["counts"]["nodes"],
                                    "relationships": em["counts"]["relationships"],
                                    "sha256": em.get("sha256")}},
        "note": "Nothing below is copied into this pack; counts and paths only.",
        "items": q_items,
    }

    kept = dict(sorted(stats["edges_kept"].items()))
    commit = git_commit(src)
    b.manifest = {
        "contract": "visvarupa.pack/1", "id": PACK_ID, "slug": DEFAULT_SLUG, "version": "0.1.0",
        "title": {"en": "Vedic Saṃhitās", "iast": "vedasaṃhitā", "sa": "वेदसंहिता"},
        "tradition": "shruti-samhita",
        "thesis": "Who saw each mantra, whom it addresses and in what metre: the Anukramaṇīs, verse by verse.",
        "corpora": [
            {"id": "rv", "title": "Ṛgveda-Saṃhitā", "edition": "Śākala recension (VedaGraph rigveda_full_v1 keys)",
             "levels": CORPORA["rv"][2], "structure": "corpus/rv.structure.json",
             "sources": ["src:gretil-rv-aufrecht", "src:wsc2023-anukramani", "src:vedagraph"]},
            {"id": "av", "title": "Atharvaveda-Saṃhitā", "edition": "Śaunaka recension (VedaGraph digital working "
                                                                     "edition keys)",
             "levels": CORPORA["av"][2], "structure": "corpus/av.structure.json",
             "sources": ["src:gretil-avs", "src:whitney-av-anukramani", "src:vedagraph"]},
            {"id": "yv", "title": "Vājasaneyi-Saṃhitā (Śukla Yajurveda)", "edition": "Mādhyandina (VedaGraph "
                                                                                    "yajurveda_vsm_v1 keys)",
             "levels": CORPORA["yv"][2], "structure": "corpus/yv.structure.json",
             "sources": ["src:wikisource-sa-vsm", "src:wikisource-sa-vsm-rsisuci", "src:vedagraph"]},
        ],
        "sources": [
            {"id": "src:gretil-rv-aufrecht", "role": "primary-text", "lang": "sa",
             "title": "Ṛgveda-Saṃhitā, ed. Aufrecht (GRETIL TEI / VedaWeb)", "url": "https://gretil.sub.uni-goettingen.de/",
             "licence": "CC BY-NC-SA", "redistribute": False,
             "notes": "Loci only; no passages or quotes committed."},
            {"id": "src:gretil-avs", "role": "primary-text", "lang": "sa",
             "title": "Atharvaveda-Saṃhitā, Śaunaka (GRETIL e-text)", "url": "https://gretil.sub.uni-goettingen.de/",
             "licence": "Reference only (rights unknown per VedaGraph)", "redistribute": False,
             "notes": "Loci only."},
            {"id": "src:wikisource-sa-vsm", "role": "primary-text", "lang": "sa",
             "title": "शुक्लयजुर्वेदः माध्यन्दिनसंहिता (Sanskrit Wikisource)", "url": "https://sa.wikisource.org/",
             "licence": "CC BY-SA 4.0", "redistribute": False,
             "notes": "Not committed: share-alike would bind the CC-BY-4.0 graph. Loci only."},
            {"id": "src:wsc2023-anukramani", "role": "reference", "lang": "sa",
             "title": "Ṛgveda Sarvānukramaṇī, digitised (mahesh-ak/WSC2023, Anukramani/Mandala_*.txt)",
             "url": "https://github.com/mahesh-ak/WSC2023", "commit": "05b5987d6d8d6ec7228926eb68d6a21117c9b1f2",
             "licence": "No licence file recorded; facts (ṛṣi/devatā/chandas per verse) only", "redistribute": False},
            {"id": "src:whitney-av-anukramani", "role": "reference", "lang": "sa",
             "title": "Atharvaveda Bṛhatsarvānukramaṇī excerpts as printed in Atharva-Veda Saṃhitā (HOS 7-8, 1905)",
             "url": "https://en.wikisource.org/wiki/Atharva-Veda_Samhita", "licence": "Public domain (1905)",
             "redistribute": True, "notes": "Index metadata only; the English translation is not used."},
            {"id": "src:wikisource-sa-vsm-rsisuci", "role": "reference", "lang": "sa",
             "title": "शुक्लयजुर्वेदः/ऋषिसूची (Sanskrit Wikisource)", "url": "https://sa.wikisource.org/",
             "licence": "CC BY-SA 4.0", "redistribute": True, "notes": "Facts only (ṛṣi per mantra)."},
            {"id": "src:vedagraph", "role": "adapter-source", "lang": "sa",
             "title": "VedaGraph canonical JSONL builds (spine, Anukramaṇī knowledge layer, concept lexicon)",
             "url": "local:D:/VedaGraph", "licence": "MIT (relicensed by owner for Viśvarūpa)", "redistribute": True,
             "commit": commit, "sha256": file_sha(D / "knowledge" / KNOWLEDGE["rv"] / "knowledge_assertions.jsonl"),
             "notes": "sha256 is of data/knowledge/rigveda_deterministic_v1/knowledge_assertions.jsonl; see "
                      "QUARANTINE.json for every other path read."},
            {"id": "src:vedagraph-export", "role": "adapter-source", "lang": "sa",
             "title": "VedaGraph live-graph logical JSONL export (MENTIONS_DEVATA layer only)",
             "url": f"local:D:/VedaGraph/{EXPORT_DIR}", "licence": "MIT (relicensed by owner for Viśvarūpa)",
             "redistribute": True, "commit": commit, "sha256": (em.get("sha256") or {}).get("relationships.jsonl"),
             "notes": "Logical export (not a .dump); sha256 as recorded in its MANIFEST.json."},
        ],
        "ontology": "ontology.json",
        "licence": {"graph": "CC-BY-4.0", "text": "none committed (loci only)"},
        "coverage": {
            "spine_verses": stats["spine"],
            "imported_edges": kept,
            "passages": "none (redistribute:false); translations not imported (Western)",
            "anukramani": {"rv": "ṛṣi + devatā + chandas (WSC2023 Sarvānukramaṇī)",
                           "av": "ṛṣi + chandas + devatā descriptors (Whitney's Bṛhatsarvānukramaṇī excerpts); "
                                 "Kāṇḍa 20 has none (Whitney excluded it), Kāṇḍa 15 names no ṛṣi or devatā",
                           "yv": "ṛṣi only (ṛṣisūcī); the Sarvānukramaṇa-sūtra is not machine-resolved"},
            "mentions_devata": "DEITY_CERTAIN + DEITY_PROBABLE only; ambiguous referents quarantined",
            "about_concept": "Sanskrit-grounded alias matches only; translation-only matches quarantined",
            "not_imported": "sv corpus, SemanticAssertion, Lemma/MENTIONS_LEMMA, TextVersion/Translation, "
                            "QualityVerdict/DerivedMetric/Formula, cross-Veda parallels, domain/ritual layers "
                            "(see QUARANTINE.json)",
        },
        "ui": {"accent": "#7a4b12", "default_view": "focus",
               "featured": [f"{PACK_ID}:person/indra", f"{PACK_ID}:person/agni", f"{PACK_ID}:person/soma"]},
        "maintainers": [],
    }
    b.ontology["kinds"]["concept"] = {"classes": sorted(set(core["concept"]["classes"]) | {
        e.cls for e in pool if e.kind == "concept" and e.cls})}
    b.ontology["kinds"]["group"] = {"classes": sorted(set(core["group"]["classes"]) | {"devata-pair", "devata-group"})}

    def shard(e: dict) -> str:
        L = parse_locus(e["s"])
        return f"{L.corpus}-{int(L.path[0]):02d}"

    res = b.write(edge_shard=shard)
    res.update({"spine_verses": stats["spine"], "edges_by_predicate": kept,
                "nodes_by_kind": dict(Counter(n["kind"] for n in b.nodes.values())),
                "ambiguous_aliases": n_amb,
                "quarantined": {k: dict(v) for k, v in quarantine_runtime.items()}})
    log(f"vedagraph: {res['nodes']} nodes, {res['edges']} edges, todo={res['todo']}")
    return res
