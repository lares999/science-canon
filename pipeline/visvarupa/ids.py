"""Identity grammar: verse addresses (loci) and entity ids. See docs/ARCHITECTURE.md §2.

Locus   = <corpus>:<seg>(.<seg>)*[pada]      e.g. mbh:6.24.47  vr:2.64.53  up:katha.1.2.19  ks:ss.1.1  bg:2.47ab
Entity  = <pack>:<kind>/<slug>               e.g. mbh:person/bhishma  canon:concept/dharma
"""

from __future__ import annotations

import re
from dataclasses import dataclass

CORPUS_RE = r"[a-z][a-z0-9-]{0,15}"
_SEG = r"(?:[0-9]+|[a-z][a-z0-9]*)"
LOCUS_RE = re.compile(rf"^(?P<corpus>{CORPUS_RE}):(?P<path>{_SEG}(?:\.{_SEG})*?)(?P<pada>[a-f]{{1,2}})?$")
PACK_RE = r"[a-z][a-z0-9]{1,11}"
ENTITY_RE = re.compile(rf"^(?P<pack>{PACK_RE}):(?P<kind>[a-z][a-z_]*)/(?P<slug>[a-z0-9][a-z0-9-]*)$")
PRED_RE = re.compile(r"^[A-Z][A-Z0-9_]*$")


class IdError(ValueError):
    pass


@dataclass(frozen=True, slots=True)
class Locus:
    corpus: str
    path: tuple[str, ...]
    pada: str = ""

    @property
    def unit(self) -> str:
        """Container path (everything but the last segment): the spine unit the verse lives in."""
        return ".".join(self.path[:-1])

    @property
    def verse(self) -> str:
        return self.path[-1]

    @property
    def sort_key(self) -> tuple:
        return (self.corpus, *[(0, int(p), "") if p.isdigit() else (1, 0, p) for p in self.path], self.pada)

    def __str__(self) -> str:
        return f"{self.corpus}:{'.'.join(self.path)}{self.pada}"

    def without_pada(self) -> Locus:
        return Locus(self.corpus, self.path, "")

    def as_fields(self) -> dict:
        """Explicit {corpus, book, chapter, verse} view for Itihāsa-style 3-level loci."""
        p = self.path
        out = {"corpus": self.corpus, "verse": p[-1]}
        if len(p) >= 2:
            out["chapter"] = p[-2]
        if len(p) >= 3:
            out["book"] = ".".join(p[:-2])
        return out


def parse_locus(s: str) -> Locus:
    if not isinstance(s, str):
        raise IdError(f"locus must be a string, got {type(s).__name__}")
    m = LOCUS_RE.match(s)
    if not m:
        raise IdError(f"bad locus {s!r} (expected corpus:seg.seg… e.g. mbh:6.24.47)")
    path = tuple(m["path"].split("."))
    if any(p.isdigit() and len(p) > 1 and p.startswith("0") for p in path):
        raise IdError(f"locus {s!r} must be unpadded (mbh:6.24.47, not mbh:06.024.047)")
    if not path[-1].isdigit():
        raise IdError(f"locus {s!r} must end in a numeric verse")
    if any(not p.isdigit() for p in path[1:]):
        raise IdError(f"locus {s!r}: only the first segment may be a text slug (up:katha.1.2.19)")
    return Locus(m["corpus"], path, m["pada"] or "")


def is_locus(s: str) -> bool:
    return isinstance(s, str) and "/" not in s and bool(LOCUS_RE.match(s))


@dataclass(frozen=True, slots=True)
class EntityId:
    pack: str
    kind: str
    slug: str

    def __str__(self) -> str:
        return f"{self.pack}:{self.kind}/{self.slug}"


def parse_entity(s: str) -> EntityId:
    m = ENTITY_RE.match(s) if isinstance(s, str) else None
    if not m:
        raise IdError(f"bad entity id {s!r} (expected pack:kind/slug e.g. mbh:person/bhishma)")
    return EntityId(m["pack"], m["kind"], m["slug"])


def is_entity(s: str) -> bool:
    return isinstance(s, str) and bool(ENTITY_RE.match(s))


def make_locus(corpus: str, *path: object, pada: str = "") -> str:
    loc = f"{corpus}:{'.'.join(str(p) for p in path)}{pada}"
    parse_locus(loc)
    return loc
