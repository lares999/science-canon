#!/usr/bin/env python3
"""Build the normative-science pack: the seven SI defining constants.

Source: the NIST CODATA 2022 complete listing (public domain, US government).
The seven rows with "(exact)" are the defining constants of the SI since 20 May
2019: every other unit is derived from them, so this is the closest thing modern
science has to a canon — normative, dated and revocable.

Each claim is one table row, verbatim, with the unit it fixes stated in
`props.claim` (which is an interpretation, never a quote).

Usage
-----
    python3 packs/normative-science/tools/build_constants.py
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

CLAIMS = [
    {
        "verse": "1",
        "line": "hyperfine transition frequency of Cs-133",
        "symbol": "Δν(Cs)",
        "unit": "second (s)",
        "claim": "The caesium-133 hyperfine transition frequency is fixed at 9 192 631 770 Hz exactly; this fixes the second.",
    },
    {
        "verse": "2",
        "line": "speed of light in vacuum",
        "symbol": "c",
        "unit": "metre (m)",
        "claim": "The speed of light in vacuum is fixed at 299 792 458 m s⁻¹ exactly; this fixes the metre.",
    },
    {
        "verse": "3",
        "line": "Planck constant",
        "symbol": "h",
        "unit": "kilogram (kg)",
        "claim": "The Planck constant is fixed at 6.626 070 15 × 10⁻³⁴ J Hz⁻¹ exactly; this fixes the kilogram.",
    },
    {
        "verse": "4",
        "line": "elementary charge",
        "symbol": "e",
        "unit": "ampere (A)",
        "claim": "The elementary charge is fixed at 1.602 176 634 × 10⁻¹⁹ C exactly; this fixes the ampere.",
    },
    {
        "verse": "5",
        "line": "Boltzmann constant",
        "symbol": "k",
        "unit": "kelvin (K)",
        "claim": "The Boltzmann constant is fixed at 1.380 649 × 10⁻²³ J K⁻¹ exactly; this fixes the kelvin.",
    },
    {
        "verse": "6",
        "line": "Avogadro constant",
        "symbol": "N_A",
        "unit": "mole (mol)",
        "claim": "The Avogadro constant is fixed at 6.022 140 76 × 10²³ mol⁻¹ exactly; this fixes the mole.",
    },
    {
        "verse": "7",
        "line": "luminous efficacy",
        "symbol": "K_cd",
        "unit": "candela (cd)",
        "claim": "The luminous efficacy of monochromatic radiation of frequency 540 × 10¹² Hz is fixed at 683 lm W⁻¹ exactly; this fixes the candela.",
    },
]


def norm(s: str) -> str:
    return re.sub(r"\s+", " ", s.replace("\u00ad", "")).strip()


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--pack", default="packs/normative-science")
    ap.add_argument("--raw", default="data/raw/normative-science/codata-defining.txt")
    args = ap.parse_args()

    pack = Path(args.pack)
    raw = Path(args.raw)
    if not raw.exists():
        raise SystemExit(f"missing {raw}; see data/raw/normative-science/PROVENANCE.json")
    lines = [norm(ln) for ln in raw.read_text(encoding="utf-8").splitlines() if ln.strip()]

    rows = []
    for c in CLAIMS:
        hit = next((ln for ln in lines if ln.startswith(c["line"])), None)
        if not hit:
            raise SystemExit(f"line not found for {c['line']!r}")
        if "(exact)" not in hit:
            raise SystemExit(f"{c['line']!r} is not an exact defining constant: {hit!r}")
        rows.append(
            {
                "locus": f"codata:defining.{c['verse']}",
                "dev": None,
                "en": hit,
                "props": {
                    "claim": c["claim"],
                    "symbol": c["symbol"],
                    "fixes": c["unit"],
                    "work": "CODATA 2022 complete listing (NIST)",
                    "status": "established",
                    "epoch": 2022,
                    "src": "codata-defining.txt",
                },
                "quality": {"en": "verbatim; whitespace folded"},
            }
        )

    outdir = pack / "corpus" / "codata"
    outdir.mkdir(parents=True, exist_ok=True)
    for old in outdir.glob("*.jsonl"):
        old.unlink()
    (outdir / "defining.jsonl").write_text(
        "".join(json.dumps(r, ensure_ascii=False, sort_keys=True) + "\n" for r in rows), encoding="utf-8"
    )

    struct = {
        "books": {},
        "corpus": "codata",
        "levels": ["table", "section", "constant"],
        "sections": [],
        "units": [{"path": "defining", "verses": [c["verse"] for c in CLAIMS], "name": "SI defining constants"}],
    }
    (pack / "corpus" / "codata.structure.json").write_text(
        json.dumps(struct, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )

    print(f"constants {len(rows)} · all exact · every quote found in the CODATA extraction")


if __name__ == "__main__":
    main()
