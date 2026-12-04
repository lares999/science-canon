"""Small shared helpers: deterministic JSON/JSONL I/O, hashing, sizes, console output."""

from __future__ import annotations

import gzip
import hashlib
import sys
import unicodedata
from collections.abc import Iterable, Iterator
from pathlib import Path
from typing import Any

import orjson

_SORTED = orjson.OPT_SORT_KEYS
_PRETTY = orjson.OPT_SORT_KEYS | orjson.OPT_INDENT_2


def nfc(s: str) -> str:
    return unicodedata.normalize("NFC", s)


def dumps(obj: Any) -> bytes:
    """Compact, key-sorted JSON (one JSONL line, without the newline)."""
    return orjson.dumps(obj, option=_SORTED)


def read_json(path: str | Path) -> Any:
    return orjson.loads(Path(path).read_bytes())


def write_json(path: str | Path, obj: Any, pretty: bool = True) -> None:
    p = Path(path)
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_bytes(orjson.dumps(obj, option=_PRETTY if pretty else _SORTED) + b"\n")


def read_jsonl(path: str | Path) -> Iterator[dict]:
    with open(path, "rb") as fh:
        for i, line in enumerate(fh, 1):
            line = line.strip()
            if not line:
                continue
            try:
                yield orjson.loads(line)
            except orjson.JSONDecodeError as exc:  # surface file:line for contributors
                raise ValueError(f"{path}:{i}: invalid JSON ({exc})") from exc


def write_jsonl(path: str | Path, records: Iterable[dict], sort_key: str | None = None) -> int:
    """Write records one per line, key-sorted, optionally sorted by a field → byte-stable diffs."""
    recs = list(records)
    if sort_key:
        recs.sort(key=lambda r: str(r.get(sort_key, "")))
    p = Path(path)
    p.parent.mkdir(parents=True, exist_ok=True)
    with open(p, "wb") as fh:
        fh.writelines(dumps(r) + b"\n" for r in recs)
    return len(recs)


def sha256_bytes(b: bytes) -> str:
    return hashlib.sha256(b).hexdigest()


def sha256_file(path: str | Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def gz_size(b: bytes) -> int:
    return len(gzip.compress(b, compresslevel=9, mtime=0))


def emit(obj: Any) -> None:
    """Compact JSON to stdout (agents/CI parse this); UTF-8 regardless of console code page."""
    sys.stdout.buffer.write(orjson.dumps(obj, option=_SORTED) + b"\n")
    sys.stdout.flush()


def log(msg: str) -> None:
    sys.stderr.buffer.write((msg + "\n").encode("utf-8", "replace"))
    sys.stderr.flush()


def repo_root(start: Path | None = None) -> Path:
    p = (start or Path.cwd()).resolve()
    for cand in [p, *p.parents]:
        if (cand / "pyproject.toml").exists() and (cand / "packs").exists():
            return cand
    return Path(__file__).resolve().parents[2]
