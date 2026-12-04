# Normative Science — the seven SI defining constants

> **Thesis:** Since 20 May 2019 the SI is defined by seven exact constants. Nothing else in
> metrology is canonical: every unit is derived from these numbers — the nearest modern analogue to a
> closed canon, normative, dated and revocable.

| | |
| --- | --- |
| corpus | `codata` |
| claims | 7, one per defining constant, each a verbatim CODATA row |
| source | NIST CODATA 2022 complete listing — public domain (US government) |
| loci | `codata:defining.<n>` |
| relations | 1, an `ANALOGOUS_TO` to the Sūrya-Siddhānta's definition of the day |

## Why these seven

The 2019 revision replaced the artefact kilogram and the fixed caesium hyperfine frequency as *the*
definition of the second with a set of seven fixed constants. Everything else — volt, ohm, litre,
newton — is now derived. That is what makes this the canon layer of the science canon: not a famous
paper, but the normative text that decides what a unit *is*.

The table lists many more constants. Only the rows marked `(exact)` are defining; the others carry
uncertainties and are measurements, not definitions. The build script refuses any row without
`(exact)`, which keeps the canon layer distinct from the measured layer.

## Relation

`codata:defining.1` (the second, fixed by the caesium transition) is `ANALOGOUS_TO` `in:surya.1.12`
(the day, fixed by sixty nādīs). Same grammar — a counted natural cycle makes the unit — different
mechanism. The argument says where it stops.

## Run

```sh
python3 packs/normative-science/tools/build_constants.py
python3 packs/normative-science/tools/check_pack.py
uv run visvarupa validate packs/normative-science
```

## Provenance

The upstream table's sha256 and the seven extracted rows are in
`data/raw/normative-science/PROVENANCE.json` (gitignored). Re-fetch and compare before trusting a
rebuild.
