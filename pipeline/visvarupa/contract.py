"""The universal Tradition Pack contract (visvarupa.pack/1) as pydantic models + loaders.

Source layout (docs/ARCHITECTURE.md §3):
  packs/<slug>/manifest.json · ontology.json · corpus/<corpus>.structure.json · corpus/<corpus>/*.jsonl (passages)
  nodes/*.jsonl · edges/*.jsonl · alias_registry.json · segments.jsonl (opt) · paths.json (opt) · TODO_REPAIR.json (opt)
  english/<source-key>/<corpus>.jsonl (opt): verse-level English overlays, merged into passages (see english.py)
"""

from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from . import ALIAS_CONTRACT, CONTRACT
from .english import gloss_meta, is_study_source, overlay_files
from .util import read_json, read_jsonl

Basis = Literal["text", "commentary", "editorial", "derived", "adapter"]
Status = Literal["auto", "review", "approved"]
SourceRole = Literal["primary-text", "gloss", "lexical", "reference", "commentary", "adapter-source", "alignment"]


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)


class Source(_Strict):
    id: str = Field(pattern=r"^src:[a-z0-9][a-z0-9._-]*$")
    role: SourceRole
    lang: str
    title: str
    url: str | None = None
    licence: str
    redistribute: bool
    sha256: str | None = None
    retrieved: str | None = None
    commit: str | None = None
    author: str | None = None
    notes: str | None = None


class CorpusDecl(_Strict):
    id: str = Field(pattern=r"^[a-z][a-z0-9-]{0,15}$")
    title: str
    edition: str
    levels: list[str]
    structure: str
    passages: str | None = None
    sources: list[str] = []


class Manifest(_Strict):
    contract: Literal["visvarupa.pack/1"] = CONTRACT
    id: str = Field(pattern=r"^[a-z][a-z0-9]{1,11}$")
    slug: str = Field(pattern=r"^[a-z][a-z0-9-]{1,40}$")
    version: str
    title: dict[str, str]
    tradition: str
    thesis: str
    corpora: list[CorpusDecl]
    sources: list[Source]
    ontology: str = "ontology.json"
    licence: dict[str, str]
    coverage: dict[str, Any] = {}
    ui: dict[str, Any] = {}
    maintainers: list[str] = []
    budgets: dict[str, int] = {}  # optional per-pack overrides (bytes, gzip) – reviewed in PRs


class SpineUnit(_Strict):
    path: str
    n: int | None = Field(default=None, ge=1)
    verses: list[str] | None = None
    name: str | None = None

    @model_validator(mode="after")
    def _one_of(self) -> SpineUnit:
        if (self.n is None) == (self.verses is None):
            raise ValueError(f"spine unit {self.path!r}: give exactly one of n / verses")
        return self

    def verse_set(self) -> set[str]:
        return set(self.verses) if self.verses is not None else {str(i) for i in range(1, (self.n or 0) + 1)}


class Section(_Strict):
    name: str
    kind: str = "section"
    from_: str = Field(alias="from")
    to: str
    note: str | None = None
    slug: str | None = Field(default=None, pattern=r"^[a-z0-9][a-z0-9-]*$")  # story-node id when the name is English


class Spine(_Strict):
    corpus: str
    levels: list[str]
    units: list[SpineUnit]
    sections: list[Section] = []
    books: dict[str, str] = {}  # book number/slug → display name


class Prov(_Strict):
    locus: str | None = None
    to: str | None = None
    quote: str | None = None
    cite: str | None = None  # secondary (bibliographic) provenance, only where ontology allows
    by: str | None = None
    run: str | None = None
    src: str | None = None


class Node(_Strict):
    id: str
    kind: str
    label: str
    sa: str | None = None
    en: str | None = None
    cls: str | None = Field(default=None, alias="class")
    desc: str | None = None
    props: dict[str, Any] = {}
    basis: Basis
    prov: list[Prov] = []
    quality: dict[str, str] = {}
    status: Status = "auto"


