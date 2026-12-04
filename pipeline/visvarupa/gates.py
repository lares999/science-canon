"""Validation gates G0–G10 (docs/ARCHITECTURE.md §6). Each gate returns Issues; severity decides the exit code.

error  → exit 1 (must fix before PR)     review → exit 2 (allowed; listed in PR)     warn/info → reported only
"""

from __future__ import annotations

import re
import unicodedata
from collections import Counter, defaultdict
from dataclasses import asdict, dataclass
from importlib import resources
from pathlib import Path

from rapidfuzz import fuzz

from .compile import compile_pack
from .contract import Pack, load_pack
from .english import DEVANAGARI_RE, ONLY_ELLIPSIS_RE, is_study_source, study_source_problems
from .ids import IdError, is_entity, is_locus, parse_entity, parse_locus
from .translit import match_key
from .util import read_json


@dataclass
class Issue:
    gate: str
    severity: str  # error | review | warn | info
    code: str
    msg: str
    file: str | None = None
    line: int | None = None

    def as_dict(self) -> dict:
        return {k: v for k, v in asdict(self).items() if v is not None}


WESTERN_TRANSLATORS = {
    "griffith", "van buitenen", "goldman", "fitzgerald", "hume", "whitney", "wilson", "muir", "max muller",
    "max müller", "edgerton", "arnold", "dowson", "pollock", "doniger", "o'flaherty", "jamison", "brereton",
    "bloomfield", "eggeling", "oldenberg", "macdonell", "olivelle", "brockington",
}
PLACEHOLDER_RE = re.compile(r"(\bverse \d+\s*$|lorem ipsum|\bTODO\b|\bTBD\b|^\s*\.\.\.\s*$)", re.IGNORECASE)
# IAST Sanskrit has a real word 'todo' (todaḥ before a voiced sound, e.g. Ṛgveda 6.12.3): in a passage's `sa` only
# an upper-case TODO / TBD is a marker
SA_PLACEHOLDER_RE = re.compile(r"((?i:\bverse \d+\s*$|lorem ipsum)|\bTODO\b|\bTBD\b|^\s*\.\.\.\s*$)")


# ---------------------------------------------------------------------------------------------- ontology
def core_ontology() -> dict:
    return read_json(resources.files("visvarupa").joinpath("core_ontology.json"))


def merge_ontology(pack: Pack) -> None:
    core = core_ontology()
    o = pack.ontology or {}
    kinds = {**core["kinds"], **o.get("kinds", {})}
    preds = {**core["predicates"], **o.get("predicates", {})}
    pack.ontology = {**o, "_merged_kinds": kinds, "_merged_predicates": preds}


# ---------------------------------------------------------------------------------------------- helpers
class SpineIndex:
    def __init__(self, pack: Pack):
        self.units: dict[str, dict[str, set[str]]] = {}
        for cid, sp in pack.spines.items():
            self.units[cid] = {u.path: u.verse_set() for u in sp.units}

    def has(self, locus: str) -> bool:
        try:
            L = parse_locus(locus)
        except IdError:
            return False
        u = self.units.get(L.corpus)
        return bool(u) and L.verse in u.get(L.unit, ())

    def count(self) -> int:
        return sum(len(v) for u in self.units.values() for v in u.values())


def _norm_text(s: str) -> str:
    s = unicodedata.normalize("NFC", s).lower()
    s = re.sub(r"[|।॥\d\s\-–—.,;:!?'\"“”‘’()\[\]/*]+", "", s)
    return s


