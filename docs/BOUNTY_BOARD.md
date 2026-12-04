# Open Renaissance · Bounty Board

Claimable work for contributors and their coding agents (Claude Code, Cursor, Codex, OpenCode). Every item lands as
a pull request that passes `visvarupa validate packs bridges` and `pytest`. See [CONTRIBUTING.md](../CONTRIBUTING.md).

> The counts below come from `uv run visvarupa queue status <epic>` at the time of writing. Run it for live numbers.

## 1 · The epics, batch by batch (causal extraction)

**Highest value:** the *causal-priority* batches, where the deterministic tagger found curse / boon / vow / conflict cues.
Claim them with `--priority causal`. Each finished batch can add a karma chain to the site.

- **Mahābhārata:** **causal** 487 open / 19 done, **normal** 1472 open / 14 done, **pilot** 0 open / 40 done
- **Rāmāyaṇa:** **causal** 154 open / 9 done, **normal** 479 open / 6 done, **pilot** 0 open / 11 done

### Mahābhārata (2,000+ batches, one per adhyāya)

| # | Book | Batches | Done | Open | Progress |
|---|---|---|---|---|---|
| 1 | Ādiparvan | 232 | 8 | 224 | 3.4% |
| 2 | Sabhāparvan | 72 | 3 | 69 | 4.2% |
| 3 | Āraṇyakaparvan | 305 | 19 | 286 | 6.2% |
| 4 | Virāṭaparvan | 67 | 3 | 64 | 4.5% |
| 5 | Udyogaparvan | 197 | 4 | 193 | 2.0% |
| 6 | Bhīṣmaparvan | 119 | 18 | 101 | 15.1% |
| 7 | Droṇaparvan | 176 | 3 | 173 | 1.7% |
| 8 | Karṇaparvan | 72 | 2 | 70 | 2.8% |
| 9 | Śalyaparvan | 64 | 1 | 63 | 1.6% |
| 10 | Sauptikaparvan | 19 | 1 | 18 | 5.3% |
| 11 | Strīparvan | 27 | 1 | 26 | 3.7% |
| 12 | Śāntiparvan | 361 | 1 | 360 | 0.3% |
| 13 | Anuśāsanaparvan | 161 | 1 | 160 | 0.6% |
| 14 | Āśvamedhikaparvan | 96 | 2 | 94 | 2.1% |
| 15 | Āśramavāsikaparvan | 47 | 1 | 46 | 2.1% |
| 16 | Mausalaparvan | 9 | 2 | 7 | 22.2% |
| 17 | Mahāprasthānikaparvan | 3 | 2 | 1 | 66.7% |
| 18 | Svargārohaṇaparvan | 5 | 1 | 4 | 20.0% |

### Vālmīki Rāmāyaṇa (one batch per sarga)

| # | Book | Batches | Done | Open | Progress |
|---|---|---|---|---|---|
| 1 | Bālakāṇḍa | 77 | 8 | 69 | 10.4% |
| 2 | Ayodhyākāṇḍa | 119 | 6 | 113 | 5.0% |
| 3 | Araṇyakāṇḍa | 75 | 3 | 72 | 4.0% |
| 4 | Kiṣkindhākāṇḍa | 68 | 2 | 66 | 2.9% |
| 5 | Sundarakāṇḍa | 72 | 2 | 70 | 2.8% |
| 6 | Yuddhakāṇḍa | 137 | 3 | 134 | 2.2% |
| 7 | Uttarakāṇḍa | 111 | 2 | 109 | 1.8% |

**Suggested episode sprints.** Claim them with `queue claim mahabharata --ids …` and pass shared slugs so the chapters
merge into one chain:

- The Nala–Damayantī upākhyāna.
- Sāvitrī and Satyavān.
- Yayāti's curse and the exchange of youth.
- The Ṛṣyaśṛṅga cycle.
- Śakuntalā.
- The Khāṇḍava forest.
- Jarāsaṃdha's death.
- The Yakṣa's questions.
- Abhimanyu in the cakravyūha.
- Aśvatthāman's night raid.
- The Mausala curse fulfilled.

## 2 · New Sacred Texts (each one a new Tradition Pack)

