"""Verse-level English overlays: `packs/<slug>/english/<source-key>/<corpus>.jsonl`, one record per verse
`{"locus", "en", "src"}` (+ `span` when a translator renders several verses together), sorted by locus.

Overlays live beside the passages, so a re-ingest (`new-text --refresh`, an adapter run) never loses them.
`contract.load_pack` merges them into `passage.en` only where the passage has Sanskrit and no English yet:
a public-domain translator already in the passage (the Yoga Sūtras' Vivekananda) always wins, and a
translator's overlay is merged before any study rendering, so it wins too (CLAUDE.md rule 3, Phase 11).

A **study rendering** is English written from the committed Sanskrit by an in-agent subagent through the gloss
workqueue (`visvarupa gloss …`). Its source is declared once per pack (`STUDY_SOURCE`); it is shown as
`gloss.kind = "study"`, `gloss.status = "review"`, never as a translator's work.
"""

from __future__ import annotations

import re
from pathlib import Path
from typing import Any

from .util import read_jsonl, write_jsonl

ENGLISH_DIR = "english"
STUDY_KEY = "visvarupa-study"
STUDY_SRC = "src:visvarupa-study-en"
STUDY_AUTHOR = "Viśvarūpa study rendering"
STUDY_LICENCE = "CC BY 4.0"
STUDY_TITLE_MARK = "Study rendering · Viśvarūpa"
STUDY_TITLE = f"{STUDY_TITLE_MARK} (written from the committed Sanskrit through the gloss workqueue)"
STUDY_SOURCE: dict[str, Any] = {
    "id": STUDY_SRC, "role": "gloss", "lang": "en", "title": STUDY_TITLE, "licence": STUDY_LICENCE,
    "redistribute": True, "author": STUDY_AUTHOR,
    "notes": "English written fresh from this pack's committed Sanskrit by in-agent subagents (workqueue/GLOSS_SPEC.md); "
             "every verse is status review. Shown only where no public-domain Indian translation is aligned to the "
             "verse, and never as a translator's work.",
}

DEVANAGARI_RE = re.compile(r"[ऀ-ॿ꣠-ꣿ]")
ONLY_ELLIPSIS_RE = re.compile(r"^[\s.…]*$")


def is_study_source(src: Any) -> bool:
    """A source carrying any study-rendering marker (the gate then requires all of them)."""
    g = (lambda k: src.get(k)) if isinstance(src, dict) else (lambda k: getattr(src, k, None))
    return g("id") == STUDY_SRC or (g("author") or "") == STUDY_AUTHOR or STUDY_TITLE_MARK in (g("title") or "") \
        or "study rendering" in (g("title") or "").lower()


def study_source_problems(src: Any) -> list[str]:
    g = (lambda k: src.get(k)) if isinstance(src, dict) else (lambda k: getattr(src, k, None))
    out = []
    if g("role") != "gloss":
        out.append("role must be 'gloss'")
    if g("licence") != STUDY_LICENCE:
        out.append(f"licence must be {STUDY_LICENCE!r}")
    if g("author") != STUDY_AUTHOR:
        out.append(f"author must be {STUDY_AUTHOR!r}")
    if STUDY_TITLE_MARK not in (g("title") or ""):
        out.append(f"title must include {STUDY_TITLE_MARK!r}")
    if not g("redistribute"):
        out.append("redistribute must be true (study renderings are CC BY 4.0 graph data)")
    return out


def gloss_meta(src: Any) -> dict[str, str]:
    """`passage.gloss` kind/status for an overlay from this manifest source."""
    if is_study_source(src):
        return {"kind": "study", "status": "review"}
    return {"kind": "translation", "status": "auto"}


def overlay_files(pack_root: Path) -> list[Path]:
    d = Path(pack_root) / ENGLISH_DIR
    return sorted(d.glob("*/*.jsonl")) if d.is_dir() else []


def overlay_path(pack_root: Path, key: str, corpus: str) -> Path:
    return Path(pack_root) / ENGLISH_DIR / key / f"{corpus}.jsonl"


def read_overlay(path: Path) -> list[dict]:
    return list(read_jsonl(path)) if Path(path).exists() else []


def write_overlay(path: Path, records: list[dict]) -> int:
    """One record per verse, key-sorted (util.write_jsonl), in verse order (bg:1.2 before bg:1.10) → byte-identical
    rebuilds."""
    from .ids import parse_locus

    return write_jsonl(path, sorted(records, key=lambda r: parse_locus(r["locus"]).sort_key))
