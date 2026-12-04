# Normative Science — the SI defining constants and the base-unit definitions

> **Thesis:** Since 20 May 2019 the SI is defined by seven exact constants, and every unit is
> derived from them. That is the nearest modern analogue to a closed canon: normative, dated,
> revocable.

| | |
| --- | --- |
| corpora | `codata` (7 constants), `si` (7 definitions) |
| claims | 14, each a verbatim sentence from a public-domain NIST page |
| sources | CODATA 2022 complete listing; Definitions of SI Base Units |
| relations | 8 — 7 `DEFINES` (constant → unit), 1 `ANALOGOUS_TO` to the Sūrya-Siddhānta |
| loci | `codata:defining.<n>`, `si:base.<n>` |

## Two layers, deliberately separate

**The constants** are the canon: seven rows from the CODATA table marked `(exact)`. Everything else
in that table carries an uncertainty and is a *measurement*; the build refuses any row without
`(exact)`, which keeps the normative layer from dissolving into the measured one.

**The definitions** say what those constants do: the fixed value of Δν(Cs) is what makes the second
the second. They are taken from NIST's page, because the SI Brochure — the normative original — is
© BIPM. NIST is a US government body; the wording is the same and the carrier is public domain.

The `DEFINES` edge between a constant and its unit is the first *definitional* relation in the canon,
as opposed to an equivalence or an analogy.

## Run

```sh
python3 packs/normative-science/tools/build_constants.py
python3 packs/normative-science/tools/check_pack.py
uv run visvarupa validate packs/normative-science
```

## Provenance

Both upstream pages, their sha256 and the extracted texts are recorded in
`data/raw/normative-science/` (gitignored). Re-fetch and compare before trusting a rebuild.
