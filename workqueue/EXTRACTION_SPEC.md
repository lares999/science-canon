# Extraction spec: `itihasa-v1`

**Audience:** a coding-agent subagent (Claude Code, Cursor, Codex, OpenCode) processing ONE batch file.
**No external API calls.** You are the extractor. Everything you need is in the batch file.

## Loop (one batch per subagent)

```powershell
uv run visvarupa queue claim mahabharata --n 1 --agent <your-name>   # prints the batch file + out path
# read ONLY that batch file → write workqueue/<epic>/out/<batch>.json (schema: workqueue/claims.schema.json)
uv run visvarupa queue complete mahabharata <batch>                  # gate: loci in range, quotes verbatim
```

- **The main session never reads batch files itself.** It dispatches one subagent per batch, in parallel.
- **Each subagent returns only** `{batch, claims, new_entities, problems}`.

## What to extract

All four kinds below are written as **claims**: `s`, `p`, `t`, `locus`, `quote`, `conf`, `why`.

1. **Layer 2: relations between entities.** Use the core predicates:
   - **Kinship:** FATHER_OF, MOTHER_OF, DIVINE_FATHER_OF, FOSTER_PARENT_OF, SPOUSE_OF, SIBLING_OF
   - **Roles:** TEACHER_OF, CHARIOTEER_OF, MINISTER_OF, SERVES, RULES
   - **Alliances:** ALLY_OF, ENEMY_OF
   - **Combat:** KILLS, DEFEATS, WIELDS
   - **Affiliation:** MEMBER_OF, OF_LINEAGE
   - **Places:** LIVES_IN, TRAVELS_TO, LOCATED_IN
   - **Identity:** INCARNATION_OF
2. **Events.** Create `new:event/<slug>` entities (classes: birth, death, marriage, svayamvara, battle, duel, abduction, exile, coronation, sacrifice, game, journey, meeting, teaching, transformation, tapas). Link them with:
   - PARTICIPATES_IN (`props.role`)
   - OCCURS_AT
   - PRECEDES
3. **Layer 3: causal and moral mechanics** (the point of the project). Create mechanic entities and their edges:
   - **Curse:** `new:curse/<slug>` with UTTERED_BY, CURSE_ON, TRIGGERED_BY, FULFILLED_IN, RELEASED_BY. Plus shortcut **CURSED_BY** (target → curser).
   - **Boon:** `new:boon/<slug>` with GRANTED_BY, GRANTED_TO, EARNED_BY, INVOKED_IN, FULFILLED_IN. Plus shortcut **BOON_GRANTED** (giver → recipient).
   - **Vow:** `new:vow/<slug>` with VOW_OF, CONSTRAINS, KEPT_IN, BROKEN_IN. Plus shortcut **VOW_TAKEN** (person → vow).
   - **Dharma conflict:** `new:conflict/<slug>` with FACES, BETWEEN (→ concept, `props.side` A|B), RESOLVED_BY, ADJUDICATED_BY. Plus shortcut **DHARMA_CONFLICT**.
   - **Causal links:** CAUSES, ENABLES, PREVENTS, MOTIVATES. Each needs `props.causal`: `explicit` when the verse itself states the causation, or `implied` otherwise.
4. **Concepts** taught or debated (dharma, kṣatradharma, ahiṃsā, satya, daiva vs. puruṣakāra …) → `new:concept/<slug>`, linked with TEACHES (verse or person → concept).

## Predicate table (domain → range; `verse` = a `[locus]` from this batch)

