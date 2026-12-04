# Phase 1: Data Acquisition and Staging Plan (Mahābhārata and Rāmāyaṇa)

**Status:** Phase 1 **executed** 2026-11-23. Fetch, stage, align, tag and queue have all run; measured results are in §8.
**Goal:** bring authentic Indian corpora into `data/raw/`, parse them deterministically into `data/staged/itihasa.duckdb`, and produce verified corpus spines (`packs/{mbh,ram}/corpus/*.structure.json`). All of this happens before a single LLM token is spent.

---

## 1. Outputs of Phase 1

| Artefact | Path | Done when |
| --- | --- | --- |
| Raw sources plus fetch manifest | `data/raw/<source_id>/` and `data/raw/<source_id>/FETCH.json` (url, retrieved, bytes, sha256, licence) | sha256s are pinned and re-fetch is idempotent |
| Staging DB | `data/staged/itihasa.duckdb` (with Parquet exports in `data/staged/parquet/`) | tables in §4 populated; counts match the edition's published totals |
| Corpus spines | `packs/mbh/corpus/mbh.structure.json`, `packs/ram/corpus/vr.structure.json` | gate G5 can check any locus offline |
| Passages | `packs/{mbh,ram}/corpus/<corpus>/<book>.jsonl` | only for sources with `redistribute: true` |
| Alignment tables | `bridges/align/mbh~mbh-kmg.tsv` (CE ↔ Ganguli), `bridges/align/gita-bhishma.tsv` | each row carries a method and a score |
| Speaker/frame segments | `packs/{mbh,ram}/segments.jsonl` | every verse has a speaker or an explicit `null` |
| Alias seed | `packs/{mbh,ram}/aliases.tsv` (≈ 400 MBh, ≈ 200 Rām. entries) | reviewed by a human before extraction |
| Mention table | `staged.mentions` | resolution rate reported per book |
| Token audit | `data/work/token_audit.json` | projected cost per model, computed from measured counts |

---

## 2. Sources

> Each source must be verified (reachable, format, licence, numbering) before it is fetched. The verification evidence is recorded below. A source that cannot be verified is **not** used.

### 2.1 Mahābhārata

| Rank | Source id | Role | What / where | Format and numbering | Licence → handling | Verified |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `src:bori-ce-sa` | **primary-text** (spine) | John D. Smith's electronic BORI Critical Edition: `https://indology.info/bombay/mahabharata/welcome.html`, files `text/UR/MBh01–18.txt` (also `UD` Devanāgarī, `ASCII` HK) | Plain text, one pāda per line, id `PPAAAVVVp` (e.g. `06001001a` = 6.1.1a). **Speaker lines carry no pāda letter** (`06001002  vaiśaṁpāyana uvāca`). Uppercase pāda letter = prose. ISO-15919 style: **ṁ → ṃ, r̥ → ṛ, l̥ → ḷ** must be normalised. All 18 parvans; star passages and appendices in separate `apps/*/Supp00–18.txt`. | Header: *"Electronic text (C) Bhandarkar Oriental Research Institute, Pune, India, 1999"*. No redistribution grant. → **Stage locally for extraction; `redistribute:false`.** Commit spine, loci and short quotes only (see D8). | ✔ Site 200; header and line format sampled by us (1.5 KB range read of `MBh06.txt`). |
| 2 | `src:kmg-en` | **gloss** | K.M. Ganguli (1883–96), clean per-section copy in `github.com/shreevatsa/mahabharata-align-copy` → `texts/ganguli-clean/` (2,142 HTML sections, hand-patched). Backup: Project Gutenberg #15474–15477 (all 18 books). | Ganguli's own **vulgate section numbers** (corpus `mbh-kmg`); prose, no verse numbers. Known gap: **two Droṇa sections missing online** (DLI scan only). | Text public domain; repo MIT. → **`redistribute:true`.** | ✔ Repo exists, MIT, pushed 2026-01-18 (`gh api`). PG and sacred-texts not reachable from here (403/503), so they are mirrors only. |
| 3 | `src:ce-kmg-concordance` | alignment | Brodbeck & Black, *Concordance of Critical Edition and Ganguli/Roy translation*, digitised in the same repo: `mappings/ce-ganguli/5-full.tsv` (184,352 B; one row per Ganguli section → CE chapter/verse ranges), `3-mapping.tsv` (396 range rows), `4-expanded.tsv`, plus the source PDF | CE → Ganguli at chapter or verse-range level. Marks "(Not in CE)" and gaps. Some ordering exceptions (e.g. CE 13.99 = KMG 13.58). | MIT → **seed for `bridges/align/mbh~mbh-kmg.tsv`.** This replaces most of the alignment work in §3.2. | ✔ File list and sizes via `gh api`. |
| 4 | `src:dcs-mbh` | lexical | Digital Corpus of Sanskrit (O. Hellwig): `github.com/OliverHellwig/sanskrit` → `dcs/data/conllu/files/Mahābhārata/` | CoNLL-U, IAST, with lemma, stable `LemmaId`, morphology and the unsandhied form. **1,995 chapters** (Sabhā 73 vs CE 72; Droṇa 172 vs CE 173). No explicit verse ids, only a chapter header plus `sent_counter`, so it is aligned to `src:bori-ce-sa` by string. | CC BY 4.0 stated in the README (GitHub detects no LICENSE file). → `role: lexical` (D6). Used for deterministic lemma-based mention tagging, never displayed as primary text. | ✔ Repo via `gh api` (pushed 2026-08-24, ~1.9 GB total, so **sparse checkout** the two epic folders only). |
| 5 | `src:mnd-mbh-en` | auxiliary gloss | M.N. Dutt (1895–1905), archive.org scans (e.g. `in.ernet.dli.2015.134516` Ādi, `in.ernet.dli.2015.142208` Śānti); `mappings/Ganguli-Dutt.tsv` | Raw DjVu OCR; **Bombay vulgate** numbering, which differs from Ganguli's | Public domain → optional; use only where Ganguli has gaps (Droṇa) | ◐ Identifiers seen; OCR quality not sampled |

