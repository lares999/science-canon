"""Itihāsa (Mahābhārata, Rāmāyaṇa) acquisition, staging, alignment, tagging and workqueues."""

from pathlib import Path

from ..util import repo_root


def data_dir() -> Path:
    return repo_root() / "data"


def raw_dir(source: str | None = None) -> Path:
    d = data_dir() / "raw"
    return d / source if source else d


def staged_db() -> Path:
    return data_dir() / "staged" / "itihasa.duckdb"
