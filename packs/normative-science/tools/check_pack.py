#!/usr/bin/env python3
"""Consistency check for this pack — the part of the gates that needs no dependencies.

`visvarupa validate` is authoritative, but it needs pydantic, duckdb and network.
This script re-checks the mechanical invariants that the committed layers must
satisfy, so a mistake is caught before a PR:

* spine ↔ passages: every unit has its JSONL, counts agree, loci are unique and
  well formed;
* entity ids: `pack:kind/slug`, namespace, kind agreement;
* nodes/edges: endpoints resolve, no self-loops, no duplicate `(s,p,t)`,
  predicates and kinds exist in the merged ontology, domain/range is respected;
* provenance (G5): every node and edge carries a locus that exists in the spine;
* grounding (G6): every quote is a verbatim substring of its passage (after
  whitespace folding), otherwise reported as a review item;
* aliases (G7): ids valid, labels unique, aliases non-empty.

Exit code: 0 clean, 1 errors, 2 review items only.

Usage
-----
    python3 packs/normative-science/tools/check_pack.py
"""
from __future__ import annotations

import argparse
import json
import re
import sys
import unicodedata
from collections import Counter, defaultdict
from pathlib import Path

ENTITY_RE = re.compile(r"^(?P<pack>[a-z][a-z0-9]*):(?P<kind>[a-z][a-z_]*)/(?P<slug>[a-z0-9][a-z0-9-]*)$")
LOCUS_RE = re.compile(r"^[a-z][a-z0-9-]*:(?:[a-z][a-z0-9-]*\.)?\d+(?:\.\d+)*$")


def nfc(s: str) -> str:
    return unicodedata.normalize("NFC", s)


def norm(s: str) -> str:
    return re.sub(r"\s+", " ", nfc(s)).strip()


def claim_norm(s: str) -> str:
    s = s.replace("\u00ad", "")
    s = re.sub(r"(\w)-\s+(\w)", r"\1\2", s)
    return re.sub(r"\s+", " ", s).strip()


def match_key(s: str) -> str:
    s = nfc(s).lower()
    for a, b in (("ṛ", "r"), ("ṝ", "r"), ("ś", "s"), ("ṣ", "s"), ("ṃ", "m"), ("ṁ", "m"), ("ḥ", "")):
        s = s.replace(a, b)
    s = unicodedata.normalize("NFKD", s)
    s = "".join(ch for ch in s if not unicodedata.combining(ch))
    return re.sub(r"[^a-z0-9]", "", s)


