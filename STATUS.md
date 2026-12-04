# STATUS — what this canon contains, and what it does not

Authoritative inventory. Numbers are produced by the scripts, not typed by hand; every claim is
re-verified against its committed source on each `make check` and on every push (CI).

## Canon

| | |
| --- | --- |
| id | `science` |
| packs | 2 |
| claims | 14 |
| relations | 8 (7 `DEFINES`, 1 `ANALOGOUS_TO`) |
| cross-canon relations | 1, exported |
| graph licence | CC BY 4.0 |
| text licences | public domain worldwide (authors died 1914, 1870, 1884, 1871; NIST is a US government body) |

## Packs

### `packs/science-pilot` — historical claims

| corpus | claims | source |
| --- | --- | --- |
| `in` | 4 | Thibaut, *On the Śulvasūtras* (1875); Burgess, *Sūrya-Siddhānta* (1860) |
| `we` | 3 | Todhunter, *Euclid* (1872); Herschel, *Outlines of Astronomy* (1893) |

| id | relation | from | to |
| --- | --- | --- | --- |
| sci-001 | `EQUIVALENT_TO` | `in:baudhayana.1.48` | `we:euclid.1.47` |
| sci-002 | `EQUIVALENT_TO` | `in:surya.1.12` | `we:herschel.1.144` |
| sci-003 | `ANALOGOUS_TO` | `in:surya.1.12` | `visvarupa/rv:1.164.11` (exported) |
| sci-004 | `CONTRADICTS` | `in:suryanote.1` | `we:herschel.1.2` |

### `packs/normative-science` — the SI layer

| corpus | claims | source |
| --- | --- | --- |
| `codata` | 7 | CODATA 2022 complete listing (NIST) |
| `si` | 7 | Definitions of SI Base Units (NIST) |

Seven `DEFINES` relations, `codata:defining.<n>` → `si:base.<n>`, plus `norm-001`
(`codata:defining.1` `ANALOGOUS_TO` `in:surya.1.12`).

## Checks

| check | scope |
| --- | --- |
| `build_claims.py` / `build_constants.py` | every quote must occur verbatim in its committed source |
| `check_pack.py` (both packs) | spine counts, loci, ids, endpoints, ontology, provenance, grounding |
| `exchange/selftest.py` | publish → ingest round trip; tampered bundle refused |
| CI | the rebuild must be byte-identical; then all of the above |

## Deliberately not claimed

- **No equivalence between "quantum Vedānta" and physics.** Nothing in the canon asserts one.
- **No paraphrase as text.** `en` is always the printed sentence; interpretation lives in `props.claim`.
- **No entity merging across canons.** The exchange carries addresses and arguments, never nodes.

## Known gaps

See `ROADMAP.md`. In short: three candidate pairs need sources this repository does not have under a
usable licence, and the deployment is a decision, not a task.
