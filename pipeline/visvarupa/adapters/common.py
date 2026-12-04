"""PackBuilder: accumulate nodes/edges/spines/passages and write a pack deterministically.

Guarantees: one edge per (s, p, t) with merged, de-duplicated provenance; JSONL sorted by id with sorted keys;
the output directory is rebuilt from scratch (only ever inside this repo's packs/ folder), except english/
overlays and the gloss sources declaring them, which are carried over.
"""

from __future__ import annotations

import shutil
import subprocess
from collections import defaultdict
from collections.abc import Callable
from pathlib import Path
from typing import Any

from ..ids import is_locus, parse_locus
from ..translit import slugify
from ..util import repo_root, sha256_file, write_json, write_jsonl


def _english_overlays(out: Path, manifest: dict) -> tuple[dict[str, bytes], list[dict]]:
    """English overlays (packs/<slug>/english/**) and the gloss sources the old manifest declares for them: kept
    across the rebuild, which otherwise starts from an empty folder."""
    from ..english import ENGLISH_DIR

    d = out / ENGLISH_DIR
    files = {p.relative_to(out).as_posix(): p.read_bytes() for p in sorted(d.rglob("*.jsonl"))} if d.is_dir() else {}
    old = out / "manifest.json"
    if not files or not old.exists():
        return files, []
    import orjson

    have = {s["id"] for s in manifest.get("sources", [])}
    srcs = [s for s in orjson.loads(old.read_bytes()).get("sources", []) if s.get("role") == "gloss"
            and s["id"] not in have]
    return files, srcs


def git_commit(path: Path) -> str | None:
    try:
        out = subprocess.run(["git", "-C", str(path), "rev-parse", "HEAD"], capture_output=True, text=True,
                             timeout=20)
        return out.stdout.strip() or None
    except Exception:
        return None


def file_sha(path: Path) -> str | None:
    return sha256_file(path) if path.exists() else None