# ---------------------------------------------------------------------------------------------- gates
def run_gates(pack: Pack, corpus_owner: dict[str, set[str]] | None = None,
              grounding_lookup=None, budgets: bool = True) -> tuple[list[Issue], dict]:
    issues: list[Issue] = []
    add = issues.append
    stats: dict = {}

    # G0 contract ---------------------------------------------------------------------------------
    if pack.manifest is None:
        for e in pack.errors:
            add(Issue("G0", "error", "manifest", e.msg, e.file, e.line))
        return issues, stats
    m = pack.manifest
    if m.slug != pack.root.name:
        add(Issue("G0", "error", "slug", f"manifest.slug {m.slug!r} must equal folder name {pack.root.name!r}"))
    for req in ("nodes", "edges"):
        if not (pack.root / req).is_dir():
            add(Issue("G0", "error", "missing-dir", f"missing {req}/ directory"))
    if pack.aliases is None and not (pack.root / "alias_registry.json").exists():
        add(Issue("G0", "error", "missing-file", "missing alias_registry.json (may contain zero entities)"))

    # G1 schema ------------------------------------------------------------------------------------
    for e in pack.errors:
        add(Issue("G1", "error", "schema", e.msg, e.file, e.line))
    merge_ontology(pack)
    kinds = pack.ontology["_merged_kinds"]
    preds = pack.ontology["_merged_predicates"]
    spine = SpineIndex(pack)
    corpora = {c.id for c in m.corpora}
    stats["spine_verses"] = spine.count()

    # G2 identity ----------------------------------------------------------------------------------
    node_ids: Counter[str] = Counter()
    nodes = {}
    for f, ln, n in pack.nodes:
        node_ids[n.id] += 1
        nodes[n.id] = n
        try:
            eid = parse_entity(n.id)
        except IdError as exc:
            add(Issue("G2", "error", "bad-id", str(exc), f, ln))
            continue
        if eid.pack != m.id:
            add(Issue("G2", "error", "namespace", f"{n.id}: id namespace must be pack id {m.id!r}", f, ln))
        if eid.kind != n.kind:
            add(Issue("G2", "error", "kind-mismatch", f"{n.id}: id kind {eid.kind!r} ≠ node.kind {n.kind!r}", f, ln))
    for nid, c in node_ids.items():
        if c > 1:
            add(Issue("G2", "error", "duplicate-node", f"{nid} defined {c}×"))
    for c in m.corpora:
        sp = pack.spines.get(c.id)
        if sp and sp.corpus != c.id:
            add(Issue("G2", "error", "spine-corpus", f"spine {c.structure} declares corpus {sp.corpus!r} ≠ {c.id!r}"))
    if corpus_owner:
        for cid in corpora:
            owners = corpus_owner.get(cid, set()) - {m.id}
            if owners:
                add(Issue("G2", "error", "corpus-collision", f"corpus id {cid!r} also declared by pack(s) {sorted(owners)}"))
    src_ids = {s.id for s in m.sources}
    for c in m.corpora:
        for s in c.sources:
            if s not in src_ids:
                add(Issue("G2", "error", "unknown-source", f"corpus {c.id} cites unknown source {s}"))

    # G3 integrity + G4 ontology + G5 provenance (single pass over edges) ---------------------------
    seen_spt: Counter[tuple] = Counter()
    touched: set[str] = set()
    n_loc_prov = 0
    for f, ln, e in pack.edges:
        seen_spt[(e.s, e.p, e.t)] += 1
        ends_ok = True
        for end in (e.s, e.t):
            if is_entity(end):
                if end not in nodes:
                    add(Issue("G3", "error", "dangling", f"{e.s} -{e.p}-> {e.t}: unknown node {end}", f, ln))
                    ends_ok = False
                else:
                    touched.add(end)
            elif is_locus(end):
                if not spine.has(end):
                    add(Issue("G3", "error", "bad-locus-endpoint", f"{end} not in spine", f, ln))
                    ends_ok = False
            else:
                add(Issue("G3", "error", "bad-endpoint", f"endpoint {end!r} is neither entity id nor locus", f, ln))
                ends_ok = False
        if e.s == e.t:
            add(Issue("G3", "error", "self-loop", f"{e.s} -{e.p}-> itself", f, ln))
        # G4
        pm = preds.get(e.p)
        if pm is None:
            add(Issue("G4", "error", "unknown-predicate", f"{e.p} not in ontology (use proposals.jsonl)", f, ln))
        elif ends_ok:
            for end, allowed, role in ((e.s, pm.get("domain", ["*"]), "domain"), (e.t, pm.get("range", ["*"]), "range")):
                k = "verse" if is_locus(end) else nodes[end].kind
                if "*" not in allowed and k not in allowed:
                    add(Issue("G4", "error", role, f"{e.p} {role} {allowed} does not admit {k} ({end})", f, ln))
        # G5
        good = 0
        for p in e.prov:
            if not p.locus:
                continue
            try:
                L = parse_locus(p.locus)
            except IdError as exc:
                add(Issue("G5", "error", "bad-prov-locus", str(exc), f, ln))
                continue
            if L.corpus not in corpora:
                add(Issue("G5", "error", "foreign-corpus", f"prov {p.locus}: corpus not declared by this pack", f, ln))
                continue
            if not spine.has(str(L.without_pada())):
                add(Issue("G5", "error", "locus-not-in-spine", f"prov {p.locus} not in spine", f, ln))
                continue
            if p.to:
                if not spine.has(p.to) or parse_locus(p.to).corpus != L.corpus or \
                        parse_locus(p.to).sort_key < L.without_pada().sort_key:
                    add(Issue("G5", "error", "bad-range", f"prov range {p.locus}→{p.to} invalid", f, ln))
                    continue
            good += 1
        if good == 0:
            add(Issue("G5", "error", "no-verse-provenance",
                      f"{e.s} -{e.p}-> {e.t}: needs ≥1 prov.locus present in the spine", f, ln))
        n_loc_prov += good
        if e.basis != "derived" and not e.why and e.basis in ("editorial", "commentary"):
            add(Issue("G5", "review", "missing-why", f"{e.s} -{e.p}-> {e.t}: editorial/commentary edge lacks why", f, ln))
        # G8 per-edge logic
        if e.conf is not None and e.conf < 0.75 and e.status == "auto":
            add(Issue("G8", "error", "low-conf-auto", f"conf {e.conf} < 0.75 must be status review", f, ln))
        if pm and pm.get("causal"):
            c = e.props.get("causal")
            if c not in ("explicit", "implied"):
                add(Issue("G8", "error", "causal-basis", f"{e.p} needs props.causal explicit|implied", f, ln))
            elif c == "implied" and e.status == "auto":
                add(Issue("G8", "error", "implied-auto", f"implied causal edge {e.p} cannot be auto", f, ln))
        if e.status == "review":
            add(Issue("G8", "review", "edge-review", f"{e.s} -{e.p}-> {e.t}", f, ln))
    for spt, c in seen_spt.items():
        if c > 1:
            add(Issue("G3", "error", "duplicate-edge", f"{spt[0]} -{spt[1]}-> {spt[2]} stored {c}× (merge prov)"))
    # inverse-functional / symmetric
    inv: dict[tuple, set] = defaultdict(set)
    sym_pairs: Counter[tuple] = Counter()
    for _, _, e in pack.edges:
        pm = preds.get(e.p, {})
        if pm.get("inverse_functional"):
            inv[(e.p, e.t)].add(e.s)
        if pm.get("symmetric"):
            sym_pairs[(e.p, *sorted((e.s, e.t)))] += 1
    for (p, t), ss in inv.items():
        if len(ss) > 1:
            add(Issue("G8", "review", "inverse-functional", f"{t} has {len(ss)} {p} sources: {sorted(ss)[:4]}"))
    for k, c in sym_pairs.items():
        if c > 1:
            add(Issue("G8", "warn", "symmetric-dup", f"symmetric {k[0]} stored in both directions for {k[1]}, {k[2]}"))

    # G3 orphans, G4 node kinds, G5 node prov ------------------------------------------------------
    orphan_ok = set(pack.ontology.get("orphan_ok", []))
    for f, ln, n in pack.nodes:
        km = kinds.get(n.kind)
        if km is None:
            add(Issue("G4", "error", "unknown-kind", f"{n.id}: kind {n.kind!r} not in ontology", f, ln))
        elif n.cls and km.get("classes") and n.cls not in km["classes"]:
            add(Issue("G4", "warn", "unknown-class", f"{n.id}: class {n.cls!r} not in {n.kind} classes", f, ln))
        if n.id not in touched and n.kind not in orphan_ok and not (km or {}).get("orphan_ok"):
            add(Issue("G3", "error", "orphan", f"{n.id} has no edges", f, ln))
        locs = [p for p in n.prov if p.locus]
        if not n.prov:
            add(Issue("G5", "error", "node-no-prov", f"{n.id}: node needs ≥1 prov (locus or cite)", f, ln))
        for p in locs:
            if not spine.has(str(parse_locus(p.locus).without_pada()) if is_locus(p.locus) else ""):
                add(Issue("G5", "error", "node-locus", f"{n.id}: prov {p.locus} not in spine", f, ln))
        if n.prov and not locs:
            add(Issue("G5", "review", "node-cite-only", f"{n.id}: only bibliographic provenance", f, ln))
        for fld in ("label", "sa", "en", "desc"):
            v = getattr(n, fld)
            if isinstance(v, str) and PLACEHOLDER_RE.search(v):
                add(Issue("G10", "error", "placeholder", f"{n.id}.{fld} looks like placeholder text: {v[:60]!r}", f, ln))

    # G6 grounding -----------------------------------------------------------------------------------
    g_stats = Counter()
    for f, ln, e in pack.edges:
        for p in e.prov:
            if not p.quote or not p.locus or not is_locus(p.locus):
                continue
            text = _passage_text(pack, p.locus, p.to, grounding_lookup)
            if text is None:
                g_stats["unchecked"] += 1
                continue
            q, t = _norm_text(p.quote), _norm_text(text)
            if q and q in t:
                g_stats["exact"] += 1
            elif fuzz.partial_ratio(q, t) >= 92:
                g_stats["soft"] += 1
                add(Issue("G6", "review", "soft-grounding", f"{p.locus}: quote only fuzzy-matches", f, ln))
            else:
                g_stats["rejected"] += 1
                add(Issue("G6", "error", "ungrounded-quote", f"{p.locus}: quote not found: {p.quote[:50]!r}", f, ln))
    stats["grounding"] = dict(g_stats)

    # G7 aliases -------------------------------------------------------------------------------------
    if pack.aliases:
        reg_ids: Counter[str] = Counter()
        key_owners: dict[str, set[str]] = defaultdict(set)
        key_unflagged: dict[str, set[str]] = defaultdict(set)  # entities listing key as an unflagged alias
        label_owners: dict[str, set[str]] = defaultdict(set)
        for ae in pack.aliases.entities:
            reg_ids[ae.id] += 1
            try:
                eid = parse_entity(ae.id)
                if eid.pack != m.id:
                    add(Issue("G7", "error", "alias-namespace", f"{ae.id}: not in pack namespace {m.id}"))
            except IdError as exc:
                add(Issue("G7", "error", "alias-id", str(exc)))
                continue
            if ae.id in nodes and nodes[ae.id].kind != ae.kind:
                add(Issue("G7", "error", "alias-kind", f"{ae.id}: registry kind {ae.kind} ≠ node kind"))
            lk = match_key(ae.label)
            if lk:
                key_owners[lk].add(ae.id)
                # labels must be unique as IAST (Uttarā ≠ Uttara); folded-key collisions are ambiguity, not error
                label_owners[unicodedata.normalize("NFC", ae.label).lower()].add(ae.id)
            for a in ae.aliases:
                k = match_key(a.a)
                if not k:
                    add(Issue("G7", "error", "empty-alias", f"{ae.id}: alias {a.a!r} normalises to empty"))
                    continue
                key_owners[k].add(ae.id)
                if not a.ambiguous and k != lk:
                    key_unflagged[k].add(ae.id)
        for i, c in reg_ids.items():
            if c > 1:
                add(Issue("G7", "error", "alias-dup-entity", f"{i} appears {c}× in alias_registry.json"))
        for lab, owners in label_owners.items():
            if len(owners) > 1:
                add(Issue("G7", "error", "duplicate-label", f"label {lab!r} shared by {sorted(owners)}"))
        n_amb = 0
        for k, owners in key_owners.items():
            if len(owners) < 2:
                continue
            n_amb += 1
            if key_unflagged[k]:
                add(Issue("G7", "error", "unflagged-ambiguity",
                          f"alias {k!r} maps to {sorted(owners)}; flag it ambiguous:true in "
                          f"{sorted(key_unflagged[k])}"))
        materialised = sum(1 for ae in pack.aliases.entities if ae.id in nodes)
        stats["aliases"] = {"entities": len(pack.aliases.entities), "materialised": materialised,
                            "ambiguous_keys": n_amb,
                            "alias_strings": sum(len(ae.aliases) for ae in pack.aliases.entities)}

    # G10 sources & authenticity ---------------------------------------------------------------------
    for s in m.sources:
        if not s.licence.strip():
            add(Issue("G10", "error", "licence", f"{s.id}: empty licence"))
        auth = (s.author or "").lower()
        if s.role in ("primary-text", "gloss") and any(w in auth for w in WESTERN_TRANSLATORS):
            add(Issue("G10", "error", "authenticity", f"{s.id}: {s.author} is excluded as primary text/gloss"))
    for c in m.corpora:
        prim = [s for s in m.sources if s.id in c.sources and s.role == "primary-text"]
        if c.passages and (pack.root / c.passages).exists() and any(not s.redistribute for s in prim):
            add(Issue("G10", "error", "redistribution",
                      f"corpus {c.id}: passages committed but primary source is redistribute:false"))
    for loc, ps in pack.passages.items():
        for fld in ("sa", "dev", "en"):
            v = getattr(ps, fld)
            if isinstance(v, str) and (SA_PLACEHOLDER_RE if fld == "sa" else PLACEHOLDER_RE).search(v):
                add(Issue("G10", "error", "placeholder", f"passage {loc}.{fld} is placeholder text: {v[:50]!r}"))
        if not spine.has(loc):
            add(Issue("G5", "error", "passage-locus", f"passage {loc} not in spine"))
    _english_gates(pack, add)

    # G9 budgets -------------------------------------------------------------------------------------
    if budgets and not any(i.severity == "error" and i.gate in ("G0", "G1") for i in issues):
        res = compile_pack(pack)
        for f in res.over_budget(m.budgets):
            add(Issue("G9", "error", "budget", f"{f.name}: {f.gz:,} B gzip > budget {f.budget:,} B"))
        stats["compiled"] = res.summary()

    stats.update({"nodes": len(nodes), "edges": len(pack.edges), "edge_prov_loci": n_loc_prov,
                  "passages": len(pack.passages), "segments": len(pack.segments)})
    return issues, stats


