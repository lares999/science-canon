"""`visvarupa new-pack <slug>` – scaffold a new Tradition Pack (a new Sacred Text) that validates from day one.

Creates packs/<slug>/ with a contract-valid manifest, an empty spine, ontology (extends core), alias registry,
TODO_REPAIR.json and a README checklist. It never fetches anything and never writes outside packs/<slug>/.
The contributor then adds sources (licence + sha256 + redistribute), the spine, nodes and edges – every edge
with a verse locus – and runs `visvarupa validate packs/<slug>`.
"""

from __future__ import annotations

import re

from .util import repo_root, write_json

SLUG_RE = re.compile(r"^[a-z][a-z0-9-]{1,40}$")
ID_RE = re.compile(r"^[a-z][a-z0-9]{1,11}$")
CORPUS_RE = re.compile(r"^[a-z][a-z0-9-]{0,15}$")

README = """# {title}

> **Thesis:** {thesis}

Tradition Pack `{pid}` (folder `packs/{slug}/`) of Viśvarūpa. Scaffolded by `visvarupa new-pack`.

## Checklist before the first PR

- [ ] **Sources** – add each to `manifest.json → sources[]` with `licence`, `sha256`, `redistribute`
      (unclear licence → `redistribute: false`; Indian sources only, no Western translations – gate G10).
- [ ] **Spine** – `corpus/{corpus}.structure.json`: every unit and verse that exists (loci are `{corpus}:<path>`,
      ending in a numeric verse). Passages go to `corpus/{corpus}/*.jsonl` only if the licence allows.
- [ ] **Entities** – `nodes/*.jsonl` (`{pid}:<kind>/<slug>`, IAST labels, unique within the pack).
- [ ] **Edges** – `edges/*.jsonl`, each with `prov[]` naming at least one verse of the spine (gate G5);
      quotes verbatim (G6); shared names flagged `ambiguous` in `alias_registry.json` (G7).
- [ ] **Thesis, scope and known gaps** – edit this README and `TODO_REPAIR.json`.
- [ ] `uv run visvarupa validate packs/{slug}` exits 0 or 2 · `uv run pytest -q` passes.

See `CONTRIBUTING.md`, `CLAUDE.md` (agents) and `docs/ARCHITECTURE.md` (the pack contract).
"""


def new_pack(slug: str, pack_id: str, title: str, corpus: str | None = None, tradition: str = "",
             levels: list[str] | None = None) -> dict:
    if not SLUG_RE.match(slug):
        raise ValueError(f"slug must match {SLUG_RE.pattern}: {slug!r}")
    if not ID_RE.match(pack_id):
        raise ValueError(f"pack id must match {ID_RE.pattern}: {pack_id!r}")
    corpus = corpus or pack_id
    if not CORPUS_RE.match(corpus):
        raise ValueError(f"corpus id must match {CORPUS_RE.pattern}: {corpus!r}")
    root = repo_root() / "packs" / slug
    if root.exists():
        raise FileExistsError(f"packs/{slug} already exists")
    for p in (root / "packs").parent.glob("*/manifest.json"):  # ids are unique across packs
        if p.parent != root and f'"id": "{pack_id}"' in p.read_text(encoding="utf-8"):
            raise ValueError(f"pack id {pack_id!r} is already used by {p.parent.name}")
    levels = levels or ["book", "chapter", "verse"]
    thesis = f"TODO – one sentence: what the graph of the {title} lets a reader see that a flat text cannot."
    for d in ("corpus", "nodes", "edges"):
        (root / d).mkdir(parents=True, exist_ok=True)
    write_json(root / "manifest.json", {
        "contract": "visvarupa.pack/1", "id": pack_id, "slug": slug, "version": "0.1.0",
        "title": {"en": title}, "tradition": tradition or "TODO", "thesis": thesis,
        "corpora": [{"id": corpus, "title": title, "edition": "TODO – edition and its licence",
                     "levels": levels, "structure": f"corpus/{corpus}.structure.json", "sources": []}],
        "sources": [], "ontology": "ontology.json",
        "licence": {"graph": "CC-BY-4.0", "text": "TODO – per source, see sources[]"},
        "coverage": {}, "ui": {}, "maintainers": [],
    })
    write_json(root / "ontology.json", {"extends": "core", "kinds": {}, "predicates": {}})
    write_json(root / "corpus" / f"{corpus}.structure.json",
               {"corpus": corpus, "levels": levels, "units": [], "sections": [], "books": {}})
    write_json(root / "alias_registry.json", {"contract": "visvarupa.aliases/1", "entities": []})
    write_json(root / "TODO_REPAIR.json", {"count": 0, "items": []})
    (root / "README.md").write_text(README.format(title=title, thesis=thesis, pid=pack_id, slug=slug, corpus=corpus),
                                    encoding="utf-8", newline="\n")
    return {"created": f"packs/{slug}", "id": pack_id, "corpus": corpus,
            "next": [f"edit packs/{slug}/manifest.json (sources, thesis)", f"fill corpus/{corpus}.structure.json",
                     f"uv run visvarupa validate packs/{slug}"]}
