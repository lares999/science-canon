#!/usr/bin/env python3
"""Build the normative-science pack.

Two corpora, both public domain (NIST, US government):

* `codata` — the seven SI defining constants, one row each from the CODATA 2022
  complete listing, restricted to rows marked `(exact)`;
* `si` — the seven base-unit definitions in their 2019 wording, from NIST's
  "Definitions of SI Base Units" page. The BIPM brochure is the normative
  original but is © BIPM; the NIST page is the public-domain carrier.

Relations: each constant `DEFINES` the unit it fixes, plus one `ANALOGOUS_TO`
between the definition of the second and the Sūrya-Siddhānta's definition of the
day. Every quote is checked against the fetched extraction before writing.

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

CONSTANTS = [
    ("hyperfine transition frequency of Cs-133", "Δν(Cs)", "second (s)",
     "The caesium-133 hyperfine transition frequency is fixed at 9 192 631 770 Hz exactly; this fixes the second."),
    ("speed of light in vacuum", "c", "metre (m)",
     "The speed of light in vacuum is fixed at 299 792 458 m s⁻¹ exactly; this fixes the metre."),
    ("Planck constant", "h", "kilogram (kg)",
     "The Planck constant is fixed at 6.626 070 15 × 10⁻³⁴ J Hz⁻¹ exactly; this fixes the kilogram."),
    ("elementary charge", "e", "ampere (A)",
     "The elementary charge is fixed at 1.602 176 634 × 10⁻¹⁹ C exactly; this fixes the ampere."),
    ("Boltzmann constant", "k", "kelvin (K)",
     "The Boltzmann constant is fixed at 1.380 649 × 10⁻²³ J K⁻¹ exactly; this fixes the kelvin."),
    ("Avogadro constant", "N_A", "mole (mol)",
     "The Avogadro constant is fixed at 6.022 140 76 × 10²³ mol⁻¹ exactly; this fixes the mole."),
    ("luminous efficacy", "K_cd", "candela (cd)",
     "The luminous efficacy of monochromatic radiation of frequency 540 × 10¹² Hz is fixed at 683 lm W⁻¹ exactly; this fixes the candela."),
]

# One unit definition per line, in the same order as CONSTANTS.
UNITS = ["second", "meter", "kilogram", "ampere", "kelvin", "mole", "candela"]


def norm(s: str) -> str:
    return re.sub(r"\s+", " ", s.replace("\u00ad", "")).strip()


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--pack", default="packs/normative-science")
    ap.add_argument("--raw", default="packs/normative-science/sources")
    args = ap.parse_args()

    pack = Path(args.pack)
    raw = Path(args.raw)
    const_file = raw / "codata-defining.txt"
    def_file = raw / "si-definitions.txt"
    for f in (const_file, def_file):
        if not f.exists():
            raise SystemExit(f"missing {f}; see data/raw/normative-science/PROVENANCE.json")

    const_lines = [norm(ln) for ln in const_file.read_text(encoding="utf-8").splitlines() if ln.strip()]
    def_lines = [norm(ln) for ln in def_file.read_text(encoding="utf-8").splitlines() if ln.strip()]
    if len(def_lines) != len(UNITS):
        raise SystemExit(f"{def_file}: {len(def_lines)} definitions, expected {len(UNITS)}")

    # ---------------------------------------------------------------- codata
    rows = []
    for n, (name, symbol, unit, claim) in enumerate(CONSTANTS, 1):
        hit = next((ln for ln in const_lines if ln.startswith(name)), None)
        if not hit:
            raise SystemExit(f"constant row not found: {name!r}")
        if "(exact)" not in hit:
            raise SystemExit(f"{name!r} is not an exact defining constant: {hit!r}")
        rows.append(
            {
                "locus": f"codata:defining.{n}",
                "dev": None,
                "en": hit,
                "props": {
                    "claim": claim,
                    "symbol": symbol,
                    "fixes": unit,
                    "work": "CODATA 2022 complete listing (NIST)",
                    "status": "established",
                    "epoch": 2022,
                    "src": "codata-defining.txt",
                },
                "quality": {"en": "verbatim; whitespace folded"},
            }
        )
    _write_corpus(pack, "codata", "defining", "SI defining constants", rows,
                  levels=["table", "section", "constant"])

    # ---------------------------------------------------------------- si
    drows = []
    for n, (name, line) in enumerate(zip(UNITS, def_lines), 1):
        drows.append(
            {
                "locus": f"si:base.{n}",
                "dev": None,
                "en": line,
                "props": {
                    "claim": f"The {name} is defined by fixing the constant named in the text.",
                    "unit": name,
                    "work": "Definitions of SI Base Units (NIST)",
                    "status": "established",
                    "epoch": 2019,
                    "src": "si-definitions.txt",
                },
                "quality": {"en": "verbatim; HTML tags stripped, whitespace folded"},
            }
        )
    _write_corpus(pack, "si", "base", "SI base-unit definitions", drows,
                  levels=["document", "section", "definition"])

    # ---------------------------------------------------------------- bridges
    bridges = []
    for n in range(1, 8):
        bridges.append(
            {
                "id": f"norm-def-{n:02d}",
                "s": f"codata:defining.{n}",
                "t": f"si:base.{n}",
                "p": "DEFINES",
                "relation": "defines",
                "basis": "editorial",
                "status": "review",
                "why": "Explicit-constant definition: the fixed numerical value of this constant is what makes the unit "
                       "what it is. The constant row states the value; the definition states that the value defines the unit.",
            }
        )
    bridges.append(
        {
            "id": "norm-001",
            "s": "codata:defining.1",
            "t": "in:surya.1.12",
            "p": "ANALOGOUS_TO",
            "relation": "analogy",
            "basis": "editorial",
            "status": "review",
            "why": "Both are normative definitions of a time unit by counting a repeatable natural cycle: the SI fixes "
                   "the second by 9 192 631 770 caesium transitions, the Sūrya-Siddhānta fixes the day by sixty nādīs of "
                   "the rotating heaven. The form of the definition is the same — a counted cycle made the unit — and "
                   "that is where the analogy ends: one cycle is atomic and the other celestial, and the Siddhānta has no "
                   "notion of an invariant atomic frequency. Not equivalent, not a precursor: a shared grammar of definition.",
        }
    )
    (pack / "bridges.jsonl").write_text(
        "".join(json.dumps(b, ensure_ascii=False, sort_keys=True) + "\n" for b in bridges), encoding="utf-8"
    )

    print(f"constants {len(rows)} · definitions {len(drows)} · bridges {len(bridges)} · every quote found in its extraction")


def _write_corpus(pack: Path, cid: str, unit: str, name: str, rows: list[dict], levels: list[str]) -> None:
    outdir = pack / "corpus" / cid
    outdir.mkdir(parents=True, exist_ok=True)
    for old in outdir.glob("*.jsonl"):
        old.unlink()
    (outdir / f"{unit}.jsonl").write_text(
        "".join(json.dumps(r, ensure_ascii=False, sort_keys=True) + "\n" for r in rows), encoding="utf-8"
    )
    verses = [r["locus"].rsplit(".", 1)[1] for r in rows]
    struct = {
        "books": {},
        "corpus": cid,
        "levels": levels,
        "sections": [],
        "units": [{"path": unit, "verses": verses, "name": name}],
    }
    (pack / "corpus" / f"{cid}.structure.json").write_text(
        json.dumps(struct, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )


if __name__ == "__main__":
    main()