**Not used:**
- **IIT Kanpur `heritage.iitk.ac.in/MBH`:** inherits old Tokunaga-era typos.
- **DharmicData MBh JSON:** an outdated snapshot of the Smith text, and its ODbL label cannot override BORI.
- **Ambuda:** a display layer over Smith + DCS.
- **Kumbhakoṇam southern edition:** a different recension, never mixed into `mbh`.
- **GRETIL `mbh_NN_u.htm`:** an older Smith version, "for reference only"; used only to cross-check star passages.
- **Harivaṃśa:** out of scope for v1 (CE only via DCS and GRETIL, and the GRETIL copy is CC BY-NC-SA).

### 2.2 Rāmāyaṇa

| Rank | Source id | Role | What / where | Format and numbering | Licence → handling | Verified |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `src:iitk-vram-sa` | **primary-text** (spine, corpus `vr`) | IIT Kanpur Vālmīki Rāmāyaṇa: `valmiki.iitk.ac.in` → `heritage.iitk.ac.in/VRAM`. Rashtriya Sanskrit Vidyapeetha (Tirupati) edition, via `valmiki.gitasupersite.in`. | Per-verse pages (`/VRAM/5.1.1`) and section pages (`/VRAM/section/1000…`). Devanāgarī. **Southern vulgate**, all 7 kāṇḍas including Uttara (sargas per research pass: Bā 79, Ay 121, Ār 75, Ki 67, Su 68, Yu 131, Utt 111). Also carries the commentaries of **Govindarāja, Śiva Sahāya, Maheśvaratīrtha, Tilaka**. | Per research pass, the licence is "HCAL-1.2": Sanskrit and pre-modern commentaries = free-use "Tier A"; **the English translation is "Tier C", with no API and no scraping.** → Fetch Sanskrit and commentaries only, after a human has read `/license` and `/terms`. | ◐ Redirect and section links confirmed by us. `/license` and `/terms` exist (HTTP 200) but render client-side, so **the licence wording is not yet confirmed first-hand.** |
| 2 | `src:mnd-ram-en` | **gloss** | M.N. Dutt, *The Rāmāyaṇa* (1891–94). Clean proofread text for **Vol. 1 (Bāla, Ayodhyā) only: Project Gutenberg #57265**. Kāṇḍas 3–7: archive.org DjVu OCR (`the-ramayana-volume-one`, `in.ernet.dli.2015.217228`, `…217238`, `uk-mnd`, `india.history.resource.78151` for Uttara). | Dutt's recension is not stated in its front matter. Alignment to `vr` is by sarga, then speaker and name sequence. | Public domain → `redistribute:true`. OCR repair log is mandatory. | ◐ Identifiers seen; OCR quality not sampled |
| 3 | `src:dcs-ram` | lexical and critical flag | DCS `Rāmāyaṇa/` (**Baroda CE**, 606 sargas: Bā 76, Ay 111, Ār 71, Ki 66, Su 66, Yu 116, Utt 100) | CoNLL-U | CC BY 4.0 (README) → `role: lexical`. Also builds `bridges/align/vr~vr-ce.tsv`, which **marks each vulgate verse as present in or absent from the Critical Edition**. That is a cheap "interpolation" signal shown in the reader. | ✔ (same repo as `src:dcs-mbh`) |
| 4 | `src:smith-ram-ce` | reference | John D. Smith, Baroda CE e-text: `indology.info/bombay/ramayana/welcome.html` (`Ram00–07`, ids `7001001a`) | Smith: "final" but **"still far from correct"** (not proofread to MBh standard) | Licence not stated → reference only, never committed | ◐ Per research pass |

