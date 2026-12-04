#!/usr/bin/env python3
"""Build the science-pilot corpus from public-domain sources, verifying every quote.

Two corpora:

* `in` — Indian claims, from Thibaut's *On the Śulvasūtras* (1875) and Burgess's
  *Translation of the Sûrya-Siddhânta* (1860);
* `we` — Western claims, from Todhunter's *Euclid* (1872) and Herschel's
  *Outlines of Astronomy* (1893).

Every source is public domain **worldwide** (authors died 1914, 1870, 1884 and
1871), so the passages are committed. Clark's 1930 Āryabhaṭīya is deliberately
not used: the author died in 1960, so the translation is public domain in India
and the US but not yet in the EU. See TODO_REPAIR.

Every quote is checked as a substring of the fetched source (whitespace folded,
line-end hyphens repaired) before anything is written; a quote that cannot be
found is a hard error, never a warning. That is the same invariant gate G6
enforces later.

Usage
-----
    python3 packs/science-pilot/tools/build_claims.py
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

RAW = "packs/science-pilot/sources"

CLAIMS = [
    {
        "corpus": "in",
        "unit": "baudhayana.1",
        "verse": "48",
        "quote": "The cord stretched in the diagonal of an oblong produces both (areas) which the cords "
        "forming the longer and the shorter side of an oblong produce separately.",
        "work": "Baudhāyana Śulbasūtra 1.48",
        "claim": "The square on the diagonal of a rectangle equals the two squares on its sides.",
        "status": "established",
        "epoch": -600,
        "source": "thibaut_sulvasutras_1875.txt",
        "note": "Thibaut's translation, p. 234.",
    },
    {
        "corpus": "in",
        "unit": "baudhayana.1",
        "verse": "61",
        "quote": "Increase the measure by its third part and this third by itsown fourth less the "
        "thirty-fourth part of that fourth",
        "work": "Baudhāyana Śulbasūtra 1.61",
        "claim": "Rational approximation to √2: 1 + 1/3 + 1/(3·4) − 1/(3·4·34).",
        "status": "established",
        "epoch": -600,
        "source": "thibaut_sulvasutras_1875.txt",
        "note": "Thibaut's translation, p. 239; 'itsown' is the source's word spacing.",
    },
    {
        "corpus": "in",
        "unit": "surya.1",
        "verse": "12",
        "quote": "And sixty nadis make a sidereal day and night.",
        "work": "Sūrya-Siddhānta 1.12 (Burgess)",
        "claim": "The sidereal day is the unit of time; sixty nādīs make one.",
        "status": "established",
        "epoch": 500,
        "source": "burgess_suryasiddhanta_1860.txt",
        "note": "Burgess's translation, p. 5.",
    },
    {
        "corpus": "in",
        "unit": "suryanote",
        "verse": "1",
        "quote": "the general law that everything must be made to revolve about the earth as a centre",
        "work": "Burgess, note to the Sūrya-Siddhānta (1860)",
        "claim": "The system requires every heavenly body to revolve about the earth as its centre.",
        "status": "superseded",
        "epoch": 500,
        "source": "burgess_suryasiddhanta_1860.txt",
        "note": "Burgess's own summary of the treatise's premise, not a translated verse; the note says so.",
    },
    {
        "corpus": "we",
        "unit": "euclid.1",
        "verse": "47",
        "quote": "In any right-angled triangle, the square which is de-scribed on the side subtending the "
        "right angle is equal to the squares described on the sides which contain the right angle.",
        "work": "Euclid, Elements I.47 (Todhunter)",
        "claim": "In a right triangle the square on the hypotenuse equals the sum of the squares on the legs.",
        "status": "established",
        "epoch": -300,
        "source": "todhunter_euclid_1872.txt",
        "note": "The source prints 'de-scribed' across a line break; the quote keeps the hyphen as printed.",
    },
    {
        "corpus": "we",
        "unit": "herschel.1",
        "verse": "2",
        "quote": "the earth on which he stands, and which has served for ages as the unshaken foundation of "
        "the firmest structures, either of art or nature, is divested by the astronomer of its attribute of "
        "fixity",
        "work": "Herschel, Outlines of Astronomy, Introduction §2 (1849)",
        "claim": "The earth rotates on its axis; its fixity is an appearance, not a fact.",
        "status": "established",
        "epoch": 1849,
        "source": "herschel_outlines_1893.txt",
        "note": "The quote stops before the source's 'fixity.,' (an OCR artefact of the comma).",
    },
    {
        "corpus": "we",
        "unit": "herschel.1",
        "verse": "144",
        "quote": "all the stars are found to be unanimous in giving the same exact duration of 23h 56' 4-09\", "
        "for the sidereal day ; which, therefore, we cannot hesitate to receive as the period in which the "
        "earth makes one revolution on its axis.",
        "work": "Herschel, Outlines of Astronomy, art. 144 (1849)",
        "claim": "The sidereal day (23h 56m 4.09s) is the period of one rotation of the earth.",
        "status": "established",
        "epoch": 1849,
        "source": "herschel_outlines_1893.txt",
        "note": "Article 144.",
    },
]

BRIDGES = [
    {
        "id": "sci-001",
        "s": "in:baudhayana.1.48",
        "t": "we:euclid.1.47",
        "relation": "equivalent",
        "why": "The two propositions state the same theorem: the square on the diagonal of a rectangle equals the "
        "squares on its two sides. Thibaut, who translated the Śulbasūtra passage, says so explicitly: the two "
        "Śulba propositions 'when taken together, express the same thing that is enunciated in the proposition of "
        "Pythagoras'. The Indian statement is a rope rule, the Greek one a proof: same content, different epistemic "
        "form.",
    },
    {
        "id": "sci-002",
        "s": "in:surya.1.12",
        "t": "we:herschel.1.144",
        "relation": "equivalent",
        "why": "Both define the sidereal day as the period of one rotation of the earth: Burgess's Sūrya-Siddhānta "
        "counts sixty nādīs to it, Herschel gives 23h 56m 4.09s and says in as many words that this is 'the period "
        "in which the earth makes one revolution on its axis'. The unit is the same; only the metrology differs "
        "(nādīs vs hours), and the values agree: 60 nādīs of 24 minutes = 24 sidereal hours.",
    },
    {
        "id": "sci-003",
        "s": "in:surya.1.12",
        "t": "visvarupa/rv:1.164.11",
        "relation": "analogy",
        "why": "Both make time a numbered wheel: the Vedic riddle counts twelve spokes and seven hundred and twenty paired sons (days and nights) on the wheel of ṛta, the Siddhānta counts sixty nādīs to the sidereal day. The analogy is real and stops there: the hymn is a cosmology without a unit, the treatise is a metrology with a defined day. It is not an equivalence and not a precursor — the hymn does not measure the day, it numbers the year.",
    },
    {
        "id": "sci-004",
        "s": "in:suryanote.1",
        "t": "we:herschel.1.2",
        "relation": "contradicts",
        "why": "Burgess states the treatise's premise as 'the general law that everything must be made to revolve about the earth as a centre'; Herschel states that the earth is 'divested by the astronomer of its attribute of fixity' and turns on its centre. The two cannot both be true. This is the relation the pilot exists to make visible: the tradition is not uniformly right, and a canon that hides this is not checkable.",
    },
]


def norm(s: str) -> str:
    """Fold whitespace and repair line-end hyphenation ("pro- duce" -> "produce").

    The rule needs the space: it fixes a word broken across a line, while leaving
    real compounds such as "right-angled" and the source's printed "de-scribed".
    """
    s = s.replace("\u00ad", "")
    s = re.sub(r"(\w)-\s+(\w)", r"\1\2", s)
    return re.sub(r"\s+", " ", s).strip()


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--pack", default="packs/science-pilot")
    ap.add_argument("--raw", default=RAW)
    args = ap.parse_args()

    pack = Path(args.pack)
    raw = Path(args.raw)
    errors: list[str] = []

    cache: dict[str, str] = {}
    for c in CLAIMS:
        src = raw / c["source"]
        if c["source"] not in cache:
            if not src.exists():
                errors.append(f"missing source {src}")
                continue
            cache[c["source"]] = norm(src.read_text(encoding="utf-8"))
        if norm(c["quote"]) not in cache[c["source"]]:
            errors.append(f"{c['unit']}.{c['verse']}: quote not found in {c['source']}")

    if errors:
        for e in errors:
            print("ERROR", e, file=sys.stderr)
        raise SystemExit(1)

    corpora: dict[str, list[dict]] = {}
    for c in CLAIMS:
        corpora.setdefault(c["corpus"], []).append(
            {
                "locus": f"{c['corpus']}:{c['unit']}.{c['verse']}",
                "dev": None,
                "en": c["quote"],
                "props": {
                    "claim": c["claim"],
                    "work": c["work"],
                    "status": c["status"],
                    "epoch": c["epoch"],
                    "src": c["source"],
                    "note": c["note"],
                },
                "quality": {"en": "verbatim; whitespace folded, line-end hyphens repaired"},
                "_unit": c["unit"],
                "_verse": c["verse"],
            }
        )

    for cid, records in corpora.items():
        outdir = pack / "corpus" / cid
        outdir.mkdir(parents=True, exist_ok=True)
        for old in outdir.glob("*.jsonl"):
            old.unlink()

        units: dict[str, dict] = {}
        lines: dict[str, list[str]] = {}
        for r in records:
            unit = r.pop("_unit")
            verse = r.pop("_verse")
            units.setdefault(unit, {"path": unit, "verses": [], "name": None})
            units[unit]["verses"].append(verse)
            lines.setdefault(unit, []).append(json.dumps(r, ensure_ascii=False, sort_keys=True))
        for unit, rows in lines.items():
            (outdir / f"{unit}.jsonl").write_text("\n".join(rows) + "\n", encoding="utf-8")

        struct = {
            "books": {},
            "corpus": cid,
            "levels": ["text", "section", "claim"],
            "sections": [],
            "units": [
                {"path": u["path"], "verses": sorted(u["verses"], key=int), "name": u["name"]}
                for u in sorted(units.values(), key=lambda x: x["path"])
            ],
        }
        (pack / "corpus" / f"{cid}.structure.json").write_text(
            json.dumps(struct, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
        )

    bridges = [
        {
            "id": b["id"],
            "s": b["s"],
            "t": b["t"],
            "p": {
                "equivalent": "EQUIVALENT_TO",
                "precursor": "PRECURSOR_OF",
                "analogy": "ANALOGOUS_TO",
                "contradicts": "CONTRADICTS",
            }[b["relation"]],
            "relation": b["relation"],
            "basis": "editorial",
            "status": "review",
            "why": b["why"],
        }
        for b in BRIDGES
    ]
    (pack / "bridges.jsonl").write_text(
        "".join(json.dumps(b, ensure_ascii=False, sort_keys=True) + "\n" for b in bridges), encoding="utf-8"
    )

    print(f"claims {len(CLAIMS)} in {len(corpora)} corpora; bridges {len(bridges)}; every quote verified")
    for cid, recs in sorted(corpora.items()):
        print(f"  {cid}: {len(recs)} claims")


if __name__ == "__main__":
    main()