def _english_gates(pack: Pack, add) -> None:
    """G10 for English overlays (packs/<slug>/english/<key>/<corpus>.jsonl): every record sits on an existing
    passage that carries Sanskrit, names a declared, redistributable gloss source with a named translator (never a
    Western one – checked on the source above), is real English (no Devanāgarī, no placeholder) and appears once
    per source. A study-rendering source must be labelled as one (CC BY 4.0, its author and title marks)."""
    m = pack.manifest
    srcs = {s.id: s for s in m.sources}
    corpora = {c.id for c in m.corpora}
    for s in m.sources:
        if is_study_source(s):
            for msg in study_source_problems(s):
                add(Issue("G10", "error", "study-source", f"{s.id}: study-rendering source {msg}", "manifest.json"))
    seen: Counter[tuple[str, str]] = Counter()
    bad_src: set[str] = set()
    for f, ln, r in pack.english:
        seen[(r.src, r.locus)] += 1
        fc = Path(f).stem
        if fc not in corpora:
            add(Issue("G10", "error", "overlay-corpus", f"overlay file for undeclared corpus {fc!r}", f, ln))
        try:
            L = parse_locus(r.locus)
        except IdError as exc:
            add(Issue("G10", "error", "overlay-locus", str(exc), f, ln))
            continue
        if L.corpus != fc:
            add(Issue("G10", "error", "overlay-corpus", f"{r.locus} is not in corpus {fc!r} (file name)", f, ln))
        ps = pack.passages.get(r.locus)
        if ps is None:
            add(Issue("G10", "error", "overlay-locus", f"{r.locus}: no committed passage for this locus", f, ln))
        elif not (ps.sa or ps.dev):
            add(Issue("G10", "error", "overlay-no-sanskrit", f"{r.locus}: passage carries no Sanskrit", f, ln))
        s = srcs.get(r.src)
        if s is None:
            if r.src not in bad_src:
                add(Issue("G10", "error", "overlay-src", f"{r.src} is not a declared manifest source", f, ln))
            bad_src.add(r.src)
        elif s.role != "gloss" or not s.redistribute or not (s.author or "").strip():
            if r.src not in bad_src:
                add(Issue("G10", "error", "overlay-src",
                          f"{r.src} must be a redistributable role:gloss source with a named author", f, ln))
            bad_src.add(r.src)
        en = r.en.strip()
        if not en or ONLY_ELLIPSIS_RE.match(en):
            add(Issue("G10", "error", "overlay-empty", f"{r.locus}: empty English", f, ln))
        elif DEVANAGARI_RE.search(en):
            add(Issue("G10", "error", "overlay-devanagari", f"{r.locus}: English contains Devanāgarī", f, ln))
        elif PLACEHOLDER_RE.search(en):
            add(Issue("G10", "error", "placeholder", f"{r.locus}: overlay looks like placeholder text: {en[:50]!r}",
                      f, ln))
        if r.span:
            try:
                a, b = (parse_locus(x) for x in r.span)
                ok = a.corpus == b.corpus == L.corpus and a.sort_key <= L.sort_key <= b.sort_key \
                    and all(x in pack.passages for x in r.span)
            except IdError:
                ok = False
            if not ok:
                add(Issue("G10", "error", "overlay-span", f"{r.locus}: span {r.span} must enclose it", f, ln))
    for (src, loc), c in seen.items():
        if c > 1:
            add(Issue("G10", "error", "overlay-duplicate", f"{loc} rendered {c}× by {src}"))
    n_study = sum(n for s, n in pack.english_merged.items() if s in srcs and is_study_source(srcs[s]))
    if n_study:
        add(Issue("G10", "review", "study-rendering",
                  f"{n_study} verses shown with a study rendering (status review, not a translator's work)"))
    shadowed = len(pack.english) - sum(pack.english_merged.values())
    if shadowed > 0:
        add(Issue("G10", "info", "overlay-shadowed",
                  f"{shadowed} overlay verses not shown (a translator's English already covers them, or rejected)"))


