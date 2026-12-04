#!/usr/bin/env python3
"""Publish a canon's relations as an exchange bundle.

Reads `<pack>/bridges.jsonl` (pack-local relations) and writes the pair the receiver needs:

    <canon>-<date>.jsonl    one relation per line, both endpoints global
    <canon>-<date>.json      manifest with record count, file name and sha256

The hash is computed over the exact bytes of the JSONL, so a mirror can be checked
without contacting the publisher.

Usage
-----
    python3 exchange/publish.py packs/science-pilot --canon science --out exchange/out
    python3 exchange/publish.py packs/science-pilot --canon science --out exchange/out \
        --url https://science.example.org/exchange/science-2026-12-04.jsonl
"""
from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from refs import RELATIONS, RefError, parse_global, parse_local  # noqa: E402

CONTRACT = "visvarupa.exchange/1"


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("pack")
    ap.add_argument("--canon", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--url", default=None)
    ap.add_argument("--date", default=dt.date.today().isoformat())
    args = ap.parse_args()

    src = Path(args.pack) / "bridges.jsonl"
    if not src.exists():
        raise SystemExit(f"no bridges.jsonl in {args.pack}")

    records = []
    for i, line in enumerate(src.read_text(encoding="utf-8").splitlines(), 1):
        if not line.strip():
            continue
        b = json.loads(line)
        try:
            s = parse_global(b["s"]) if "/" in b["s"] else parse_global(f"{args.canon}/{b['s']}")
            t = parse_global(b["t"]) if "/" in b["t"] else parse_global(f"{args.canon}/{b['t']}")
        except RefError as exc:
            raise SystemExit(f"{src}:{i}: {exc}")
        # A canon speaks about its own loci; the other end may belong to any canon.
        # That is the only asymmetry the exchange needs: the asserting side is local.
        if s.canon != args.canon:
            raise SystemExit(
                f"{src}:{i}: subject {s} is not in this canon; publish only relations you assert"
            )
        if s == t:
            raise SystemExit(f"{src}:{i}: self-relation {s}")
        if b.get("relation") not in RELATIONS:
            raise SystemExit(f"{src}:{i}: unknown relation {b.get('relation')!r}")
        if not (b.get("why") or "").strip():
            raise SystemExit(f"{src}:{i}: relation without why")
        records.append(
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

    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    name = f"{args.canon}-{args.date}"
    body = "".join(json.dumps(r, ensure_ascii=False, sort_keys=True) + "\n" for r in records)
    data = body.encode("utf-8")
    (out / f"{name}.jsonl").write_bytes(data)

    manifest = {
        "contract": CONTRACT,
        "canon": args.canon,
        "generated": dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z"),
        "records": len(records),
        "file": f"{name}.jsonl",
        "sha256": hashlib.sha256(data).hexdigest(),
    }
    if args.url:
        manifest["url"] = args.url
    (out / f"{name}.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    print(f"published {len(records)} relation(s) as {name}.jsonl (sha256 {manifest['sha256'][:16]}…)")


if __name__ == "__main__":
    main()
