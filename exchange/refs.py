"""Global references for the electronic exchange between canons.

Inside a canon a locus is `bg:2.47`. Across canons it is `visvarupa/bg:2.47`.
This module is the only place that knows both shapes.
"""
from __future__ import annotations

import re
from dataclasses import dataclass

CANON_RE = r"[a-z][a-z0-9-]*"
CORPUS_RE = r"[a-z][a-z0-9-]*"
PATH_RE = r"[a-z0-9]+(?:\.[a-z0-9]+)*"

LOCAL_RE = re.compile(rf"^(?P<corpus>{CORPUS_RE}):(?P<path>{PATH_RE})$")
GLOBAL_RE = re.compile(rf"^(?P<canon>{CANON_RE})/(?P<corpus>{CORPUS_RE}):(?P<path>{PATH_RE})$")

RELATIONS = {"equivalent", "precursor", "analogy", "contradicts"}
PREDICATES = {
    "equivalent": "EQUIVALENT_TO",
    "precursor": "PRECURSOR_OF",
    "analogy": "ANALOGOUS_TO",
    "contradicts": "CONTRADICTS",
}


class RefError(ValueError):
    pass


@dataclass(frozen=True)
class GlobalRef:
    canon: str
    corpus: str
    path: str

    def __str__(self) -> str:
        return f"{self.canon}/{self.corpus}:{self.path}"

    @property
    def local(self) -> str:
        return f"{self.corpus}:{self.path}"


def parse_global(s: str) -> GlobalRef:
    m = GLOBAL_RE.match(s.strip())
    if not m:
        raise RefError(f"bad global ref {s!r} (expected canon/corpus:path)")
    return GlobalRef(m["canon"], m["corpus"], m["path"])


def parse_local(s: str) -> tuple[str, str]:
    m = LOCAL_RE.match(s.strip())
    if not m:
        raise RefError(f"bad local locus {s!r} (expected corpus:path)")
    return m["corpus"], m["path"]


def is_local(s: str) -> bool:
    return bool(LOCAL_RE.match(s.strip()))