**Rejected, with reasons:**
- **`Ashutosh-Vijay/Valmiki_Ramayan_Dataset`** (labelled MIT): its English is scraped RSVP "Tier C" text, and its **Uttara Kāṇḍa English was filled in by Gemini 2.5 Flash** (`fill_translations.py`). That makes it AI-generated, not authentic.
- **DharmicData `ValmikiRamayana`:** 86% of its translations come from the dataset above.
- **valmikiramayan.net** (the V1 source): the licence is unclear and its verse numbering is broken (see the audit).
- **GRETIL `sa_rAmAyaNa.xml`:** CC BY-NC-SA.
- **Gita Press:** no public digital text or licence was found; it appears to be print only.
- **Griffith:** Western (and the source of V1's errors).

### 2.3 Recension decision for the Rāmāyaṇa (D5)

**Recommendation: southern vulgate (IIT Kanpur / RSVP) as the spine `vr`, with the Baroda CE (via DCS) as a parallel corpus `vr-ce` linked by an alignment table.**
- It is what you named ("IIT Kanpur / Gita Press / M.N. Dutt"), it is an Indian institutional edition, and it has the Uttara Kāṇḍa.
- Its free-use tier includes four traditional Sanskrit commentaries. Those are a natural `basis: commentary` source for Layer 3 (curses, boons, dharma debates).
- M.N. Dutt, the only clean public-domain Indian English translation, follows a vulgate, not the CE. So a vulgate spine keeps the gloss alignable.
- The CE alignment still gives every verse a "present in Critical Edition?" flag. Scholars get the critical view without changing the spine.
- **Trade-off:** the Mahābhārata spine is critical (BORI) while the Rāmāyaṇa spine is vulgate. The UI must show the edition on every locus chip (`vr` vs `vr-ce`), and cross-epic bridges must name both.

The alternative is a **Baroda CE spine** (DCS CC BY and Smith). It would be consistent with the BORI MBh, but it has no aligned English gloss, and Smith's own text is not fully proofread.

### 2.4 Verification evidence log (2026-11-23)

| Check | Result | By |
| --- | --- | --- |
| `indology.info/bombay/mahabharata/welcome.html` | HTTP 200 (text/html, 10,505 B) | us |
| `text/UR/MBh06.txt`, 1.5 KB range | header "Electronic text (C) BORI … 1999"; ids `06001001a`; speaker line `06001002  vaiśaṁpāyana uvāca`; ISO-style `ṁ`, `r̥` | us |
| `gh api repos/shreevatsa/mahabharata-align-copy` | exists, MIT, pushed 2026-01-18; `mappings/ce-ganguli/5-full.tsv` = 184,352 B | us |
| `gh api repos/OliverHellwig/sanskrit` | exists, pushed 2026-08-24; no LICENSE detected (CC BY 4.0 stated in readmes per research pass) | us + research |
| `valmiki.iitk.ac.in` | 200 → redirects to `heritage.iitk.ac.in/VRAM`; section links `/VRAM/section/1000…` | us |
| `heritage.iitk.ac.in/license`, `/terms` | 200, but client-rendered (no licence text in HTML) | us |
| IITK HCAL-1.2 tiers, Gemini-filled dataset, DCS chapter counts, PG ebook numbers, Dutt archive ids | as reported | research pass (sacred-texts, sanskritdocuments and gutenberg returned 403/503 from here) |

**Fetch gate:** before `visvarupa fetch`, a human confirms the IIT Kanpur `/license` and `/terms` wording in a browser and records it in `FETCH.json`.

---

## 3. Deterministic pre-processing (no LLM)

Each step is an idempotent `visvarupa` subcommand (planned). Each writes DuckDB tables and a JSON summary to stdout.

### 3.1 `fetch`
- Download into `data/raw/<source_id>/`. Record `FETCH.json` with the URL, the HTTP `ETag`/`Last-Modified`, the byte count and the sha256.
- **Polite crawling for HTML sources:**
  - ≤ 1 request/s
  - a generic `User-Agent: visvarupa-fetch/0.1` (no personal details)
  - resumable via a per-URL cache in `data/raw/<source_id>/cache/`
  - robots.txt honoured
- Archives are extracted into their own empty directory, treated as untrusted, and **never executed**.

### 3.2 `stage` (parse to canonical rows)
- **Normalise.** Use one parser per source. Each step outputs **IAST, NFC**:
  - Unicode NFC
  - unify danda/double-danda
  - strip zero-width characters
  - convert the source transliteration (CSX / Velthuis / HK / ITRANS / Devanāgarī) to IAST with `indic-transliteration`
  - generate Devanāgarī from IAST, never the other way round
- **Address.** Parse each source line id into `(book, chapter, verse, pada)`. Then:
  - keep prose passages as numbered units
  - exclude star (`*`) passages and appendices from the constituted text, but keep them in `staged.excluded` for later overlays
- **Spine.** Count verses per chapter and compare against published per-parvan and per-kāṇḍa totals. The build fails on any mismatch that isn't explained in `stage/known_gaps.yaml`.
- **Smith CE parsing specifics:**
  - The line id is `PPAAAVVVp`.
  - A line whose id has **no pāda letter** is a speaker line (`X uvāca`). It applies to the following verses until the next speaker line.
  - An uppercase pāda letter marks prose.
  - Normalise ISO-15919 marks to IAST: `ṁ→ṃ`, `r̥→ṛ`, `r̥̄→ṝ`, `l̥→ḷ`.
  - Strip CRLF.
- **Gloss alignment** (CE ↔ Ganguli, which uses vulgate numbering). **Start from the Brodbeck & Black concordance** (`5-full.tsv`; §2.1 #3), which already maps every Ganguli section to CE chapter/verse ranges. Our code only refines it within sections, using speaker sequences (Ganguli's "X said:" ↔ CE `X uvāca`), proper-name sequences and length ratios.
  - Output is `bridges/align/mbh~mbh-kmg.tsv`, with a `method` (`concordance` / `refined` / `unaligned`) and a `score` on every row.
  - Anything below threshold stays `unaligned` and is **never** guessed.
- **Rāmāyaṇa alignment:** `vr` (vulgate) ↔ `vr-ce` (DCS Baroda CE). No published concordance exists, so this is built by fuzzy matching of normalised Sanskrit pādas (rapidfuzz, ≥ 0.9, monotonic within kāṇḍa). It produces `bridges/align/vr~vr-ce.tsv` and the per-verse `in_ce` flag. Dutt ↔ `vr` is aligned at sarga level, then by speaker and name sequence.
- **OCR repair** (scanned Indian translations): de-hyphenate, rejoin lines, strip running heads and page numbers, and repair diacritics using a whitelist of known names (generated from the alias seed). Every repair is logged to `staged.ocr_repairs`, so it can be audited and reverted.

### 3.3 `tag` (Layer 1 and mention pre-pass)
- **Speaker tags:** regex `^(?P<name>[\w\s]+?)\s+uvāca$` on the Sanskrit, and `^(?P<name>[A-Z][\w\s-]+?) said[,:]` on the gloss. Speaker names are resolved through the alias seed.
- **Frame stack:** a curated `packs/mbh/frames.yaml` / `packs/ram/frames.yaml` (≈ 15–25 entries) declares the narrator→listener frames and their ranges. The tagger nests every turn inside the right frame and computes `depth`. Mismatches (a speaker outside any declared frame) are reported and never guessed.
- **Alias mentions:** an Aho-Corasick scan over normalised stem keys, after deterministic stripping of nominal endings. That handles *arjunaḥ / arjunam / arjunena / arjuna (voc.)*, with vocatives flagged. Each mention is then resolved by:
  1. exact unambiguous match
  2. discourse context (addressee, speaker)
  3. book-scope priors

  Everything else is stored as `ambiguous` with its candidate list, or as `unknown`.
- **Triggers** for Layer 3: lemma lists per mechanic, matched in the Sanskrit and, where aligned, the gloss.
  - curse: *śap-, śāpa, abhiśap-* · curse
  - boon: *vara, varaṃ dā-, varaya-* · boon
  - vow: *pratijñā, vrata, śapatha* · vow / swore / oath
  - conflict: *dharma* with *saṃśaya / kiṃ kartavyam* · dilemma cues

  The result is `staged.triggers(chapter, mechanic, hits)`.
- **Co-occurrence** (`basis: derived`): entity pairs per chapter. Used for metrics and candidate generation, never shown as authoritative edges.

### 3.4 `audit-tokens` (chunking and cost)
- The **job unit is one chapter** (adhyāya or sarga). Chapters over 120 verses are split into windows of ≤ 80 verses with a 4-verse overlap, cut at speaker boundaries where possible.
- Measure tokens on a 50-chapter stratified sample with the token-counting endpoint. That gives a measured chars→tokens ratio per script (IAST, English). Apply the ratio to every job, offline.
- Emit `token_audit.json`: a per-job size histogram, the largest jobs, projected input and output per model, and the pilot and full-run cost (§5).

---

## 4. Staging DB schema (`data/staged/itihasa.duckdb`)

```sql
sources(source_id PK, title, role, lang, url, licence, redistribute, sha256, retrieved)
verses(corpus, book, chapter, verse, pada, locus PK, iast, dev, source_id, line_id_raw, is_prose)
excluded(corpus, ref_raw, kind /*star|appendix*/, iast, source_id)
chapters(corpus, book, chapter, n_verses, section, PRIMARY KEY(corpus,book,chapter))
gloss(gloss_corpus, ref, text_en, source_id, ocr_confidence)
align(corpus, locus, gloss_corpus, gloss_ref, level /*book|chapter|verse*/, method, score)
segments(seg_id PK, corpus, from_locus, to_locus, speaker_id, addressee_id, depth, parent_seg)
mentions(locus, surface, norm_key, case_hint, status /*resolved|ambiguous|unknown*/, entity_id, candidates JSON, method)
triggers(corpus, book, chapter, mechanic, hits JSON)
jobs(job_id PK, job_sha256, corpus, from_locus, to_locus, task, est_in_tokens, prompt_version)
ledger(job_sha256, prompt_version, model, status, in_tokens, out_tokens, cost_usd, result_path, finished_at)
claims(claim_id PK, job_id, s, p, t, locus, to_locus, quote, conf, grounding /*exact|normalised|soft|rejected*/, bucket /*auto|review|conflict|quarantine*/)
```

Parquet snapshots of `verses`, `align`, `segments` and `mentions` are exported for contributors who don't use DuckDB.

---

## 5. Extraction budget: in-agent workqueues (no external API)

**Locked:** no paid LLM API is used, and no API-cost model is maintained. Extraction runs inside coding agents
(Claude Code / Cursor / Codex subagents) over `workqueue/<epic>/batches/*.md`.

### 5.1 Principles

1. **Zero model tokens on what code can do.** These are all deterministic (§3):
   - structure and spine
   - speakers and frames
   - alias mentions, including vocative→addressee resolution and curated priors
   - alignments
   - Layer-3 cue flags
2. **The model sees pre-resolved `@handles`, not raw entity discovery.** It returns compact claims that cite a locus and a verbatim quote.
3. **One read per chapter.** Layer 2 and Layer 3 come out of the same batch. Cross-chapter causal stitching later runs over extracted mechanic nodes only.
4. **One subagent per batch.** The main session never loads batch text. `state.json` (with a lock file) makes the run resumable across sessions and contributors.
5. **Pilot first.** Pilot batches cover:
   - the Gītā (cross-checkable against the Gītā pack)
   - the Rāmopākhyāna (bridge check)
   - the Ādi genealogy
   - the Rāmāyaṇa Bāla 1–5 and Ayodhyā 9–12 and 63–64 (golden chain 5)

   `queue claim` hands these out before the rest.

### 5.2 Measured workqueue size (from `visvarupa queue build`)

These are agent-context estimates for planning sessions; they carry no cost model.

| Epic | Batches | Pilot | With curse/boon/vow cues | Est. batch tokens (total) |
| --- | --- | --- | --- | --- |
| Mahābhārata | 2,032 (1,995 adhyāyas; > 120-verse chapters windowed) | 40 | 513 | ≈ 7.2 M |
| Rāmāyaṇa | 659 (648 sargas; windowed) | 11 | 167 | ≈ 1.7 M |

Each batch averages about 3.6k tokens to read. The output is a few hundred to about 2k tokens of claims. Sessions can work per parvan, or claim a parvan in a GitHub issue and submit one PR per parvan.

## 6. Exact Phase 1 build order (commands to implement next)

| # | Command (planned) | Implements | Exit criterion |
| --- | --- | --- | --- |
| 1 | `uv init` + `pyproject.toml` (typer, pydantic, duckdb, pyarrow, orjson, indic-transliteration, rapidfuzz, pyahocorasick, networkx) + `.gitattributes` + `ruff`/`pytest` config | scaffold | `uv run visvarupa --help` works |
| 2 | `visvarupa.contract` (pydantic models) + `ids.py` (locus/id grammar, folding) + `schemas/` generation | ARCH §2–3 | ≥ 40 unit tests on grammar and normalisation |
| 3 | `visvarupa validate` G0–G5, G7, G10 (no passages needed) | ARCH §6 | **Gita pack via adapter passes** (step 4) |
| 4 | `visvarupa adapt gitagraph --src D:\GitaGraph` | ARCH §8 | `packs/gita` validates; counts match GitaGraph's own `stats` |
| 5 | `visvarupa fetch` (+ `FETCH.json`, polite crawler, sha256). Sources: Smith `MBh01–18` (UR) · `mahabharata-align-copy` (Ganguli plus concordance) · DCS sparse checkout (two epic folders) · IITK VRAM Sanskrit and commentaries (≈ 24k verse pages at ≤ 1 req/s ≈ 7 h, resumable; or its API if Tier A is exposed) · PG #57265 · Dutt archive.org OCR | §2, §3.1 | each source fetched and pinned; **requires your approval of §2 and the IITK licence check first** |
| 6 | `visvarupa stage mbh` / `stage vr` (parsers, spine, `known_gaps.yaml`) | §3.2, §4 | spine totals match published totals |
| 7 | `visvarupa align mbh mbh-kmg` (concordance-seeded) + `align gita-bhishma` + `align vr vr-ce` | §3.2 | Gītā alignment 700/700 (or every gap explained); CE↔Ganguli chapter coverage ≥ 99% with the Droṇa gaps listed; vulgate↔CE `in_ce` flag on every `vr` verse |
| 8 | Seed `aliases.tsv` + `frames.yaml` for both epics (human-reviewed) | ARCH §4 | reviewed in a PR |
| 9 | `visvarupa tag` (speakers, frames, mentions, triggers) | §3.3 | resolution rate and unknown-name list reported per book |
| 10 | `visvarupa queue build` (supersedes `audit-tokens`) | §5 | batch files + `state.json` per epic |
| 11 | ~~Gold set~~ (deferred by decision: quality via gates + spot checks) | | |
| — | Phase 2: launch extraction, `promote`, bridges, `web/` | | |

---

## 7. Risks

| Risk | Mitigation |
| --- | --- |
| CE ↔ vulgate misalignment silently corrupts gloss-based claims | Claims are always cited to **CE loci** (Sanskrit quotes, checked by G6). The gloss is display and assist only; unaligned chapters show no gloss rather than a wrong one. |
| OCR noise in scanned Indian translations | Repairs are logged and reversible. A gloss is never used as a quote source for G6. Low-OCR-confidence pages are flagged in `quality`. |
| A source site's terms forbid bulk download or redistribution | `redistribute:false`: stage locally for extraction, commit **loci + metadata only**, and link out. |
| Alias explosion (Pārtha / Bhārata / Kaunteya…) | Discourse-context resolution plus scope priors plus closed-candidate adjudication. Ambiguity is never auto-merged (ARCH §4 L2). |
| LLM hallucinated loci or quotes | The model only sees handles and quotes from the job text. G5 rejects any locus outside the job window; G6 rejects any quote not found in the staged verse. |
| Scope creep into Harivaṃśa or star passages | Out of scope for v1, as declared in the manifest's `coverage`. Overlays come later. |

---

## 8. Phase 1 results (measured 2026-11-23, from CLI output)

### Mahābhārata (`data/staged/itihasa.duckdb`, corpus `mbh`)

| Item | Result |
| --- | --- |
| BORI CE verses | **73,816** in **1,995 adhyāyas** across 18 parvans. Every parvan's adhyāya count matches the published CE (Ādi 225 … Svargārohaṇa 5). |
| Prose units / speaker lines | 386 / 6,236 |
| Spine sections | 90 upaparvans (via Ganguli section names + concordance), plus *Bhagavadgītā (embedded text)* 6.23.1–6.40.78 and *Rāmopākhyāna* 3.258–3.276 |
| Ganguli gloss | 1,976 sections staged. The Brodbeck & Black concordance has 2,097 rows, so **1,994 / 1,995 CE adhyāyas (99.95%)** have a Ganguli section. |
| Gītā ↔ Bhīṣma | **700 / 700** canonical verses aligned (636 exact, 64 fuzzy). Only the non-canonical bg 13.1 is unaligned. |
| M.N. Dutt gloss | 843 OCR chapters (Ādi, Bhīṣma, Śānti, Anuśāsana, Āśvamedhika). 650 are linked to Ganguli sections, and through them to the CE. |
| Speakers | 6,237 segments, 4,835 with a resolved speaker. Narrators are tied to their frame listener (Sañjaya → Dhṛtarāṣṭra, Vaiśaṃpāyana → Janamejaya, …). |
| Mentions | 63,120 hits. 60.0% are resolved deterministically, including 2,325 vocatives resolved to the turn's addressee. The rest are ambiguous or compound and go to the batches as candidates. |

### Rāmāyaṇa (corpora `vr`, `vr-ce`)

| Item | Result |
| --- | --- |
| IIT Kanpur / RSVP vulgate | **23,507 verses**, **648 sargas** across 7 kāṇḍas (Bā 77, Ay 119, Ār 75, Ki 67, Su 68, Yu 131, Utt 111). The 213 listed refs without text (incl. 4 single-entry sargas) are excluded. |
| Baroda CE (DCS) | **18,715 verses**, **606 sargas**, matching the CE counts (76/111/71/66/66/116/100) |
| Vulgate ↔ CE | 13,931 vulgate verses (59.3%) matched to a CE verse at ≥ 0.85 similarity. This conservative `in_ce` flag is written to `bridges/align/vr~vr-ce.tsv`. |
| M.N. Dutt gloss | 439 sections: Bā 75 and Ay 119 from the proofread PG #57265; Ār 44, Ki 34, Su 37, Yu 63, Utt 67 from OCR. 431 are aligned to sargas (name-overlap score recorded). |
| Mentions | 12,583 hits. 52% resolved (incl. 1,782 by curated prior, e.g. *rāma* → Rāma, not Paraśurāma). |

### Workqueues

`workqueue/mahabharata`: **2,032 batches** (40 pilot). `workqueue/ramayana`: **659 batches** (11 pilot).
Both have a `state.json` and are ready for `queue claim`.