class PackBuilder:
    def __init__(self, pack_id: str, out: Path):
        self.pack_id = pack_id
        self.out = Path(out)
        self.nodes: dict[str, dict] = {}
        self.edges: dict[tuple[str, str, str], dict] = {}
        self.spines: dict[str, dict] = {}
        self.passages: dict[str, dict[str, dict]] = defaultdict(dict)
        self.alias_entities: dict[str, dict] = {}
        self.segments: list[dict] = []
        self.todo: list[dict] = []
        self.dropped: list[dict] = []
        self.manifest: dict = {}
        self.ontology: dict = {"extends": "core", "kinds": {}, "predicates": {}}
        self.extra_files: dict[str, Any] = {}

    # -- ids --------------------------------------------------------------------------------------
    def eid(self, kind: str, name: str) -> str:
        return f"{self.pack_id}:{kind}/{slugify(name)}"

    # -- nodes ------------------------------------------------------------------------------------
    def node(self, id: str, kind: str, label: str, basis: str = "adapter", prov: list[dict] | None = None,
             **fields: Any) -> dict:
        n = self.nodes.get(id)
        if n is None:
            n = {"id": id, "kind": kind, "label": label, "basis": basis, "prov": []}
            self.nodes[id] = n
        for k, v in fields.items():
            if v not in (None, "", [], {}):
                n[k] = v
        for p in prov or []:
            self._add_prov(n["prov"], p)
        return n

    # -- edges ------------------------------------------------------------------------------------
    def edge(self, s: str, p: str, t: str, basis: str, prov: list[dict], why: str | None = None,
             conf: float | None = None, status: str = "auto", props: dict | None = None) -> dict | None:
        prov = [x for x in prov if x and (x.get("locus") or x.get("cite"))]
        if not prov:
            self.dropped.append({"s": s, "p": p, "t": t, "reason": "no verse provenance"})
            return None
        key = (s, p, t)
        e = self.edges.get(key)
        if e is None:
            e = {"s": s, "p": p, "t": t, "basis": basis, "prov": [], "status": status}
            self.edges[key] = e
        for x in prov:
            self._add_prov(e["prov"], x)
        if why and not e.get("why"):
            e["why"] = why[:240]
        if conf is not None:
            e["conf"] = conf
        if props:
            e.setdefault("props", {}).update({k: v for k, v in props.items() if v not in (None, [], {}, "")})
        return e

    @staticmethod
    def _add_prov(lst: list[dict], p: dict) -> None:
        p = {k: v for k, v in p.items() if v not in (None, "")}
        if p not in lst:
            lst.append(p)

    # -- structure --------------------------------------------------------------------------------
    def spine(self, corpus: str, levels: list[str], units: list[dict], sections: list[dict] | None = None,
              books: dict[str, str] | None = None) -> None:
        self.spines[corpus] = {"corpus": corpus, "levels": levels, "units": units,
                               "sections": sections or [], "books": books or {}}

    def passage(self, corpus: str, locus: str, rec: dict) -> None:
        r = {k: v for k, v in rec.items() if v not in (None, "", [], {})}
        r["locus"] = locus
        self.passages[corpus][locus] = r

    def alias_entity(self, id: str, label: str, kind: str, aliases: list[dict], **fields: Any) -> None:
        cur = self.alias_entities.setdefault(id, {"id": id, "label": label, "kind": kind, "aliases": []})
        for k, v in fields.items():
            if v not in (None, "", []):
                cur[k] = v
        have = {a["a"] for a in cur["aliases"]}
        for a in aliases:
            if a["a"] and a["a"] not in have and a["a"] != label:
                cur["aliases"].append(a)
                have.add(a["a"])

    # -- write ------------------------------------------------------------------------------------
    def write(self, edge_shard: Callable[[dict], str] | None = None,
              passage_shard: Callable[[str], str] | None = None) -> dict:
        root = repo_root()
        out = self.out.resolve()
        packs_dir = (root / "packs").resolve()
        if packs_dir not in out.parents:
            raise RuntimeError(f"refusing to write outside {packs_dir}: {out}")
        keep_en, keep_src = _english_overlays(out, self.manifest)
        if out.exists():
            shutil.rmtree(out)
        out.mkdir(parents=True)
        for rel, data in keep_en.items():  # verse-level English overlays survive a re-adapt (english.py)
            (out / rel).parent.mkdir(parents=True, exist_ok=True)
            (out / rel).write_bytes(data)
        if keep_src:
            self.manifest["sources"] = [*self.manifest.get("sources", []), *keep_src]
            for c in self.manifest.get("corpora", []):
                c["sources"] = [*c.get("sources", []), *(s["id"] for s in keep_src if s["id"] not in c.get("sources", []))]

        # sort provenance by locus for stable diffs
        def _pkey(p: dict) -> tuple:
            loc = p.get("locus")
            return (parse_locus(loc).sort_key if loc and is_locus(loc) else ("~",), str(p))

        for n in self.nodes.values():
            n["prov"].sort(key=_pkey)
        for e in self.edges.values():
            e["prov"].sort(key=_pkey)

        write_json(out / "manifest.json", self.manifest)
        write_json(out / "ontology.json", self.ontology)
        for corpus, sp in self.spines.items():
            write_json(out / "corpus" / f"{corpus}.structure.json", sp)
        for corpus, recs in self.passages.items():
            shards: dict[str, list] = defaultdict(list)
            for loc, r in recs.items():
                key = passage_shard(loc) if passage_shard else parse_locus(loc).path[0]
                shards[key].append(r)
            for key, rs in shards.items():
                rs.sort(key=lambda r: parse_locus(r["locus"]).sort_key)
                write_jsonl(out / "corpus" / corpus / f"{key}.jsonl", rs)
        by_kind: dict[str, list] = defaultdict(list)
        for n in self.nodes.values():
            by_kind[n["kind"]].append(n)
        (out / "nodes").mkdir(exist_ok=True)
        for k, ns in by_kind.items():
            write_jsonl(out / "nodes" / f"{k}.jsonl", ns, sort_key="id")
        shards_e: dict[str, list] = defaultdict(list)
        for e in self.edges.values():
            shards_e[edge_shard(e) if edge_shard else "edges"].append(e)
        (out / "edges").mkdir(exist_ok=True)
        for k, es in shards_e.items():
            es.sort(key=lambda e: (e["s"], e["p"], e["t"]))
            write_jsonl(out / "edges" / f"{k}.jsonl", es)
        ents = sorted(self.alias_entities.values(), key=lambda a: a["id"])
        for a in ents:
            a["aliases"].sort(key=lambda x: (x["a"].lower(), x.get("t", "")))
        write_json(out / "alias_registry.json", {"contract": "visvarupa.aliases/1", "entities": ents})
        if self.segments:
            write_jsonl(out / "segments.jsonl", self.segments, sort_key="id")
        if self.dropped:
            self.todo.extend({"kind": "edge-needs-verse-provenance", **d} for d in self.dropped)
        if self.todo:
            write_json(out / "TODO_REPAIR.json", {"count": len(self.todo), "items": self.todo})
        for name, obj in self.extra_files.items():
            write_json(out / name, obj)
        return {"pack": self.pack_id, "out": out.as_posix(), "nodes": len(self.nodes), "edges": len(self.edges),
                "passages": sum(len(v) for v in self.passages.values()),
                "dropped_edges": len(self.dropped), "todo": len(self.todo)}
