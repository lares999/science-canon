#!/usr/bin/env python3
"""Ingest an exchange bundle from another canon.

Verifies the sha256 **before** parsing, keeps only records with exactly one local
endpoint, checks that the local locus exists in this canon's spine, and stores the
result under `bridges/electronic/<remote-canon>.jsonl`.

Nothing is merged and nothing is approved: every ingested relation enters as
`review`, and the sender's own status is ignored.

Usage
-----
    python3 exchange/ingest.py exchange/out/science-2026-12-04.json --canon visvarupa --packs packs
    python3 exchange/ingest.py https://…/science-2026-12-04.json --canon visvarupa --packs packs
"""
from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import json
import sys
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from refs import RELATIONS, RefError, parse_global  # noqa: E402

CONTRACT = "visvarupa.exchange/1"


def read_source(target: str) -> tuple[dict, bytes]:
    if target.startswith(("http://", "https://")):
        with urllib.request.urlopen(target, timeout=30) as r:
            manifest = json.loads(r.read().decode("utf-8"))
        base = target.rsplit("/", 1)[0]
        with urllib.request.urlopen(f"{base}/{manifest['file']}", timeout=60) as r:
            data = r.read()
        return manifest, data
    path = Path(target)
    manifest = json.loads(path.read_text(encoding="utf-8"))
    return manifest, (path.parent / manifest["file"]).read_bytes()


def local_loci(packs: Path) -> set[str]:
    loci: set[str] = set()
    for mf in sorted(packs.glob("*/manifest.json")):
        m = json.loads(mf.read_text(encoding="utf-8"))
        for c in m.get("corpora") or []:
            if not c.get("passages"):
                continue
            for f in (mf.parent / c["passages"]).glob("*.jsonl"):
                for line in f.read_text(encoding="utf-8").splitlines():
                    if line.strip():
                        rec = json.loads(line)
                        if rec.get("locus"):
                            loci.add(rec["locus"])
    return loci


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("source", help="manifest path or https URL")
    ap.add_argument("--canon", required=True)
    ap.add_argument("--packs", default="packs")
    ap.add_argument("--out", default="bridges/electronic")
    args = ap.parse_args()

    manifest, data = read_source(args.source)
    if manifest.get("contract") != CONTRACT:
        raise SystemExit(f"unsupported contract {manifest.get('contract')!r}")
    digest = hashlib.sha256(data).hexdigest()
    if digest != manifest.get("sha256"):
        raise SystemExit(f"sha256 mismatch: bundle says {manifest.get('sha256')}, bytes hash to {digest}")

    remote = manifest["canon"]
    if remote == args.canon:
        raise SystemExit(f"bundle is from {remote!r}, which is this canon; nothing to ingest")

    spine = local_loci(Path(args.packs))
    accepted, rejected = [], []
    for line in data.decode("utf-8").splitlines():
        if not line.strip():
            continue
        rec = json.loads(line)
        try:
            s, t = parse_global(rec["s"]), parse_global(rec["t"])
        except RefError as exc:
            rejected.append((rec.get("s"), str(exc)))
            continue
        if rec.get("relation") not in RELATIONS:
            rejected.append((rec.get("s"), f"unknown relation {rec.get('relation')!r}"))
            continue
        if not (rec.get("why") or "").strip():
            rejected.append((rec.get("s"), "no why"))
            continue
        local = [r for r in (s, t) if r.canon == args.canon]
        if len(local) != 1:
            rejected.append((rec.get("s"), f"{len(local)} local endpoints, need exactly 1"))
            continue
        if local[0].local not in spine:
            rejected.append((rec.get("s"), f"local locus {local[0].local} not in this spine"))
            continue
        other = t if local[0] is s else s
        accepted.append(
            {
                "s": local[0].local,
                "remote": str(other),
                "relation": rec["relation"],
                "why": rec["why"].strip(),
                "status": "review",
                "source_canon": remote,
                "bundle_sha256": digest,
                "received": dt.date.today().isoformat(),
            }
        )

    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    dest = out / f"{remote}.jsonl"
    existing = []
    if dest.exists():
        existing = [json.loads(l) for l in dest.read_text(encoding="utf-8").splitlines() if l.strip()]
    seen = {(r["s"], r["remote"], r["relation"]) for r in existing}
    merged = existing + [r for r in accepted if (r["s"], r["remote"], r["relation"]) not in seen]
    dest.write_text("".join(json.dumps(r, ensure_ascii=False, sort_keys=True) + "\n" for r in merged), encoding="utf-8")

    print(f"bundle {remote} · sha256 ok · {len(accepted)} accepted, {len(rejected)} rejected")
    for s, why in rejected[:10]:
        print(f"  rejected {s}: {why}")
    print(f"-> {dest} ({len(merged)} relation(s) after merge)")


if __name__ == "__main__":
    main()