class Edge(_Strict):
    s: str
    p: str
    t: str
    basis: Basis
    prov: list[Prov] = Field(min_length=1)
    why: str | None = None
    conf: float | None = Field(default=None, ge=0, le=1)
    status: Status = "auto"
    props: dict[str, Any] = {}


class Alias(_Strict):
    a: str
    t: str = "name"  # name|epithet|patronymic|matronymic|birth-name|title|vocative|later|translit
    lang: str = "sa"
    w: float | None = Field(default=None, ge=0, le=1)
    scope: str = "*"
    ambiguous: bool = False
    tradition: Literal["text", "later"] = "text"
    note: str | None = None


class AliasEntity(_Strict):
    id: str
    label: str
    kind: str
    cls: str | None = Field(default=None, alias="class")
    sa: str | None = None
    en: str | None = None
    aliases: list[Alias] = []
    note: str | None = None


class AliasRegistry(_Strict):
    contract: Literal["visvarupa.aliases/1"] = ALIAS_CONTRACT
    entities: list[AliasEntity] = []


class Segment(_Strict):
    id: str
    corpus: str
    from_: str = Field(alias="from")
    to: str
    speaker: str | None = None
    speaker_raw: str | None = None
    addressee: str | None = None
    depth: int = 0
    parent: str | None = None


class Passage(_Strict):
    locus: str
    sa: str | None = None
    dev: str | None = None
    en: str | None = None
    speaker: str | None = None
    gloss: dict[str, Any] | None = None
    meter: str | None = None
    quality: dict[str, str] = {}
    props: dict[str, Any] = {}


class EnglishLine(_Strict):
    """One verse of an English overlay (packs/<slug>/english/<source-key>/<corpus>.jsonl). `span` = [first, last]
    locus when the translator renders several verses as one sentence (each verse of the span carries it)."""
    locus: str
    en: str
    src: str = Field(pattern=r"^src:[a-z0-9][a-z0-9._-]*$")
    span: list[str] | None = Field(default=None, min_length=2, max_length=2)


# ----------------------------------------------------------------------------------------------------
@dataclass
class LoadError:
    file: str
    line: int | None
    msg: str


@dataclass
class Pack:
    root: Path
    manifest: Manifest | None = None
    ontology: dict = field(default_factory=dict)
    spines: dict[str, Spine] = field(default_factory=dict)
    nodes: list[tuple[str, int, Node]] = field(default_factory=list)
    edges: list[tuple[str, int, Edge]] = field(default_factory=list)
    aliases: AliasRegistry | None = None
    segments: list[Segment] = field(default_factory=list)
    passages: dict[str, Passage] = field(default_factory=dict)
    english: list[tuple[str, int, EnglishLine]] = field(default_factory=list)  # overlay records (file, line, rec)
    english_merged: dict[str, int] = field(default_factory=dict)  # src → verses it supplied after precedence
    errors: list[LoadError] = field(default_factory=list)

    @property
    def id(self) -> str:
        return self.manifest.id if self.manifest else self.root.name


def _rel(root: Path, p: Path) -> str:
    try:
        return p.relative_to(root).as_posix()
    except ValueError:
        return p.as_posix()


def _load_jsonl(pack: Pack, path: Path, model, sink: list, with_pos: bool = True) -> None:
    rel = _rel(pack.root, path)
    try:
        for i, rec in enumerate(read_jsonl(path), 1):
            try:
                obj = model.model_validate(rec)
                sink.append((rel, i, obj) if with_pos else obj)
            except Exception as exc:  # pydantic ValidationError → concise message
                pack.errors.append(LoadError(rel, i, _short(exc)))
    except ValueError as exc:
        pack.errors.append(LoadError(rel, None, str(exc)))


def _short(exc: Exception) -> str:
    msg = str(exc).replace("\n", " ")
    return msg[:400]


