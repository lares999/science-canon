# FORK — what this repository is, and what it is not

This is a fork of [`HimanshuMohanty-Git24/visvarupa`](https://github.com/HimanshuMohanty-Git24/visvarupa)
in the architectural sense: the engine is the same, the canon is not. It is **not** a mirror and it does
not follow upstream releases automatically.

## Kept

| path | why |
| --- | --- |
| `pipeline/` | the contract, the gates, the compiler — unchanged, the point of the fork |
| `schemas/` | generated from the same models |
| `web/`, `api/` | the reader and the MCP/OG endpoints; they render whatever packs exist |
| `bridges/` | the hub vocabulary (`hubs.json`); the sacred-canon link tables were removed |
| `workqueue/` | the extraction and gloss specifications |
| `docs/` | architecture and audit notes, still accurate for the engine |
| `tests/` | the engine's tests, some of which need the Sacred Texts packs (see below) |

## Removed

| path | why |
| --- | --- |
| `packs/{bhagavad-gita,mahabharata,ramayana,upanishads,vedas,yoga-sutras,ashtavakra-gita,devi-mahatmya,kashmiri-shaivism,guru-charitra}` | the other canon's texts; keeping them would make this canon a copy, not an independent one |
| `bridges/textual/*` | link tables between those texts |
| `bridges/links.json` | compiled from them |
| `data/`, `build/`, `web/public/packs`, `web/public/data` | generated or licensed material, never in git |

## Added

| path | why |
| --- | --- |
| `packs/science-pilot/` | the canon's first pack: claims, typed relations, its own SPEC |
| `exchange/` | the only channel to the other canon: bundle publish/ingest with hash verification |

## Tests

`tests/` came with the engine. Tests that read `packs/mahabharata`, `packs/bhagavad-gita` or the sacred
`bridges/` expect the removed material and will fail here; that is expected, not a regression of the
engine. The science canon's own guard is:

```sh
python3 packs/science-pilot/tools/check_pack.py
python3 exchange/selftest.py
```

## Licence

The engine is MIT and the graph data CC BY 4.0, as upstream (`LICENSE`, `DATA_LICENSE.md`). The claims in
`packs/science-pilot/` are quoted from editions that are public domain worldwide; each source records its
sha256 and the death year of its author in `manifest.json`.
