# Science Canon

A canon of scientific claims, built with the same engine as the Viśvarūpa Sacred Texts canon and
**independent of it**. Separate repository, separate packs, separate release cycle. The two canons
never share a working tree; what crosses between them crosses electronically — see `exchange/EXCHANGE.md`.

## What it is

| | |
| --- | --- |
| unit | a claim: one sentence quoted from a named edition, addressed `corpus:work.section.item` |
| canon | `science` |
| packs | `packs/science-pilot` — 6 claims (3 Indian, 3 Western), 2 typed relations |
| relation types | `EQUIVALENT_TO` · `PRECURSOR_OF` · `ANALOGOUS_TO` · `CONTRADICTS` |
| licences | every committed edition is public domain worldwide |
| engine | copied from Viśvarūpa: `pipeline/`, `schemas/`, `web/`, `api/`, `bridges/` |

The pack contract is in `packs/science-pilot/SPEC.md`. The short version: a claim is admitted only if
both sentences can be quoted from a named edition **and** a stated formalism makes the identity
checkable. Pairs that fail the second condition are `PRECURSOR_OF` or `ANALOGOUS_TO`, and say so. At
least one `CONTRADICTS` relation per batch is mandatory — a canon that records only agreements cannot
be checked.

## The electronic interface

`exchange/` publishes and ingests **relation bundles**: JSONL records with global references
(`science/we:euclid.1.47`), a mandatory argument, and a sha256 over the exact bytes. The receiver
verifies the hash before parsing, keeps only records with exactly one of its own loci, checks that the
locus exists in its spine, and stores the result as `review`.

```sh
# this canon exports
python3 exchange/publish.py packs/science-pilot --canon science --out exchange/out

# the other canon imports (run there, pointing at this bundle)
python3 exchange/ingest.py science-2026-12-04.json --canon visvarupa --packs packs

# protocol test, synthetic canons, no network
python3 exchange/selftest.py
```

No text travels. No entities are merged. No relation is approved by ingestion.

## Run

```sh
uv sync
PYTHONUTF8=1 uv run visvarupa validate packs/science-pilot
python3 packs/science-pilot/tools/build_claims.py    # rebuild claims, verify every quote
python3 packs/science-pilot/tools/check_pack.py      # dependency-free pre-check
```

## Status

Pilot. Two of the planned twelve relations are admitted; `packs/science-pilot/TODO_REPAIR.json` lists
the remaining candidates and the licence that blocks each one. The fork keeps the engine's tests, some
of which exercise the Sacred Texts fixtures and therefore do not run here — see `FORK.md`.