class Checker:
    def __init__(self, root: Path) -> None:
        self.root = root
        self.errors: list[str] = []
        self.reviews: list[str] = []
        self.stats: Counter = Counter()

    def err(self, msg: str) -> None:
        self.errors.append(msg)

    def review(self, msg: str) -> None:
        self.reviews.append(msg)

    # .................................................................................. loading
    def load(self) -> None:
        here = self.root
        self.manifest = json.loads((here / "manifest.json").read_text(encoding="utf-8"))
        self.ontology = json.loads((here / "ontology.json").read_text(encoding="utf-8"))
        core = json.loads(
            (Path(__file__).resolve().parents[3] / "pipeline/visvarupa/core_ontology.json").read_text(
                encoding="utf-8"
            )
        )
        self.kinds = dict(core["kinds"])
        self.kinds.update(self.ontology.get("kinds") or {})
        self.preds = dict(core["predicates"])
        self.preds.update(self.ontology.get("predicates") or {})

        self.passages: dict[str, str] = {}
        self.unit_counts: Counter = Counter()
        for corpus in self.manifest["corpora"]:
            struct = json.loads((here / corpus["structure"]).read_text(encoding="utf-8"))
            self.stats["units"] += len(struct["units"])
            if not corpus.get("passages"):
                continue
            for unit in struct["units"]:
                path = here / corpus["passages"] / f"{unit['path']}.jsonl"
                if not path.exists():
                    self.err(f"spine unit {unit['path']} has no {path.relative_to(here)}")
                    continue
                lines = [ln for ln in path.read_text(encoding="utf-8").splitlines() if ln.strip()]
                expected = unit["n"] if unit.get("n") is not None else len(unit.get("verses") or [])
                if len(lines) != expected:
                    self.err(f"{path.name}: {len(lines)} passages but spine says {expected}")
                for ln in lines:
                    rec = json.loads(ln)
                    loc = rec["locus"]
                    self.check_claim(rec, f"{path.name}:{loc}")
                    if loc in self.passages:
                        self.err(f"duplicate locus {loc}")
                    if not LOCUS_RE.match(loc):
                        self.err(f"bad locus {loc!r}")
                    self.passages[loc] = " ".join(
                        x for x in (rec.get("sa"), rec.get("dev"), rec.get("en")) if x
                    )
                    self.unit_counts[unit["path"]] += 1
        self.stats["passages"] = len(self.passages)

        self.nodes: dict[str, dict] = {}
        for f in sorted((here / "nodes").glob("*.jsonl")):
            for i, ln in enumerate(f.read_text(encoding="utf-8").splitlines(), 1):
                if not ln.strip():
                    continue
                n = json.loads(ln)
                for fld in ("id", "kind", "label", "basis"):
                    if fld not in n:
                        self.err(f"{f.name}:{i} node missing {fld}")
                if n.get("id") in self.nodes:
                    self.err(f"duplicate node id {n['id']}")
                self.nodes[n["id"]] = n
                for p in n.get("prov") or []:
                    self.stats["node_prov"] += 1
                    self.check_prov(p, f"{n['id']}", noun="node")
        self.stats["nodes"] = len(self.nodes)

        self.edges: list[dict] = []
        for f in sorted((here / "edges").glob("*.jsonl")):
            for i, ln in enumerate(f.read_text(encoding="utf-8").splitlines(), 1):
                if not ln.strip():
                    continue
                e = json.loads(ln)
                self.edges.append(e)
                self.check_edge(e, f"{f.name}:{i}")
        self.stats["edges"] = len(self.edges)

        self.canon_loci: set[str] = set()
        for other in sorted(self.root.parent.glob("*/corpus/*/*.jsonl")):
            if other.parent.parent.parent == self.root:
                continue
            for ln in other.read_text(encoding="utf-8").splitlines():
                if ln.strip():
                    rec = json.loads(ln)
                    if rec.get("locus"):
                        self.canon_loci.add(rec["locus"])

        self.bridges: list[dict] = []
        bp = here / "bridges.jsonl"
        if bp.exists():
            for i, ln in enumerate(bp.read_text(encoding="utf-8").splitlines(), 1):
                if ln.strip():
                    self.bridges.append(json.loads(ln))

        reg = here / "alias_registry.json"
        if not reg.exists():
            self.err("missing alias_registry.json (may contain zero entities)")
            self.aliases: list[dict] = []
        else:
            self.aliases = json.loads(reg.read_text(encoding="utf-8")).get("entities") or []

    def check_claim(self, rec: dict, where: str) -> None:
        """C1: the committed text must occur verbatim in the declared source."""
        props = rec.get("props") or {}
        src = props.get("src")
        text = rec.get("en")
        if not src or not text:
            return
        path = Path("data/raw/normative-science") / src
        if not path.exists():
            self.review(f"{where}: source {src} not fetched locally, quote not re-checked")
            return
        if claim_norm(text) not in claim_norm(path.read_text(encoding="utf-8")):
            self.err(f"{where}: committed text not found in {src}")
        else:
            self.stats["claims_verified"] += 1

    # .................................................................................. checks
    def check_prov(self, p: dict, owner: str, noun: str) -> None:
        loc = p.get("locus")
        if loc:
            if loc not in self.passages:
                self.err(f"{noun} {owner}: prov locus {loc} not in spine")
                return
            q = p.get("quote")
            if q:
                if norm(q) not in norm(self.passages[loc]):
                    self.err(f"{noun} {owner}: quote not verbatim at {loc}: {q[:60]!r}")
                else:
                    self.stats["quotes_exact"] += 1
        elif not p.get("cite"):
            self.err(f"{noun} {owner}: prov entry has neither locus nor cite")

    def check_edge(self, e: dict, where: str) -> None:
        s, p, t = e.get("s"), e.get("p"), e.get("t")
        if not self.preds.get(p):
            self.err(f"{where}: unknown predicate {p!r}")
        for role, end in (("domain", s), ("range", t)):
            if not end:
                self.err(f"{where}: missing {role} endpoint")
                continue
            if end in self.nodes or end in self.passages:
                continue
            self.err(f"{where}: unknown {role} endpoint {end!r}")
        if s == t:
            self.err(f"{where}: self-loop {s}")
        if not e.get("prov"):
            self.err(f"{where}: edge without prov (G5)")

    def check(self) -> None:
        m = self.manifest
        if m.get("slug") != self.root.name:
            self.err(f"manifest.slug {m.get('slug')!r} != folder {self.root.name!r}")
        for req in ("nodes", "edges"):
            if not (self.root / req).is_dir():
                self.err(f"missing {req}/ directory")

        declared_corpora = {c["id"] for c in m["corpora"]}
        sources = {s["id"]: s for s in m["sources"]}
        for c in m["corpora"]:
            for sid in c.get("sources") or []:
                if sid not in sources:
                    self.err(f"corpus {c['id']} cites unknown source {sid}")
            if c.get("passages") and (self.root / c["passages"]).exists():
                for sid in c.get("sources") or []:
                    if sid in sources and sources[sid].get("redistribute") is False:
                        self.err(f"corpus {c['id']} has passages but source {sid} is redistribute:false (G10)")

        for sid, s in sources.items():
            if not (s.get("licence") or "").strip():
                self.err(f"source {sid}: empty licence")
            if "redistribute" not in s:
                self.err(f"source {sid}: missing redistribute")

        kinds = set(self.kinds)
        for nid, n in self.nodes.items():
            mt = ENTITY_RE.match(nid)
            if not mt:
                self.err(f"bad entity id {nid!r}")
                continue
            if mt.group("pack") != m["id"]:
                self.err(f"{nid}: id namespace must be {m['id']!r}")
            if mt.group("kind") != n["kind"]:
                self.err(f"{nid}: id kind {mt.group('kind')!r} != node kind {n['kind']!r}")
            if n["kind"] not in kinds:
                self.err(f"{nid}: unknown kind {n['kind']!r}")

        seen: Counter = Counter()
        touched: set[str] = set()
        for i, e in enumerate(self.edges, 1):
            key = (e.get("s"), e.get("p"), e.get("t"))
            seen[key] += 1
            touched.update(x for x in (e.get("s"), e.get("t")) if x)
            for pv in e.get("prov") or []:
                self.check_prov(pv, f"{e.get('s')} -{e.get('p')}-> {e.get('t')}", noun="edge")
            pd = self.preds.get(e.get("p")) or {}
            for role, end, kind in (
                ("domain", e.get("s"), "verse"),
                ("range", e.get("t"), None),
            ):
                allowed = pd.get(role) or []
                if not allowed or "*" in allowed:
                    continue
                if end in self.passages:
                    actual = "verse"
                elif end in self.nodes:
                    actual = self.nodes[end]["kind"]
                else:
                    continue
                if actual not in allowed:
                    self.err(f"{e.get('p')} {role} {allowed} does not admit {actual} ({end})")
        for key, c in seen.items():
            if c > 1:
                self.err(f"edge {key[0]} -{key[1]}-> {key[2]} stored {c}x")
        for nid in self.nodes:
            if nid not in touched:
                self.err(f"{nid} has no edges (orphan)")

        for i, b in enumerate(self.bridges, 1):
            s_, p_, t_ = b.get("s"), b.get("p"), b.get("t")
            if not self.preds.get(p_):
                self.err(f"bridges.jsonl:{i}: unknown predicate {p_!r} (declare it in ontology.json)")
            for end in (s_, t_):
                if "/" in end:  # global ref into another canon: address only, never resolved here
                    if not re.match(r"^[a-z][a-z0-9-]*/[a-z][a-z0-9-]*:[a-z0-9]+(?:\.[a-z0-9]+)*$", end):
                        self.err(f"bridges.jsonl:{i}: bad global ref {end!r}")
                    continue
                if end not in self.passages and end not in self.canon_loci:
                    self.err(f"bridges.jsonl:{i}: endpoint {end!r} is not a committed claim in this canon")
            if s_ == t_:
                self.err(f"bridges.jsonl:{i}: self-bridge {s_}")
            if not b.get("why"):
                self.err(f"bridges.jsonl:{i}: missing why (editorial bridges must argue their case)")
            rel = b.get("relation")
            expected = {"equivalent": "EQUIVALENT_TO", "precursor": "PRECURSOR_OF",
                        "analogy": "ANALOGOUS_TO", "contradicts": "CONTRADICTS"}.get(rel)
            if expected and p_ != expected:
                self.err(f"bridges.jsonl:{i}: relation {rel!r} does not match predicate {p_!r}")

        labels: dict[str, list[str]] = defaultdict(list)
        keys: dict[str, set[str]] = defaultdict(set)
        ids: Counter = Counter()
        for ae in self.aliases:
            ids[ae["id"]] += 1
            if not ENTITY_RE.match(ae["id"]):
                self.err(f"alias registry: bad id {ae['id']!r}")
                continue
            if ae["id"] in self.nodes and self.nodes[ae["id"]]["kind"] != ae["kind"]:
                self.err(f"alias registry: {ae['id']} kind differs from node")
            labels[norm(ae["label"]).lower()].append(ae["id"])
            for a in ae.get("aliases") or []:
                k = match_key(a["a"])
                if not k:
                    self.err(f"alias registry: {ae['id']} alias {a['a']!r} normalises to empty")
                keys[k].add(ae["id"])
        for c in ids.values():
            if c > 1:
                self.err(f"alias registry: entity appears {c}x")
        for lab, owners in labels.items():
            if len(owners) > 1:
                self.err(f"alias registry: label {lab!r} shared by {sorted(owners)}")
        for k, owners in keys.items():
            if len(owners) > 1:
                self.review(f"alias {k!r} maps to {sorted(owners)} — needs ambiguous:true")

    def report(self) -> int:
        s = self.stats
        print(
            f"{self.root.name}: {s['units']} units · {s['passages']} passages · "
            f"{s['nodes']} nodes · {s['edges']} edges · {len(self.bridges)} bridges · {len(self.aliases)} alias entries"
        )
        print(f"grounded quotes: {s['quotes_exact']} · claims verified against source: {s['claims_verified']}")
        for e in self.errors:
            print(f"  ERROR  {e}")
        for r in self.reviews:
            print(f"  review {r}")
        if self.errors:
            print(f"=> {len(self.errors)} error(s), {len(self.reviews)} review item(s)")
            return 1
        print(f"=> clean, {len(self.reviews)} review item(s)")
        return 2 if self.reviews else 0


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--pack", default="packs/normative-science")
    args = ap.parse_args()
    c = Checker(Path(args.pack))
    c.load()
    c.check()
    raise SystemExit(c.report())


if __name__ == "__main__":
    main()