| Predicates | Domain → range |
| --- | --- |
| FATHER_OF, MOTHER_OF, DIVINE_FATHER_OF, FOSTER_PARENT_OF, SPOUSE_OF, SIBLING_OF, TEACHER_OF, CHARIOTEER_OF, MINISTER_OF, INCARNATION_OF | person → person |
| SERVES | person/group → person |
| RULES | person → place/group |
| ALLY_OF, ENEMY_OF, DEFEATS | person/group → person/group |
| KILLS | person → person/group |
| WIELDS, GIVES | person → object |
| MEMBER_OF | person → group |
| OF_LINEAGE | person/group → lineage |
| PARTICIPATES_IN | person/group → event |
| OCCURS_AT | event → place |
| LIVES_IN, TRAVELS_TO | person/group → place |
| LOCATED_IN | place → place |
| PRECEDES | event → event |
| TEACHES | verse/person → concept |
| DEFINES_CONCEPT | verse → concept |
| CONTRASTS_WITH | concept ↔ concept |
| IN_STORY | verse/person → story |
| CURSED_BY | person/group (cursed) → person (curser) |
| BOON_GRANTED | person (giver) → person (recipient) |
| VOW_TAKEN | person → vow |
| DHARMA_CONFLICT, FACES | person → conflict |
| UTTERED_BY | curse → person |
| CURSE_ON | curse → person/group/place |
| GRANTED_BY, GRANTED_TO | boon → person |
| VOW_OF | vow → person |
| CONSTRAINS | vow/curse/boon → person/event |
| BETWEEN | conflict → concept (`props.side` A or B) |
| ADJUDICATED_BY | conflict → person |
| TRIGGERED_BY | curse/boon/vow/conflict → event |
| EARNED_BY, INVOKED_IN | boon (vow) → event |
| FULFILLED_IN | curse/boon/vow → event |
| RELEASED_BY | curse → event/person |
| KEPT_IN, BROKEN_IN | vow → event |
| RESOLVED_BY | conflict → event |
| CAUSES, ENABLES, PREVENTS, MOTIVATES | event/curse/boon/vow/conflict/prophecy → event/curse/boon/vow/conflict/prophecy |
| LEGAL_FATHER_OF | person → person (kṣetraja / social father, e.g. Pāṇḍu → Pāṇḍavas; distinct from FATHER_OF / DIVINE_FATHER_OF) |
| FOUNDS | person/group → place/lineage/group |
| BESTOWS_RULE | person → person (`props.realm` = place handle, e.g. Rāma installs Vibhīṣaṇa) |
| MANIFESTS_AS | person → person/concept/object/place ("ahaṃ vaiśvānaro bhūtvā") |
| VIBHUTI_OF | person/concept/object/place/group → person ("among X I am Y") |
| PROPHESIED_BY / PROPHECY_ABOUT | prophecy → person/group / → person/group/event/place (`new:prophecy/<who>-<gist>`; link outcome with FULFILLED_IN) |

**Every causal-chain predicate needs `props.causal`** (`explicit` | `implied`): TRIGGERED_BY, EARNED_BY, INVOKED_IN, FULFILLED_IN, RELEASED_BY, KEPT_IN, BROKEN_IN, RESOLVED_BY, CAUSES, ENABLES, PREVENTS, MOTIVATES.

## Slug conventions (so separate batches merge on promotion)

- **Mechanics:** `new:<kind>/<who>-<whom-or-what>`. Examples: `new:curse/kindama-pandu`, `new:boon/durvasas-kunti-mantra`, `new:vow/bhishma-celibacy`, `new:conflict/arjuna-kurukshetra`. If the giver or curser is unnamed, use `<recipient>-<gist>` (`new:boon/indrajit-divine-arrows`).
- **Quotes:** quote any contiguous stretch of the line. Anusvāra and *m* sandhi are normalised by the gate.
- **Event classes:** birth, death, marriage, svayamvara, battle, duel, abduction, exile, coronation, sacrifice, game, journey, meeting, teaching, transformation, tapas, theft, war-day, awakening, healing, other.
- **Speaker turns:** a turn ends at the next `uvāca` line only. The return to the frame narrator is not marked in the BORI text, so judge speakers from the verses themselves.
- **Events:** `new:event/<gist>`. Examples: `new:event/rama-exile`, `new:event/dice-game`, `new:event/death-of-bhishma`.
- **Concepts:** the ASCII-folded IAST stem, with the label in IAST. Use these canonical slugs where they apply: `dharma`, `adharma`, `atman`, `brahman`, `karman` (label "Karman", alias "karma"), `moksha`, `maya`, `yoga`, `jnana`, `bhakti`, `shakti`, `purusha`, `prakriti`, `yajna`, `satya`, `ahimsa`, `kshatradharma`, `rajadharma`, `daiva`, `kala`, `guna`, `buddhi`, `tapas`.
- **People, places and groups already in the handle list:** always use their `@handle`. Never re-declare them as `new:`.

