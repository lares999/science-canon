#!/usr/bin/env python3
"""Publish a canon's relations as an exchange bundle.

Collects `bridges.jsonl` from one pack, several packs, or every pack under
`--packs`, and writes the pair the receiver needs:

    <canon>-<date>.jsonl    one relation per line, both endpoints global
    <canon>-<date>.json      manifest with record count, file name and sha256

The hash is computed over the exact bytes of the JSONL, so a mirror can be
checked without contacting the publisher.

A canon may only assert relations whose **subject** is one of its own loci; the
object may point into any canon. That is the one asymmetry the exchange needs.

Usage
-----
    python3 exchange/publish.py packs/science-pilot --canon science --out exchange/out
    python3 exchange/publish.py --all --canon science --out exchange/out
    python3 exchange/publish.py packs/a packs/b --canon science --out exchange/out \
        --url https://example.org/exchange/science-2026-12-04.jsonl
"""
from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from refs import RELATIONS, RefError, parse_global  # noqa: E402

CONTRACT = "visvarupa.exchange/1"


def collect(packs: list[Path]) -> list[dict]:
    records: list[dict] = []
    for pack in packs:
        src = pack / "bridges.jsonl"
        if not src.exists():
            continue
        for i, line in enumerate(src.read_text(encoding="utf-8").splitlines(), 1):
            if line.strip():
                records.append({"__src": f"{src}:{i}", "rec": json.loads(line)})
    return records


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("packs", nargs="*", help="pack directories; with --all, ignored")
    ap.add_argument("--all", action="store_true", help="every pack under --packs-root")
    ap.add_argument("--packs-root", default="packs")
    ap.add_argument("--canon", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--url", default=None)
    ap.add_argument("--date", default=dt.date.today().isoformat())
    args = ap.parse_args()

    if args.all:
        targets = sorted(p for p in Path(args.packs_root).iterdir() if (p / "bridges.jsonl").exists())
    else:
        targets = [Path(p) for p in args.packs]
    if not targets:
        raise SystemExit("no pack with a bridges.jsonl given")

    out_records = []
    internal: list[str] = []
    for item in collect(targets):
        where, b = item["__src"], item["rec"]
        try:
            s = parse_global(b["s"]) if "/" in b["s"] else parse_global(f"{args.canon}/{b['s']}")
            t = parse_global(b["t"]) if "/" in b["t"] else parse_global(f"{args.canon}/{b['t']}")
        except RefError as exc:
            raise SystemExit(f"{where}: {exc}")
        if s.canon != args.canon:
            raise SystemExit(f"{where}: subject {s} is not in this canon; publish only relations you assert")
        if s == t:
            raise SystemExit(f"{where}: self-relation {s}")
        if s.canon == t.canon == args.canon:
            # internal relation: both ends are ours, so the other canon has no stake
            internal.append(b["id"] if "id" in b else where)
            continue
        if b.get("relation") not in RELATIONS:
            raise SystemExit(f"{where}: unknown relation {b.get('relation')!r}")
        if not (b.get("why") or "").strip():
            raise SystemExit(f"{where}: relation without why")
        out_records.append(
            {
                "contract": CONTRACT,
                "canon": args.canon,
                "s": str(s),
                "t": str(t),
                "relation": b["relation"],
                "why": b["why"].strip(),
                "status": "review",
            }
        )

    seen: set[tuple[str, str, str]] = set()
    unique = []
    for r in out_records:
        key = (r["s"], r["t"], r["relation"])
        if key not in seen:
            seen.add(key)
            unique.append(r)

    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    name = f"{args.canon}-{args.date}"
    body = "".join(json.dumps(r, ensure_ascii=False, sort_keys=True) + "\n" for r in unique)
    data = body.encode("utf-8")
    (out / f"{name}.jsonl").write_bytes(data)

    manifest = {
        "contract": CONTRACT,
        "canon": args.canon,
        "generated": dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z"),
        "records": len(unique),
        "file": f"{name}.jsonl",
        "sha256": hashlib.sha256(data).hexdigest(),
    }
    if args.url:
        manifest["url"] = args.url
    (out / f"{name}.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    print(
        f"{len(targets)} pack(s) · {len(unique)} exported, {len(internal)} internal skipped · "
        f"{name}.jsonl (sha256 {manifest['sha256'][:16]}…)"
    )


if __name__ == "__main__":
    main()
