# Science Pilot — claims and cross-civilisational relations

> **Thesis:** Mathematical and astronomical claims recur across civilisations. A claim can be
> equivalent to another, anticipate it, merely resemble it, or contradict it — and a canon that
> records only the equivalences is not a canon but a brochure.

This is the pilot for a second kind of Tradition Pack: a **corpus of claims** built with the same
architecture as the Sacred Texts (packs, loci, provenance, gates, bridges, CC BY 4.0 graph), but with
a different unit and a typed relation vocabulary. The contract is in `SPEC.md`.

## What is in it

| | |
| --- | --- |
| corpora | `in` (Indian) and `we` (Western) |
| claims | 6, each a verbatim sentence from a public-domain edition |
| bridges | 2, both `EQUIVALENT_TO`, each with a written argument |
| licences | all four editions public domain worldwide |
| verification | every claim re-checked against its source at build **and** at check time |

```
in:baudhayana.1.48   ↔  we:euclid.1.47        EQUIVALENT   the Pythagorean theorem
in:surya.1.12        ↔  we:herschel.1.144     EQUIVALENT   the sidereal day
```

The other two claims sit unbridged on purpose: `in:baudhayana.1.61` (approximation to √2) and
`we:herschel.1.2` (the earth's fixity is an appearance). They are evidence that a corpus can hold
claims whose counterpart has not been found yet, and `TODO_REPAIR.json` says what each needs.

## Why so few

The intellectual work is not the schema but the adjudication: a pair is admitted only when both
sentences are quoted from a named edition **and** a stated formalism makes the identity checkable
(`SPEC.md` §5). Two relations met that bar today. Padding the pilot to twelve would have meant
weakening the bar, which is exactly the failure mode the fourth relation type exists to prevent.

## Layout

```
manifest.json          two corpora, four sources, all redistribute: true
ontology.json          EQUIVALENT_TO · PRECURSOR_OF · ANALOGOUS_TO · CONTRADICTS
corpus/in|we/          one JSONL per work section, keys: locus, en, props, quality
corpus/in|we.structure.json   sparse claim numbers via units[].verses
bridges.jsonl          typed relations; pack-local until the bridge loader knows them
SPEC.md                the contract: unit, relations, licence, what "exact" means
nodes/ edges/          empty by design (a claim pack has no entity layer yet)
```

## Run

```sh
# rebuild from the fetched editions; refuses any quote not found in its source
python3 packs/science-pilot/tools/build_claims.py

# the dependency-free check: spine, loci, bridge endpoints, ontology, C1 provenance
python3 packs/science-pilot/tools/check_pack.py

# authoritative, needs the pipeline
uv run visvarupa validate packs/science-pilot
```

## Why not the Āryabhaṭīya

Clark's 1930 translation is the standard English Āryabhaṭīya. It is public domain in India and, since
2026, in the US — but the author died in 1960, so it is not yet public domain in the EU, where this
pack is being built. A claim pack lives on its quotes, so the translation cannot be committed here.
`TODO_REPAIR.json` records the two claims it would have supplied (π ≈ 3.1416; the rotating earth).