## Hard rules (the completion gate rejects violations)

1. **`locus` must be a `[locus]` that appears in this batch.** Use the full corpus form (`mbh:6.24.47`, `vr:2.64.53`). Use `to` for a range within the batch.
2. **`quote` is copied verbatim from the Sanskrit line of that locus** (IAST, ≥ 2 words). Never quote the English gloss. Never retype or "correct" Sanskrit.
3. **Use `@handles` for pre-resolved entities.** For an ambiguous mention, pick a listed handle only if the verse context decides it; otherwise skip the claim.
4. **Introduce new entities only in `new_entities`.** Each needs `handle` (`new:<kind>/<slug>`), `label` (IAST, as the text names it), `kind`, `class`, `locus`, and a `quote` that shows the name. Do not invent names from later tradition.
5. **`conf` in 0–1.** Below 0.75 means it goes to human review. Be honest.
6. **`why`:** one plain-English sentence (≤ 240 chars) saying what the verse states.
7. **Report ontology misses in `proposals[]`.** Never invent a predicate.
8. **Background knowledge may help you read the verse, but every claim must be supported by this batch's text.** If the support is elsewhere, don't claim it here; the cross-chapter stitching pass will link it.

## Output shape (see `claims.schema.json`)

```json
{
  "batch": "mbh-05-187", "prompt_version": "itihasa-v1", "extractor": "claude-code/<model-or-agent>",
  "claims": [
    {"s": "@3", "p": "VOW_TAKEN", "t": "new:vow/amba-death-of-bhishma", "locus": "mbh:5.187.15",
     "quote": "<verbatim IAST from that line>", "conf": 0.9, "why": "Ambā vows to bring about Bhīṣma's death."}
  ],
  "new_entities": [
    {"handle": "new:vow/amba-death-of-bhishma", "label": "Ambā's vow", "kind": "vow", "class": "revenge",
     "locus": "mbh:5.187.15", "quote": "<verbatim IAST>"}
  ],
  "proposals": [],
  "notes": ""
}
```

(Loci and wording in this example are illustrative only.)

---

# Text packs: `text-v1`

**For:** a batch whose header says `prompt_version text-v1`: one chapter of a Sacred Text pack built by
`visvarupa new-text` (Aṣṭāvakra Gītā, Devī Māhātmya, Yoga Sūtras, and every text contributors add later). Everything
above still applies (loop, hard rules, output shape). These texts are compact and doctrinal, so the graph is about
**ideas and figures, verse by verse**. Extract completely: every verse should be the `locus` of at least one claim.

```powershell
uv run visvarupa queue claim <pack-slug> --n 1 --agent <your-name>
# read ONLY that batch file → write workqueue/<pack-slug>/out/<batch>.json
uv run visvarupa queue complete <pack-slug> <batch>      # gate: loci, verbatim quotes, speakers, rejects
```

## What to extract (all as claims with `locus`, verbatim `quote`, `conf`, `why`)

1. **Teachings.** For each verse, the concepts it states or teaches → `new:concept/<slug>` (or the @handle):
   - `DEFINES_CONCEPT` (verse → concept) when the verse says what X *is* (YS 1.2 defines Yoga).
   - `TEACHES` (verse → concept) when it teaches about X without defining it.
2. **Doctrine between ideas** (concept → concept, the verse stating it is the locus):
   - `MEANS_TO`: X is the practice or method for Y. `LEADS_TO`: X gives rise to / results in Y (incl. a siddhi).
   - `OBSTACLE_TO`: X hinders Y. `REMOVES`: X destroys or dissolves Y.
   - `ASPECT_OF`: X is named as a limb, kind, division or member of Y (yama → aṣṭāṅga; asmitā → kleśa).
   - `CONTRASTS_WITH` (symmetric) and `IDENTIFIED_WITH` (the text equates them: "you are consciousness itself").