def load_pack(root: str | Path, with_passages: bool = True) -> Pack:
    root = Path(root)
    pack = Pack(root=root)
    mpath = root / "manifest.json"
    if not mpath.exists():
        pack.errors.append(LoadError("manifest.json", None, "missing manifest.json"))
        return pack
    try:
        pack.manifest = Manifest.model_validate(read_json(mpath))
    except Exception as exc:
        pack.errors.append(LoadError("manifest.json", None, _short(exc)))
        return pack
    m = pack.manifest

    opath = root / m.ontology
    if opath.exists():
        try:
            pack.ontology = read_json(opath)
        except Exception as exc:
            pack.errors.append(LoadError(m.ontology, None, _short(exc)))
    else:
        pack.errors.append(LoadError(m.ontology, None, "missing ontology file"))

    for c in m.corpora:
        sp = root / c.structure
        if not sp.exists():
            pack.errors.append(LoadError(c.structure, None, f"missing spine for corpus {c.id}"))
            continue
        try:
            pack.spines[c.id] = Spine.model_validate(read_json(sp))
        except Exception as exc:
            pack.errors.append(LoadError(c.structure, None, _short(exc)))
        if with_passages and c.passages and (root / c.passages).exists():
            plist: list = []
            for f in sorted((root / c.passages).glob("*.jsonl")):
                _load_jsonl(pack, f, Passage, plist, with_pos=False)
            for p in plist:
                pack.passages[p.locus] = p
    if with_passages:
        for f in overlay_files(root):
            _load_jsonl(pack, f, EnglishLine, pack.english)
        _merge_english(pack)

    for f in sorted((root / "nodes").glob("*.jsonl")):
        _load_jsonl(pack, f, Node, pack.nodes)
    for f in sorted((root / "edges").glob("*.jsonl")):
        _load_jsonl(pack, f, Edge, pack.edges)
    seg = root / "segments.jsonl"
    if seg.exists():
        _load_jsonl(pack, seg, Segment, pack.segments, with_pos=False)
    ap = root / "alias_registry.json"
    if ap.exists():
        try:
            pack.aliases = AliasRegistry.model_validate(read_json(ap))
        except Exception as exc:
            pack.errors.append(LoadError("alias_registry.json", None, _short(exc)))
    return pack


def _merge_english(pack: Pack) -> None:
    """Overlay English into passages: only a passage that exists, carries Sanskrit and has no `en` yet. Translator
    overlays merge before study renderings, so a public-domain translator wins every verse it covers. Records the
    gates reject (unknown or non-gloss source) are not merged."""
    srcs = {s.id: s for s in pack.manifest.sources} if pack.manifest else {}
    recs = sorted(pack.english, key=lambda x: is_study_source(srcs.get(x[2].src) or {"id": x[2].src}))
    for _, _, r in recs:  # stable sort: file order kept within each group
        ps, src = pack.passages.get(r.locus), srcs.get(r.src)
        if ps is None or not (ps.sa or ps.dev) or ps.en or src is None or src.role != "gloss" or not r.en.strip():
            continue
        ps.en = r.en
        ps.gloss = {"src": r.src, **gloss_meta(src), **({"span": list(r.span)} if r.span else {})}
        pack.english_merged[r.src] = pack.english_merged.get(r.src, 0) + 1


def json_schemas() -> dict[str, dict]:
    """JSON Schemas for non-Python tooling (written to schemas/ by `visvarupa schemas`)."""
    return {
        "manifest": Manifest.model_json_schema(by_alias=True),
        "spine": Spine.model_json_schema(by_alias=True),
        "node": Node.model_json_schema(by_alias=True),
        "edge": Edge.model_json_schema(by_alias=True),
        "alias_registry": AliasRegistry.model_json_schema(by_alias=True),
        "segment": Segment.model_json_schema(by_alias=True),
        "passage": Passage.model_json_schema(by_alias=True),
        "english": EnglishLine.model_json_schema(by_alias=True),
    }
