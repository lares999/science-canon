# SPEC — a science canon with the same architecture as the sacred-text canon

This pack is the pilot for a second kind of Tradition Pack: not a scripture with a
commentarial tradition, but a **corpus of claims** that can be compared across
civilisations. The architecture is the same one the Sacred Texts use; what changes is
the unit and the relation vocabulary.

## 1. The unit is a claim, addressed like a verse

A claim is stored as a passage, exactly as a verse is:

| field | meaning |
| --- | --- |
| `locus` | `<corpus>:<work>.<section>.<item>`, e.g. `in:baudhayana.1.48`, `we:euclid.1.47` |
| `en` | the claim **as printed**, verbatim, from the edition named in `props.src` |
| `props.claim` | the claim in modern notation — a restatement, never a quote |
| `props.work` | edition and passage, human-readable |
| `props.status` | `established` · `superseded` · `contested` |
| `props.epoch` | year of the edition/statement, negative for BCE |
| `props.src` | the raw file the `en` string was checked against |

`dev` stays `null`: there is no Devanagari here. The spine declares
`levels: ["text", "section", "claim"]`, so `in:baudhayana.1.48` means corpus `in`,
work `baudhayana`, section `1`, claim `48`. Sparse numbering is expressed with
`units[].verses`, not with a range.

**Rule C1 — the quote is the claim.** `props.claim` is an interpretation and may be
wrong; `en` may not. The build script refuses to write a passage whose `en` is not a
substring of the fetched source (whitespace folded, line-end hyphens repaired). This is
gate G6 applied at construction time.

## 2. Four relation types, and why the fourth is mandatory

A bridge connects two claim loci and carries exactly one relation:

| predicate | meaning | what it does **not** mean |
| --- | --- | --- |
| `EQUIVALENT_TO` | the two statements assert the same proposition; a competent reader of both would accept the identity | that one was derived from the other |
| `PRECURSOR_OF` | A states, in a weaker or non-quantitative form, what B states precisely | that A had B's evidence or method |
| `ANALOGOUS_TO` | the two share a structure worth exhibiting | that the subject matter is the same |
| `CONTRADICTS` | A and B cannot both be true | that either is worthless |

**Rule C2 — `CONTRADICTS` is part of the canon.** A collection that records only
agreements cannot be checked and will drift into apologetics. Every pilot batch must
contain at least one `CONTRADICTS` relation, and a batch with none is rejected at review,
not at the gate.

**Rule C3 — `ANALOGY` is labelled as analogy.** "Indra's net" and a holographic
principle may be structurally similar; that is an `ANALOGOUS_TO` edge with
`status: review`, never an `EQUIVALENT_TO` one.

**Rule C4 — equivalence is a claim about content, not prestige.** The test: state both
propositions in one formalism. If they can be written as the same formula (up to
notation), it is `EQUIVALENT_TO`. If the older one lacks a term the newer one needs,
it is `PRECURSOR_OF`.

## 3. Time is a field, not a verdict

`props.epoch` and `props.status` make supersession explicit. A claim from 1687 that
1915 replaced is still an `EQUIVALENT_TO` bridge to a claim it matches — equivalence is
about what two sentences say, not about whether either is still current. Currency is
carried by `status` and, later, by `SUPERSEDES` edges between claims of the same corpus.

## 4. Licence: both sides must be quotable

The Sacred Texts canon may cite unlicensed scans by address only. A science canon cannot
do that and still be useful, because the claim *is* the sentence. Therefore:

**Rule C5 — only public-domain or openly licensed editions are committed.** The pilot uses
four editions whose authors died in 1914, 1870, 1884 and 1871: public domain worldwide.
Clark's 1930 Āryabhaṭīya is deliberately excluded — public domain in India and the US,
not yet in the EU (author died 1960). If a claim exists only in a modern edition, it is
cited with `redistribute: false` and does not enter the corpus.

**Rule C6 — no paraphrase in `en`.** Modern notation belongs in `props.claim`. A
paraphrase in `en` would break the one invariant that makes the pack checkable.

## 5. What "exact" means here

The question "which Indian statements match Western science exactly?" has a precise
answer only under a formalism. The pilot therefore admits a pair only when both hold:

1. both statements can be quoted from a named edition;
2. a stated formalism (a formula, a measurement, a definition) makes the identity
   checkable, and the check is written in the bridge's `why`.

Pairs that fail (2) are `PRECURSOR_OF` or `ANALOGOUS_TO`, and say so.

## 6. Promotion path

The bridges live in `packs/science-pilot/bridges.jsonl` because `pipeline/visvarupa/bridges.py`
loads only the curated files it knows. Promotion requires a loader entry and a run of
`visvarupa build-bridges` + `validate bridges`; until then the file is data, not a
compiled link.