3. **Figures, places, objects** (persons incl. devas, devīs, asuras, ṛṣis, kings; groups such as the Mātṛkās; the
   weapons the gods give). Use the core predicates: `KILLS`, `DEFEATS`, `ENEMY_OF`, `ALLY_OF`, `GIVES`, `WIELDS`,
   `RULES`, `LIVES_IN`, `TRAVELS_TO`, `TEACHER_OF`, `ADDRESSED_TO` (speaker → listener), `SERVES`, `MEMBER_OF`;
   for the Devī and the gods: `MANIFESTS_AS`, `EMERGES_FROM` (Kālī from Ambikā's brow; the Devī from the gods'
   tejas), `SHAKTI_OF` (Brāhmī → Brahmā), `IDENTIFIED_WITH` (the Devī is Mahāmāyā).
4. **Hymns.** A stuti verse → `PRAISES` (verse → the person or concept praised). Hymn epithets that are names of
   the praised one go in `new_entities[].aliases`, never as new figures.
5. **Episodes.** `new:story/<slug>` (`madhu-kaitabha-vadha`, `janaka-aṣṭāvakra-dialogue` …) with `IN_STORY` (verse →
   story): one claim on the episode's first verse with `to` = its last verse, plus one on each key verse.
   Events and mechanics exactly as above (§3 of itihasa-v1): births, battles, slayings → `new:event/…` with
   `PARTICIPATES_IN`; boons, curses, vows with their reified edges and `props.causal`.
6. **Speakers.** The batch lists the speaker turns found by code. For each **unresolved** turn the verses identify,
   add `{"raw": "<the speaker line exactly as listed>", "who": "@handle | new:person/<slug>", "conf": 0.9,
   "why": "…"}` to `speakers[]` (e.g. the narrating ṛṣi is the sage the chapter names). Use the same `new:` slug
   in every batch (`new:person/medhas`), so batches merge. Unsure → leave it unresolved.
7. **Verify the pre-tagged mentions.** The hub lexicon matches word forms, not meanings. For every tag that, in
   that verse, is NOT the figure/idea (`bhīma` "terrible", `kṛṣṇa` "black", `sāgara` as a metaphor for the self,
   `dakṣa` "skilled", a different figure of the same name), add `{"handle": "@n", "locus": "<corpus>:<path>",
   "why": "<what the word means here>"}` to `rejects[]`. A correct tag needs nothing.

## Labels and slugs (bridges form on the label)

- **IAST, as the text names it**: proper names in title case (`Mahiṣāsura`, `Caṇḍikā`, `Aṣṭāvakra`); concepts in
  stem form (`Samādhi`, `Kaivalya`, `Citta`, `Vṛtti`, `Kleśa`, `Avidyā`, `Īśvara`, `Puruṣa`, `Prakṛti`, `Prāṇa`,
  `Tapas`, `Māyā`, `Śakti`, `Yoga`, `Ātman`, `Sākṣin`).
- **The batch's "Canon vocabulary" section lists the labels the other Sacred Texts already use.** When this verse
  names the *same* idea, figure or place, use that label exactly. A *different* figure of a shared name gets a
  qualified label and slug (`Sugrīva (dūta)` / `sugriva-duta`) and its hub tag is rejected.
- Slugs: ASCII-folded IAST (`samadhi`, `ishvara-pranidhana`, `mahishasura`, `chandika`); canonical concept slugs
  as in itihasa-v1, plus `citta`, `vritti`, `nirodha`, `abhyasa`, `vairagya`, `samadhi`, `kaivalya`, `klesha`,
  `avidya`, `asmita`, `samyama`, `viveka`, `siddhi`, `pranayama`, `dharana`, `dhyana`, `ishvara`, `sakshin`,
  `chit`, `mahamaya`. Never invent a name the text does not use; later-tradition names go in `aliases` only if
  the text uses them.

## Output additions (see `claims.schema.json`)

```json
{"batch": "dm-001", "prompt_version": "text-v1", "extractor": "claude-code/<agent>",
 "claims": [...], "new_entities": [...],
 "speakers": [{"raw": "ṛṣiruvāca", "who": "new:person/medhas", "conf": 0.95, "why": "The sage of 1.x is Medhas."}],
 "rejects": [{"handle": "@4", "locus": "dm:2.20", "why": "kṛṣṇa here qualifies a weapon: 'black'."}],
 "proposals": [], "notes": ""}
```

(Loci and wording in this example are illustrative only.)
