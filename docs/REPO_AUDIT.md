# Viśvarūpa: Repo Audit (Phase 0)

**Date:** 2026-11-23
**Scope:** read-only audit of six sibling repos on `D:\`. Nothing outside `D:\visvarupa` was modified.
**Method:** each repo was audited independently. File paths and counts were checked against the files on disk. Facts marked *(inferred)* were not directly observed. Spot-checks that we re-ran by hand are marked ✔.

---

## 0. Summary

| Repo | Role for Viśvarūpa | Scale | Verdict |
|---|---|---|---|
| **GitaGraph** (GitaViśva) | UX and performance reference | 857 nodes / 5,350 edges, 701 verses | **Copy its patterns.** Static compiled JSON, precomputed layout, capped ego views, verified build gate. |
| **Upasarathi** | UX, framing and performance reference | 1,998 nodes / 12,252 edges (1,438 stored), 13 texts | **Best model to follow.** Per-chapter lazy shards, derived structural edges, every edge has a `basis`, editorial content labelled, 15-node focus cap. |
| **VedaGraph** | Lag diagnosis; adapter source | 164,601 nodes / 509,769 edges (71,773 / 272,373 public) | **Wrap its data (best provenance model on the drive); don't copy its frontend.** About 8.5 MB is decoded on the main thread, and 49% of public nodes are LLM-assertion nodes. |
| **KashmiriSaivismKG** (Trikakosh) | Adapter source | 582 nodes / 794 edges, 322 verses, 5 texts | **Adapt it, with repairs.** Large parts of the data are placeholders (see §4). |
| **RamayanaGraph** V1 | What not to do | ~20k nodes claimed, but only 53 curated edges | **Rebuild from scratch.** It has no verse provenance, no Uttara Kāṇḍa, and is Griffith-derived. |
| **KG_Skill** (KumoKG) | Validation, alias and provenance ideas | 151 tests, CLI with 26 commands | **Re-implement the ideas from scratch; do not copy code.** Its licence is PolyForm *Noncommercial* (see §6). |

**The one-line lesson:** the fast apps (GitaGraph, Upasarathi) do no graph work at runtime and never draw more than a few dozen nodes at once. The slow and shallow ones load everything, lay it out live, and keep provenance off the edges.

---

## 1. GitaGraph (`D:\GitaGraph`): gold standard for speed

### Stack
- Next 15.5 (App Router), React 19.3, TS 5.9, Tailwind 4.3, Zustand 5.
- **graphology** 0.26: in-memory model plus louvain, shortest-path and traversal.
- **@xyflow/react** 12 (React Flow): the 2D "Lineage" editorial view.
- **react-force-graph-3d** plus three.js: the 3D "Explore" view.
- A custom `<canvas>` for the home-page preview.
- `@orama/orama` for BM25/hybrid search.
- Deployed on Vercel as static output. A service worker caches `/data` cache-first.

### Data
All of it is committed build output in `public/data/`.

| File | Size | Content |
|---|---|---|
| `gita-graph.json` | 942 KB | 857 nodes, 5,350 edges, plus `meta`, `schema`, `threads`, `dialogues`, `chains` |
| `gita-verses.json` | 2.37 MB | 701 verses: Sanskrit, IAST, padaccheda, meter, 5 EN and 2 HI translations |
| `gita-layout.json` | 26 KB | precomputed `{id: [x,y,z]}` (d3-force-3d, 350 ticks) |
| `commentary/BG_c.v.json` | 701 files, 33.7 MB total | **fetched per verse on demand** |

- **Node types:** Chapter 18, Verse 701, Character 16, SanskritConcept 67, Emotion 33, LifeDilemma 22.
- **Edge types:** 22, in three groups (structure / lexical / curated). See `src/lib/graph/relations.ts:15-48`; each has a verb, an inverse, a pathCost and a RAG weight.
- **IDs:** namespaced, e.g. `BG_2.47`, `CH_2`, `concept:x`, `dilemma:x`, `character:x`.
- **Provenance:** curated edges cite their grounding verses in `props.verses`; edge rationale lives in `props.why`.

### Why it's fast
1. **No runtime layout.** Positions are precomputed by `scripts/build-layout.mjs` using shared constants in `src/lib/graph/layoutParams.ts`. All nodes get `fx/fy/fz`; the live force simulation is only a fallback when fewer than 95% of node ids have positions.
2. **Bounded views.** The ego/focus view caps neighbours at 40 (28 on mobile), round-robin across relation kinds (`src/lib/graph/ego.ts:37-84`). The 2D Lineage view is a fixed column layout of 20–40 React Flow cards, with no simulation (`LineageGraph2D.tsx:146-194`). Below 760 px it switches to a list.
3. **Draw-call batching.** 5,350 links are drawn in ≤ 8 `LineSegments` draw calls; 701 verses use one `InstancedMesh`. Labels are created lazily and fade with distance. The render loop pauses when idle. A device tier detects low-end hardware. Recorded in commit e96bd1a: main-thread blocking went from 7.0 s to 1.3 s, and throttled-phone fps from about 3 to 30.
4. **Deferred work.** Commentary is fetched per verse. The search index and embeddings are built in `requestIdleCallback`. Louvain runs only on demand.
5. **Deterministic, gated build.** `scripts/lib/verify.mjs` rejects the build on any dangling edge, duplicate, wrong verse count, missing speaker, or isolated ontology node. It also checks 84 Sanskrit text anchors. If any check fails, nothing is written.

### Weak spots (relevant at federated scale)
- The whole graph plus all verses load at startup (≈ 3.3 MB raw). That works for 857 nodes but would not for the Mahābhārata.
- No web workers. Pipeline sources include a GPL-3.0 repo (`vedicscriptures`), so pack licensing must track this.

### UX patterns to keep
- One route with `?view=` deep links (`node=`, `chapter=`, `trace=a,b`).
- Right dock on desktop, bottom sheet with snap points on phones.
- ⌘K command palette.
- Curated edges drawn **solid**, heuristic edges **dashed**.
- Typography: Inter (UI), Source Serif 4 (scripture), Tiro Devanagari Sanskrit.
- Colour: warm-neutral ramp plus a single saffron accent; three colour-blind-validated hues for node kinds.
- Dijkstra path finder ("Sutra path").

---

## 2. Upasarathi (`D:\UpanishadGanga\upasarathi`): gold standard for framing and lazy loading

### Stack
- Next 15.5, React 19.3, TS 5.9, Tailwind 4.3.
- React Flow plus dagre for small graphs; `react-force-graph-2d/3d` for the map.
- `onnxruntime-web` (Piper TTS in a web worker).
- Static-first on Vercel. The only server code is three edge routes, which relay the visitor's own LLM key (BYOK).
- `harness/` is an LLM-alignment eval CLI (baseline vs. honesty control vs. graph-grounded). It is not a Cloudflare worker.

### Data
- **13 Upaniṣads, 1,693 mantras plus 13 śānti.**
- **1,998 nodes:** Veda, Upanishad, Verse 1,706, Concept 65, Dilemma 12, Person 38, Story 29, External 55, Stem 70, Axis 6.
- **12,252 edges,** of which only **1,438 are stored**. The derived edges (PART_OF, NEXT, HAS_STEM) are rebuilt on load in `src/lib/core/graph.ts:72-84`.
- **Every stored edge has a `basis`** (`text` / `shankara` / `editorial`) and a `why`. Editorial edges carry `reviewed:false`.
- **Passage IDs** look like `KaU_1.2.2`, `ChU_6.8.7`, `IU_15`, with śānti as `_0`. **External nodes** already reference other corpora: `BG_2.20`, `RV_1.164.20`, `YV_31.18`, `BS_1.1.2`. These are free seed bridges for us.
- **Sources:**
  - Sanskrit: upanishads.org.in and Wikisource.
  - English: Panoli, Gambhīrānanda, Swahananda, Mādhavānanda and others, plus Hume 1921 (OCR).
  - Śaṅkara bhāṣya: Wisdom Library and archive.org OCR.
  - Word analysis: DCS, aligned by `ingest-words.mjs`.
- **No LLM generated any of the data.**

### Why it's fast (best lazy-loading design we have)
- **Small first payload.** `index.json` is 167 KB (texts, concepts, verse id triples) and `graph.json` is 452 KB. The full text is split as `corpus/<up>/<chapter>.json` (95 files) and `bhashya/<up>/<chapter>.json` (95 files), fetched only when a chapter is opened (`src/lib/client/data.ts:61-63`).
- **Heavy files load on intent.** The 2.4 MB of all verse "lite" files loads only for Ask, the search palette, and harness runs. `lemmas.json` (565 KB) loads only when a word is clicked.
- **Focus view capped at 15 nodes,** ranked by `REL_WEIGHT` (`graph.ts:29-45`). HAS_STEM links are never drawn. Labels use level of detail by type and zoom. The whole-map view pins all 1,998 nodes from `layout.json` with `cooldownTicks=0`.
- **Static pages.** `generateStaticParams` pre-renders 1,706 verse pages. That is fine for Upaniṣads but **not** for the 74k Mahābhārata verses (see the architecture doc).

### Integrity gate (strongest of all repos)
`scripts/lib/compile.mjs` has about 60 `err()` checks. A build fails on:
- wrong mantra counts, or a missing śānti, IAST or translation;
- IAST/Devanāgarī anchors that don't match the passage;
- dangling, duplicate or isolated nodes, or self-loops;
- a semantic edge without `why`;
- a concept with fewer than 2 verses, or a dilemma with fewer than 3.

`verify.mjs` then rebuilds and checks that the committed artifacts are **byte-identical** to the fresh build. There are 95 offline tests.

### Framing (the "conceptual thesis")
- **Thesis:** "Modern AI is trained to please you. The Upanishads were written to wake you up." It is built on the śreyas/preyas split (KaU 1.2.2), and the data model carries it: dilemmas have `preyas`/`shreyas` fields, and concepts have `contrasts`.
- **Story-first navigation:** "Start with a story, not a graph." Guided paths go read → contrast → reflect.
- **Every editorial layer is labelled** ("Editorial note · not a translation"). Gaps are shown as coverage, never hidden.
- **Viśvarūpa should adopt this pattern:** each pack declares a thesis and guided paths in its manifest.

### Licensing flag
Several English translations (Gambhīrānanda, Panoli, Mādhavānanda) are likely still in copyright, and Hume is a Western translator. **The adapter will import Sanskrit text, graph structure and editorial edges, and link out to translations rather than redistributing them** (decision needed; see the architecture doc §8).

---

## 3. VedaGraph (`D:\VedaGraph`): the lag diagnosis

### Stack
**Backend**
- Python 3.12 and FastAPI.
- **Neo4j 5.26** with APOC and GDS. In production this is **AuraDB Free** (capped at 400k relationships), so 154k `MENTIONS_LEMMA` edges are dropped there.
- The API runs on **Render free** (512 MB, Singapore), kept awake by a 10-minute GitHub cron ping.
- 232 scripts and 51 JSON schemas. A few service files are 140–210 KB each.

**Frontend**
- Next 16, React 19 and three.js, with a **custom WebGL engine** (`frontend/src/lib/world/engine.ts`, 148 KB).
- It draws one `Points` shader for all nodes and one `LineSegments` for all edges.
- Layout is precomputed offline (`scripts/build-world.mjs`, 320 ticks, constellations first).
- CI covers Python only; nothing builds, tests or benchmarks the frontend.

### Data size
- `data/` is **3.9 GB** (staging alone is 2.7 GB of backup JSONL and Neo4j dumps).
- **Full graph:** 164,601 nodes / 509,769 relationships. **Public world:** 71,773 nodes / 272,373 edges (`world.json` → `semanticEdges` 233,538, `maxDegree` 7,522 ✔).
- Browser payload ✔:

| File | Size |
|---|---|
| `world.bin` | **4,015,669 B** (served uncompressed) |
| `world.labels.json` | **4,493,076 B** (2.79 MB of which are opaque IDs) |

- **Node mix:**
  - TextVersion 58,786
  - **SemanticAssertion 35,131 (reified LLM assertions)**
  - Mantra 20,210
  - Translation 18,427
  - Lemma 10,031
  - Formula 4,825
  - Rishi 729, Chandas 575, Concept 384, Devata 214
- **Edge bloat:** 51,368 edges each repeat a `confidence_field_withdrawn_because` paragraph, and 25,470 more repeat `calibration_absence_reason`. That is about 714 bytes per edge spent on commentary.

### The lag, ranked by impact
1. **The data doubled after tuning, with no re-measurement.**
   - Commit `c79d55e` (2026-09-17) took the world from 35,370 nodes / 185,693 edges to 71,773 / 272,373. The cause was LLM SemanticAssertion nodes getting distinct IDs: **49% of the public nodes are reified assertions**, not texts or entities.
   - All perf budgets and reports (`docs/reports/FRONTEND_GRAPH_PERF_*.md`, 2026-09-14) were measured at 35k. Nothing in CI caught the change.
2. **About 8.5 MB of payload is decoded on the main thread, in one go.**
   - `world.bin` is served without compression (`application/octet-stream` is skipped).
   - `world.labels.json` goes through `JSON.parse`, then a 71,773-entry Map is built with regex work.
   - `buildAdjacency` makes two passes over 272k edges (`artifact.ts:159-185`).
   - There are no Web Workers, although one was planned in the design docs.
3. **All 272k edges are uploaded to the GPU (≈ 15.2 MB of buffers), but only `WORLD_EDGE_BUDGET = 24_000` are ever drawn** ✔ (`engine.ts:84`).
   - Per-vertex colour is a constant, yet it is re-uploaded on every theme change.
   - Rendering is fill-rate bound: `antialias:true` and DPR up to 2.
4. **The picking index is fully rebuilt on every camera change.** On the next hover, all 71,773 nodes are re-projected (`engine.ts:883-885`, `:2227-2258`).
5. **React churn.**
   - Hover and stats `setState` calls re-render `WorldView`.
   - Hub neighbour arrays go into state (Indra has degree 7,522).
   - Search NFD-folds all 71,773 labels on every keystroke, with no prebuilt index.
   - There is no `React.memo` anywhere in `src`.
6. **No device tiering.** Any phone with a hardware GPU gets the full 3D world. At 35k nodes the measured p95 was already 83 ms under a 4× CPU throttle.
7. **Pages wait on a free-tier backend.**
   - Server pages make about 9 API calls per homepage render to Render free + Aura Free.
   - Aggregates are never cached.
   - Timeouts are 30 s, and Ask has a 345 s proxy timeout.
8. **Smaller costs:** 572 KB of global CSS, `backdrop-filter: blur` on the sticky header, and 1.31 MB of uncompressed JS on `/graph`.

**Root cause in one sentence:** VedaGraph treats "the world" as a single artifact. Every node and every edge (including LLM assertions and lexical lemmas) is shipped, decoded and GPU-uploaded before the first frame. A database-backed free-tier API then serves every other page.

### What is excellent and should be reused
- **Identity design** (`docs/architecture/ID_SPEC.md`):
  - canonical keys `VG:RV:SAK:M01:S001:V001`
  - unpadded URNs
  - UUIDv5 over the URN
  - display citations (`RV 1.1.1`) kept separate from identity
- **Provenance on edges:**
  - `evidence[{locator, quote}]`
  - `source_id`
  - `knowledge_layer` (L1–L4 mapped to TIER_A–D)
  - `provenance_class` (`SOURCE_EXPLICIT` / `SOURCE_DERIVED_SCOPE`)
  - `scope_origin` (`SUKTA_WIDE` / `MANTRA_RANGE` / `SINGLE_MANTRA`)
  - `attribution_precision`
  - `run_id`, `method`

  This is the most rigorous provenance model on the drive. The Anukramaṇī-derived **ṛṣi / devatā / chandas** assertions (HAS_RISHI 17,889; HAS_DEVATA 10,558; HAS_CHANDAS 16,298) are high-value, deterministic data.
- **ADRs:**
  - canonical JSONL first; never write directly from source to the DB (ADR-001)
  - LLM output is candidate-only (ADR-006, ADR-014)
- **Hash-pinned manifest plus immutable artifacts** (`artifact.ts:293-310`).

### Licence flags
- **The code is PolyForm Noncommercial** ✔. As with KumoKG, the Viśvarūpa adapter must read VedaGraph's *data files*, never import its code.
- **Data rights** (`source_artifacts.yaml`): 15 UNKNOWN, 10 public domain, 10 Apache-2.0, 6 permission-required, 6 CC BY-SA, 2 CC BY-NC-SA, 3 reference-only, 1 CC BY.
- **The Ṛgveda Sanskrit text (GRETIL Aufrecht) is CC BY-NC-SA.** It cannot be shipped in a permissively licensed pack. Ship loci and metadata, and link out, until an alternative is chosen.
- The translations used (Griffith, Whitney) are Western, so under our rules they are excluded from display.

---

## 4. KashmiriSaivismKG / Trikakosh (`D:\KashmiriSaivismKG`)

### Stack
- Vite 8, React 19.3, Tailwind 4.3, `d3-force` 3 (Canvas2D), on Cloudflare Pages.
- No backend: all JSON is statically imported (`src/services/graphService.ts:1-14`).
- The layout runs d3-force at runtime with random jitter. That is fine at 582 nodes but is the VedaGraph anti-pattern at scale.

### Data (`src/data/`)
- **Texts:** PH 20, SS 77, SK 53, VBT 162 (v.163 missing), BS 10 = 322 verses.
- **Ontology:** 36 Tattvas, 92 Concepts, 4 Upāyas, 3 Malas, 8 Masters, 112 Dhāraṇās.
- **582 nodes, 794 edges** ✔. Edge types: GROUNDED_IN 224, USES_UPAYA 213, EXPLAINS_CONCEPT 206, MAPS_TO_TATTVA 134, plus 17 lineage and doctrinal edges.
- **Provenance:**
  - Per text and per verse: `{source, sourceUrl (GRETIL raw), sha256, verification_status, editionNotes}`.
  - **Edges carry no provenance.**
  - There are no translations; the glosses are original.
  - **No alias fields at all.**

### Data-quality problems (must be fixed in the adapter, not hidden)
- **IAST is a placeholder for all 162 VBT verses** ✔ (`"vijñānabhairavatantra verse 1"`) and for 52 of 53 SK verses.
- `padaccheda` (word split) is real only for PH.
- `practicalContext` is templated (5 distinct values across SK).
- All 112 dhāraṇās share one identical `rationale`. Dhāraṇā N is mapped to VBT.(N+23) by formula (`scripts/build_corpus.py:953`).
- VBT segmentation errors at VBT.24 and VBT.155.
- **139 nodes are orphans.** The SK/VBT verse arrays and the ontology-side arrays were never turned into edges. Re-projecting them brings the edge count from 794 to about 1,771, and `relatedVerses` adds about 566 RELATED_TO pairs.
- `verification_status: "verified_canonical"` is applied to templated content.
- Concepts duplicate Mala and Upāya nodes (e.g. `CONCEPT.ANAVA_MALA` vs `MALA.ANAVA`).

### What's genuinely good
- sha256-pinned GRETIL raw sources.
- Deterministic, LLM-free scripts.
- A clean ID scheme (`SS.1.1`, `TATTVA.01`).
- A pedagogical `stage` order of texts.
- An explicit ethics boundary around initiated content.

---

## 5. RamayanaGraph V1 (`D:\RamayanaGraph`): what was missing

### What it actually was
- **Stack:** Neo4j (Docker), Streamlit, Groq LLM chat, and a Next 16 frontend with react-force-graph.
- **The graph was never extracted from the text.** `build_kg.py` loads precomputed CSVs that are **derived from Griffith** (a Western translation) plus hand-typed lists:
  - 53 curated edges (`:610-671`)
  - 18 events (`:703-759`)
  - 10 concepts
  - an alias dict of 82 aliases → 43 names (`:57-103`)
- **Verse JSON:** 18,632 English records across 6 kāṇḍas / 534 sargas. It likely comes from valmikiramayan.net *(inferred)*, which has unclear licence. It contains **no Sanskrit**.
- **No graph export exists.** The data lives only in a Docker volume.
- ARTICLE.md claims "250+ curated edges, 40+ events, 30+ concepts, 20+ weapons". The code has 53, 18, 10 and 0.

### Gap list (these become V2 acceptance criteria)
1. **No Uttara Kāṇḍa** (6 of 7 kāṇḍas).
2. **No verse-level provenance on any character, edge or event.** Verse nodes connect to nothing.
3. **Wrong numbering:** `verse` is a running count, not the śloka number. 1,535 of 2,067 Bāla records disagree with the real śloka number, and one duplicate is lost on MERGE.
4. **Two translations with no alignment** (Griffith's 493 cantos vs the JSON's 534 sargas).
5. **No Sanskrit.**
6. **Alias failure:**
   - Missing aliases: Dāśarathi, Raghunandana, Daśānana, Laṅkeśa, Kauśika, Bhūmijā, Pavanasuta and others.
   - "Satrughna" vs "Shatrughna" ends up as two separate nodes.
   - Four alias tables disagree with each other.
   - The frontend matches substrings, so "ram" matches "Ramayana".
7. **No curses, boons, vows, astras, dynasties, armies or emotions,** even though the documented ontology lists them.
8. **Events:** 18, at kāṇḍa level only, with no chronology, no causality and no place.
9. **Geography:** 17 places with no coordinates. About 550 entities are typed "Unknown" (rivers and regions became "Characters").
10. **Relations:** 53 bare edges with no source and no confidence. There is no lineage (Ikṣvāku/Raghu exist only as co-occurrence tokens).
11. **Analytics:** VADER sentiment on archaic Griffith English, and co-occurrence counts with the book column off by one *(inferred)*.

**Salvage:** only the list of entity names (after review) and the 18 events as a coverage checklist. **Everything else is rebuilt** from the Sanskrit text, with verse-level provenance.

---

## 6. KG_Skill / KumoKG (`D:\KG_Skill`): ideas to borrow, code we must not copy

### Licence (decisive)
- **PolyForm Noncommercial 1.0.0** since the first commit ✔ (`LICENSE:1`; `COMMERCIAL_LICENSE.md`: "source-available, not open source").
- PolyForm forbids sublicensing, and MIT/Apache would grant commercial rights that PolyForm withholds. **So KumoKG code, prompts and SKILL.md text cannot be copied into an MIT/Apache Viśvarūpa.**
- **Options:**
  - **(a)** Re-implement the *ideas* from a written spec (algorithms aren't copyrightable; this is not legal advice).
  - **(b)** The KumoKG copyright holder relicenses selected modules to Viśvarūpa under MIT/Apache.

  Option (b) is a decision only the copyright holder can make. **Default plan: (a).**

### What it is
- An agent skill plus a Typer CLI (`kumokg`, 26 commands, compact JSON output).
- Built on pydantic v2, DuckDB, networkx and SQLite FTS5. No graph DB, **no embeddings, no LLM in resolution**.
- State lives in `.kumokg/`. Writes are atomic and IDs are content-hashed.

### Ideas worth re-implementing (lightweight)
| # | Idea | KumoKG location | Viśvarūpa form |
|---|---|---|---|
| 1 | **Quote grounding:** exact span → normalised substring → fuzzy ≥ 0.92 = *soft*, otherwise reject; pinned chunk sha256 | `verifier.py:142-176` | `gates/grounding.py`, with IAST/Devanāgarī-aware normalisation |
| 2 | **Typed evidence union** (`extra="forbid"`) | `ir.py:141-217` | `Prov` model with a `locus` and `quote`, plus `extractor` / `prompt_version` (missing in KumoKG) |
| 3 | **Four-bucket triage** (quarantine / conflict / review / auto, confidence 0.75) | `verifier.py:686-718` | Maps directly onto PR review: auto → merge; review → reviewer checklist |
| 4 | **Per-class alias resolver;** asymmetric token subset; ambiguous matches **never auto-merged** | `verifier.py:259-353` | `aliases.py` plus context priors (speaker, book scope) for patronymics |
| 5 | **Closed-world ontology grammar** (`functional`, `symmetric`, cue phrases); unknown triples go to `proposed_schema_extensions` | `ir.py:335-487` | `ontology.yaml` per pack; unknown triples go to `proposals.jsonl` |
| 6 | **Doctor scorecard** (grounding %, schema %, contradictions, orphans, dangling, source re-hash) | `verifier.py:815-925` | `visvarupa doctor` → CI gate |
| 7 | **sha-keyed `processed.jsonl` ledger;** small batch files that embed ontology and calibration; idempotent import | `worker_pool.py:286-370` | DuckDB `jobs` table plus file queue for agent-mode extraction |
| 8 | **Calibration loop:** reviewer rejections become negative examples in the next batches | `patcher.py:75-129` | `packs/<id>/calibration.jsonl` |
| 9 | **Agent hygiene:** "never read raw sources into context"; "report numbers from CLI output only"; SKILL.md size test (≤ 6 KB, ≤ 220 lines) | `SKILL.md:20-25`, `tests/test_m6_skill_compliance.py` | Rules in `CLAUDE.md` plus our own skill-size test |

### Too heavy (skip)
- 10 DB export adapters
- the Studio web UI
- the bi-temporal supersede machinery
- PDF/VLM multimodal triage
- the MCP server
- PPR/Louvain retrieval
- the eval harness

---

## 7. Cross-repo lessons → Viśvarūpa rules

| Lesson | Evidence | Rule in Viśvarūpa |
|---|---|---|
| Precompute everything that can be precomputed | GitaGraph layout; Upasarathi `layout.json` with `cooldownTicks=0` | Zero runtime force simulation on more than 60 nodes; positions ship in the compiled pack |
| Cap what is drawn | Gita 40-node ego; Upasarathi 15-node focus | Hard view budgets, enforced by `visvarupa build --budgets` |
| Shard by text unit, load on intent | Upasarathi per-chapter corpus; Gita per-verse commentary | Pack shards per book/chapter; first pack payload ≤ 200 KB gz |
| Don't store what you can derive | Upasarathi derives 10.8k of 12.2k edges | Structural edges (PART_OF, NEXT) never stored |
| Every semantic edge needs `basis` + `why` + verse | Upasarathi `basis`; Trika and Ramayana V1 have no edge provenance | Strict `prov[]` on every stored edge (G5 gate) |
| Build gate that writes nothing on failure | Gita `verify.mjs`, Upasarathi `compile.mjs` | `visvarupa validate` exits non-zero; CI blocks the merge |
| Byte-identical rebuilds | Upasarathi `verify.mjs` | Deterministic compile (sorted JSONL, stable hashes) |
| Labelled editorial layers; show gaps as coverage | Upasarathi | `basis: editorial` styled differently; manifest `coverage` block |
| Claims ≠ code | Ramayana ARTICLE.md vs code; Trika README vs data | Counts in docs and UI are generated from `visvarupa stats` output, never typed by hand |
| Placeholder text marked "verified" | Trika IAST | `quality` flags per field; validator rejects placeholder patterns |
| Windows console breaks on IAST | cp1252 `UnicodeEncodeError` (seen during this audit; `python -I` also ignores `PYTHONUTF8`) | `PYTHONUTF8=1` **and** `-X utf8`; all file I/O `encoding="utf-8"` |