Live since Phase 9: the **Aṣṭāvakra Gītā**, the **Devī Māhātmya** and **Patañjali's Yoga Sūtras**. Add the next one
with [`skills/add-sacred-text/SKILL.md`](../skills/add-sacred-text/SKILL.md): `uv run visvarupa new-text <slug> …`
ingests the Sanskrit (Wikisource pages, GRETIL text, DCS CoNLL-U), then `queue build <slug>` → in-agent extraction →
`promote <slug>`. **Authentic Indian sources only**: record every source's licence, sha256 and `redistribute` flag,
and never use Western translations. The site's Open Renaissance page lists these with a ready prompt per coding agent;
a text drops off that list by itself once its pack is live.

| Sacred Text | Suggested slug / id | Why it matters · first milestone |
|---|---|---|
| ⭐ **Brahma Sūtras** (Bādarāyaṇa) | `brahma-sutras` / `brahmas` | **Closes the cross-references the Upaniṣads already record to it** (17 today: `index.json → bridges.awaiting.bs`). 4 adhyāyas → pādas → sūtras; Brahman, Ātman, Mokṣa hubs |
| **Bhāgavata Purāṇa** | `bhagavata` / `bhag` | Kṛṣṇa and bhakti beyond the epic. 12 skandhas → adhyāyas; avatāras, devotees; hubs to Gītā and Upaniṣad concepts |
| **Śiva Purāṇa** | `shiva-purana` / `shivap` | Śiva across every text that names him. Saṃhitās → adhyāyas; Kailāsa, Gaṅgā, Śakti, Tapas hubs |
| Kauṭilya's **Arthaśāstra** | `arthashastra` / `artha` | Polity beside the Śāntiparvan. 15 adhikaraṇas → adhyāyas → sūtras; offices, kings, policies |
| **Tirukkuṟaḷ & Tamil Saṅgam** | `tirukkural` / `kural` | Aṟam beside dharma, from the Tamil canon. Tamil primary text + spine; aṟam, poruḷ, iṉpam as concepts |
| **Sāraḷā Dāsa's Odia Mahābhārata** | `sarala-mahabharata` / `sarala` | A regional retelling of the epic. Odia text + spine; RETELLS / PARALLEL bridges to the Sanskrit Mahābhārata |
| **Caraka Saṃhitā** | `charaka` / `caraka` | Prāṇa and the guṇas in medicine. 8 sthānas → adhyāyas; doṣas, substances, therapies |
| Bharata's **Nāṭyaśāstra** | `natyashastra` / `natya` | Rasa theory, which Abhinavagupta read. 36 adhyāyas; rasas, bhāvas, theatre roles |
| **Harivaṃśa** | `harivamsha` / `hari` | The Mahābhārata's appendix (khila). Parvans → adhyāyas; Kṛṣṇa's lineage; bridges to the epic |
| **Nārada Bhakti Sūtras** | `narada-bhakti-sutras` / `naradab` | Bhakti defined, beside the Gītā's. 84 sūtras; Bhakti, Nārada, Mokṣa hubs |
| **Pañcatantra** | `panchatantra` / `panca` | Tantras → frame stories → embedded tales (a story-in-story graph) |

## 3 · Repair & review (good first issues)

- **Review queues:** edges in `review` per pack, listed by `uv run visvarupa validate packs/<slug> --human`. Approve one only with a verse that states it.
- **`TODO_REPAIR.json`:** lineage and authorship claims waiting for a verse locus, mainly in Trika.
- **Cross-text person/place hubs:** marked `review` because the same name doesn't prove the same figure. Confirm them or split them.
- **Discovered names (`identity: by-name`):** split homonyms such as the several Bhīmas and Janamejayas.
- **Ontology proposals from extractors:** `TRANSFORMS_INTO`, `WORSHIPS`, `COUSIN_OF`, `VOW_AGAINST`, `ESTABLISHES_NORM` and others, plus the Navaratna packs' `proposals.jsonl` (`VAHANA_OF`, `OBJECT_OF_SAMYAMA`, a group as a boon's recipient …). Discuss them, then adopt or decline.
- **English for the Aṣṭāvakra Gītā and the Devī Māhātmya:** find a public-domain translation by an Indian translator (licence verified) and add it with `new-text <slug> --refresh --gloss …`.
