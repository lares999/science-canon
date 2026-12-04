#!/usr/bin/env python3
"""Round-trip test for the exchange protocol, on synthetic canons.

Builds two throw-away canons with one locus each, publishes a relation from one,
ingests it into the other, and checks the stored record. The loci are obviously
synthetic (`x:1.1`, `y:2.2`): this proves the mechanism, it does not assert a
scholarly relation.
"""
from __future__ import annotations

import json
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent


def canon(root: Path, name: str, corpus: str, locus: str, bridges: list[dict] | None = None) -> None:
    pack = root / "packs" / "p"
    (pack / "corpus" / corpus).mkdir(parents=True, exist_ok=True)
    (pack / "manifest.json").write_text(
        json.dumps(
            {
                "id": name[:3],
                "slug": "p",
                "version": "0.1.0",
                "title": {"en": "fixture"},
                "tradition": "fixture",
                "thesis": "fixture",
                "licence": {"graph": "CC-BY-4.0", "text": "fixture"},
                "corpora": [
                    {
                        "id": corpus,
                        "title": "c",
                        "edition": "fixture",
                        "levels": ["a", "b"],
                        "structure": f"corpus/{corpus}.structure.json",
                        "passages": f"corpus/{corpus}",
                        "sources": [],
                    }
                ],
                "sources": [],
            }
        ),
        encoding="utf-8",
    )
    c, path = locus.split(":", 1)
    (pack / "corpus" / c / f"{path.split('.')[0]}.jsonl").write_text(
        json.dumps({"locus": locus, "en": "fixture claim"}) + "\n", encoding="utf-8"
    )
    if bridges is not None:
        (pack / "bridges.jsonl").write_text(
            "".join(json.dumps(b) + "\n" for b in bridges), encoding="utf-8"
        )


def run(*args: str) -> str:
    return subprocess.run([sys.executable, *args], check=True, capture_output=True, text=True).stdout


def main() -> None:
    with tempfile.TemporaryDirectory() as td:
        root = Path(td)
        west, east = root / "west", root / "east"
        canon(west, "west", "x", "x:1.1", bridges=[
            {"id": "t1", "s": "x:1.1", "t": "east/y:2.2", "relation": "analogy", "why": "fixture argument"}
        ])
        canon(east, "east", "y", "y:2.2")

        out = root / "out"
        print(run(str(HERE / "publish.py"), str(west / "packs" / "p"), "--canon", "west", "--out", str(out)).strip())
        bundle = next(out.glob("*.json"))
        print(run(str(HERE / "ingest.py"), str(bundle), "--canon", "east",
                  "--packs", str(east / "packs"),
                  "--out", str(east / "bridges" / "electronic")).strip())

        stored = json.loads((east / "bridges" / "electronic" / "west.jsonl").read_text(encoding="utf-8").splitlines()[0])
        assert stored["s"] == "y:2.2", stored
        assert stored["remote"] == "west/x:1.1", stored
        assert stored["status"] == "review", stored
        assert stored["relation"] == "analogy", stored

        # tampering must be refused before parsing
        bad = root / "bad"
        shutil.copytree(out, bad)
        b = next(bad.glob("*.jsonl"))
        b.write_bytes(b.read_bytes() + b" ")
        r = subprocess.run(
            [sys.executable, str(HERE / "ingest.py"), str(next(bad.glob("*.json"))),
             "--canon", "east", "--packs", str(east / "packs"),
             "--out", str(east / "bridges" / "electronic")],
            capture_output=True, text=True,
        )
        assert r.returncode != 0 and "sha256 mismatch" in (r.stderr + r.stdout), r
        print("round-trip ok · tampered bundle refused")


if __name__ == "__main__":
    main()