def _passage_text(pack: Pack, locus: str, to: str | None, lookup) -> str | None:
    L = parse_locus(locus).without_pada()
    keys = [str(L)]
    if to:
        T = parse_locus(to)
        keys = [k for k in pack.passages if (pl := parse_locus(k)).corpus == L.corpus
                and L.sort_key <= pl.sort_key <= T.sort_key] or keys
    texts = []
    for k in keys:
        ps = pack.passages.get(k)
        if ps:  # a study rendering is our own English: it never grounds a quote
            en = None if (ps.gloss or {}).get("kind") == "study" else ps.en
            texts.append(" ".join(x for x in (ps.sa, ps.dev, en) if x))
        elif lookup:
            t = lookup(k)
            if t:
                texts.append(t)
    return " ".join(texts) if texts else None


def corpus_owners(packs_dir: Path) -> dict[str, set[str]]:
    owners: dict[str, set[str]] = defaultdict(set)
    for mp in packs_dir.glob("*/manifest.json"):
        try:
            mj = read_json(mp)
            for c in mj.get("corpora", []):
                owners[c["id"]].add(mj.get("id"))
        except Exception:
            continue
    return owners


def validate_path(path: Path, packs_dir: Path | None = None, budgets: bool = True, grounding_lookup=None):
    pack = load_pack(path)
    owners = corpus_owners(packs_dir or path.parent)
    issues, stats = run_gates(pack, owners, grounding_lookup=grounding_lookup, budgets=budgets)
    return pack, issues, stats
