# Viśvarūpa: Federated Tradition Pack Architecture

**Status:** Phase 1 has been built against this design. The amendments below override the original text where they differ.
**Read with:** [`REPO_AUDIT.md`](REPO_AUDIT.md) for the evidence behind every rule, and [`DATA_ACQUISITION_PLAN.md`](DATA_ACQUISITION_PLAN.md).

## Locked decisions and as-built amendments (Phase 1)

| Topic | Decision / as built |
| --- | --- |
| Licences | Code **MIT**; graph data **CC BY 4.0**; source texts keep their own licence (`redistribute` flag per source). |
| Prior repos | The owner holds all rights to GitaGraph, Upasarathi, VedaGraph, Trikakosh, RamayanaGraph and KumoKG. Logic may be ported under MIT, which supersedes D3. |
| Extraction | **No external LLM APIs.** In-agent extraction only, through `workqueue/<epic>/batches/*.md` + `state.json` (`visvarupa queue …`). The "api mode" and every API-cost estimate are withdrawn. |
| BORI CE | Fetched to gitignored `data/raw/`. Packs ship loci, short quotes and the Ganguli/Dutt gloss (D8 resolved without waiting on correspondence). |
| Rāmāyaṇa | Spine `vr` = IIT Kanpur / RSVP southern vulgate (7 kāṇḍas). Parallel corpus `vr-ce` = Baroda CE (DCS). Gloss = M.N. Dutt (D5 resolved). |
| File formats | `ontology.json` (was `.yaml`); `alias_registry.json`, entity-centric (was `aliases.tsv`). |
| Ids | Pack id is short (`gita`, `upan`, `veda`, `trika`, `mbh`, `ram`); the folder is the manifest `slug` (`bhagavad-gita`, …). Loci always end in a numeric verse; an optional text-slug first segment allows `up:katha.1.2.19` and `ks:ss.1.1`. |
| Spine | A list of units `{path, n \| verses[]}` (handles irregular numbering), plus named `sections` (upaparvans, embedded texts). |
| Validation | G0–G10 are implemented in `pipeline/visvarupa/gates.py`. Edges must cite a spine locus (no cite-only edges). Labels must be unique as IAST. G9 compiles the pack and enforces gzip budgets. |
| Compiled manifest | Text shards are not listed (derivable from the spine), so the 8 KB manifest budget holds for big packs. |
| Bridges | Alignment tables and the Rāmopākhyāna RETELLS record exist under `bridges/`. Upasarathi's 57 cross-pack candidates are in `packs/upanishads/bridge_candidates.jsonl`. The bridge validator is Phase 2. |

### Phase 2 amendments (as built)

| Topic | As built |
| --- | --- |
| Two edge layers | **Structural** comes from `seed-topology`, deterministic, 100% of both epics: `ADDRESSED_TO`, `NARRATED_BY`, `CO_OCCURS_WITH` (≥ 2 shared chapters, top-25 partners per entity, strongest partner always kept, so there are no orphans). **Causal** is LLM-extracted through the workqueue and `promote`. Each is marked by `props.layer` and lives in its own files (`structural-*` vs `extracted-*`). |
| Promote | Handles resolve from frozen snapshots. `new:` person/place entities dedupe through the alias registry. Mechanics, events and concepts merge by slug. Edges whose domain/range is wrong are rejected to `workqueue/<epic>/promote_rejected.json`. Missing shortcut edges are derived (marked `basis: derived`, `derived_from`). Implied causation means `status: review`. |
| Karma chains | `packs/<epic>/karma_chains.json`: maximal paths over the causal graph (`TRIGGERED_BY`/`EARNED_BY` reversed into cause→effect), ≥ 1 mechanic per chain, depth ≤ 12. Sub-paths are pruned. Each step carries its node's first locus and its cast (UTTERED_BY, GRANTED_TO …); each link carries locus, quote, explicit/implied and status. |
| Topology comparator | `compile` precomputes, per pack, density, Freeman degree and betweenness centralization, Louvain modularity, top brokers (sampled betweenness, k = 300, seed 7) and average path length (300 sampled sources). Persons-only graphs are used where a pack has ≥ 30 persons. Results go to `metrics.json` per pack and `web/public/data/comparator.json`. |
| Bridge engine | `bridges/hubs.json` holds 33 curated hubs (12 concepts, 12 figures, 8 places, 1 text) plus automatic hubs for figures shared by both epics. `bridges/links.json` holds hub membership (INSTANCE_OF / SAME_AS, never pack↔pack) and textual bridges (PARALLEL, QUOTES, CONTAINS_TEXT, RETELLS, COMMENTS_ON, RELATED_TO). `validate bridges` resolves every endpoint against the real pack nodes and spines. |
| Web data | `visvarupa compile` writes `web/public/data/{index.json, comparator.json, <slug>/<hash>/…, bridges/…}` (gitignored; CI builds it). The overview now carries labels and kinds, so a pack paints from **manifest + overview alone**, budget ≤ 6 KB gzip (every pack is currently < 6 KB). Each index entry also carries the pack's `ui` presentation (`order`, `plate`, `accent`, `accent_light`, `short`), so the web app lists, colours and illustrates a new Sacred Text without code changes. |

### Phase 11 amendments (as built): three-layer reading (Devanāgarī · IAST · English)

| Topic | As built |
| --- | --- |
| Sanskrit for the Vedas and Trika | `fetch-wikisource` / `ingest-wikisource` (`wikisource.py`) take Devanāgarī from Sanskrit Wikisource (CC BY-SA 4.0; every page pinned by oldid + sha256) and derive IAST deterministically. A verse ships only where the page numbers its unit exactly like the spine **and** its text matches the spine's own edition at that locus (VedaGraph / Trikakosh, read-only, never shipped; similarity ≥ 0.85, where a one-verse shift scores 0.3–0.6). Units that fail either test are withheld whole and listed in `TODO_REPAIR.json` (AV kāṇḍa 7's different sūkta division, Śiva Sūtras 3's extra sūtra, the Bhairava Stava's shifted verses …). Passages are stored one file per book (`corpus/rv/1.jsonl` …); `compile` still shards the Reader's text per spine unit (one sūkta or adhyāya), so a pack's first load is unchanged. |
| Hub anchors | A hub member is anchored at the first of its own cited verses whose text ships, else the first such verse among the edges that cite it (non-review first), else its first cited verse (`bridges._anchor_locus`), so Concept Evolution and the Sūtra Path show Sanskrit and English wherever the pack has them. |
| English overlays | `packs/<slug>/english/<source-key>/<corpus>.jsonl` holds `{locus, en, src}` (+ `span` = `[first, last]` when a translator renders several verses as one sentence), validated by `schemas/english.schema.json`. `load_pack` merges an overlay into a passage only when the passage exists and has no English of its own; between overlays the public-domain translator wins, so a study rendering can never replace one. Each merged passage records `gloss = {src, kind: translation \| study, status, span?}`. |
| Swarupananda's Gītā | `gloss swarupananda` aligns Swami Swarupananda's 1909 translation (public domain) to the `bg:` spine by chapter and verse number; his notes and word-glosses are never imported. 700 of 701 verses align (bg:1.28 is not printed separately and gets a study rendering). Ganguli's Bhīṣmaparvan sections stay beside it as section-aligned English (`get_verse` → `english_section`). |
| Study renderings | CLAUDE.md rule 3 (amended): where no public-domain Indian translation aligns verse by verse, `visvarupa gloss build → claim → complete → promote` has in-agent subagents write English from the committed Sanskrit (`workqueue/GLOSS_SPEC.md`, `workqueue/gloss.schema.json`). `complete` gates exact loci, English only (no Devanāgarī, markup, placeholders or ellipses), ≤ 4 paragraphs, length 0.35×–7× the IAST and a transliteration ratio. `promote` writes `english/visvarupa-study/` and the `src:visvarupa-study-en` source (CC BY 4.0). Every surface labels them “Study rendering · Viśvarūpa”, status `review`. The Vedas get renderings only for the verses in `packs/vedas/english/study-scope.json` (`pipeline/scripts/vedic_study_scope.py`: flagship hymns, bridge and hub anchors, then the most-linked verses); every other Vedic verse shows a one-line Anukramaṇī summary (seer · deity · metre) built from its own links. |
| Reader | Each verse is set in three tiers (Devanāgarī, IAST, English) with a remembered `Devanāgarī · IAST · English` toggle; the attribution sits under the English (`lib/attribution.ts`). A translator's grouped rendering is shown once, under the group's last verse. |

### Phase 7 amendments (as built): completeness and interconnectivity

| Topic | As built |
| --- | --- |
| Ganguli alignment | `stage_ganguli` reads Brodbeck–Black section names as printed: `24orig26` → Ganguli §24, `140b` (a second §140), `34&35` → `34-35`. One gloss record per Ganguli file; a file holding two sections gets a joined ref (`7.37-38`). A `NOPE/` URL whose clean file exists is used. CE chapters with Ganguli English: 1,994 of 1,995; the only remaining rows are two true gaps and Droṇa's `orig24`/`orig25`, which have no Ganguli text. This also recovers the Abhimanyu-vadha and Ghaṭotkaca-vadha upaparvans. |
| Baroda CE Rāmāyaṇa text | `export-passages` writes `packs/ramayana/corpus/vr-ce/*.jsonl` from DCS. The source is CC BY 4.0, stated in `dcs/data/conllu/readme.md` at the fetched commit, so `src:dcs-ram` is `primary-text, redistribute: true`. IAST is DCS's verbatim text; Devanāgarī is derived by transliteration, and the export aborts unless it round-trips exactly. Dutt's vulgate sections carry `aligned: {"vr-ce": [...]}`, from the verse concordance (≥ 20 % and ≥ 3 verses), so the CE reader shows Sanskrit with Dutt's English, and the vulgate reader links to the CE sarga. |
| Rāmāyaṇa episodes | `align ram-episodes` (`itihasa/episodes.py`) locates 53 curated episodes in all 7 kāṇḍas. A spec gives a name, anchor entities and/or IAST cue stems, and story order. The text gives the range: the densest run of sargas whose verses name the anchors. Ranges become vulgate spine sections (`kind: episode`, explicit `slug`); `expand-itihasa` turns them into story nodes. Cast falls back to compound-named persons only when a span has no other cast. |
| Parallels found in the Sanskrit | `find-parallels` reduces bg, up, vr-ce (committed), mbh, vr (local DuckDB) and rv/av/yv (the VedaGraph export, read-only) to `sa_norm` letter streams. It indexes content-sampled 20-letter shingles, drops formulas (df > 12), and keeps pairs whose exact matching blocks cover ≥ 40 letters and ≥ 50 % of the shorter verse. It writes `bridges/textual/parallels.jsonl` with loci, kind, coverage and letters, never text. `build-bridges` adds them as `PARALLEL` links; a pair a curated link already states is recorded on that link as `props.verified`. |
| Hub audit | Curated hub links are `approved`. `HUB_VERIFIED` approves audited cross-text identities, recording the reason on each link. `HUB_SPLIT` drops a same-name member that is a different figure (the Rāmāyaṇa's Kārtavīrya Arjuna; the Vedic Sītā, the Furrow). `HUB_HOMONYMS` puts epic-only homonyms (Sāgara vs Sagara, Guha …) in `review`. New curated hubs: Viṣṇu, Ṛta, and Gaṅgā (river and goddess). The Śvetāśvatara's Rudra joins Śiva. |
| Doctrinal bridges | `DOCTRINAL` links Trika concepts to the Upaniṣad/Gītā verse that states the same teaching (prāṇa-samācāra ↔ BG 5.27, prakāśa ↔ Kaṭha 2.2.15 …), with status `review`. Each entry's quote is only a probe. The shipped quote is cut from the committed passage, and a link whose probe is not in its verse is refused. |
| Cross-text spotlight | `components/CrossText.tsx` shows the same figure/idea in other texts (hub members with verified/review status) and every textual link touching an entity or verse, each with a one-click jump. It appears in the entity and verse drawers, the entity Focus page, and the Reader's cited-verse card. |
| Every book covered | Twelve more targeted batches light every parvan. Each has its signature arc: Kīcaka and the śamī-tree reveal (4), Duryodhana's thigh (9), Paraśurāma's curse on Karṇa (12), Bhīṣma's death (13), Parikṣit's revival (14), the forest fire (15), the falls and the dog (17), and the third test (18). `promote.SLUG_SYNONYM` merges mechanics and events that two batches coined under different slugs (Bhīṣma's celibacy vow, the Paraśurāma duel, the dog, Dharma's tests), so the chains run across books. |
| Open Renaissance studio | Card 3 claims "all books covered" only when the coverage data shows it; each bar is shaded by how much of its book has been read, with exact counts on hover. The contributor studio has two tabs. **Add a new scripture** (the default): clone → pick a text from cards that show the live hubs it would join, or type one; pick the coding agent → copy one tailored `new-text` prompt. **Deepen an epic chapter**: the ledger, with a claim-and-extract prompt per book, using `queue claim --book N`. The clone URL comes from `pyproject.toml [project.urls] Repository`, compiled into `index.json.repo`. |
| `new-text` | `visvarupa new-text <slug> --from-text` scaffolds a pack, parses `॥ 1.2 ॥` / `// 1.2 //` / `.tsv` / `.jsonl` into a spine, records sha256 and licence, commits passages only with `--redistribute`, and tags shared figures/ideas against the hub lexicon (exact inflected forms; forms owned by two hubs are skipped). `skills/add-sacred-text/SKILL.md` is the one-prompt agent workflow. `tests/test_new_text.py` checks that a generated pack validates, bridges and compiles in an isolated root. |

### Phase 6 amendments (as built)

| Topic | As built |
| --- | --- |
| Targeted sprints | `queue claim <epic> --ids a,b,c` atomically claims exactly the named pending batches (one famous episode at a time). Subagents share a slug registry so `promote` merges chapters into one karma chain. `promote.SLUG_SYNONYM` holds curated, human-reviewed merges of one event coined under two slugs; matching is never fuzzy. |
| Iconic chains | 14 Mahābhārata batches covered Bhīṣma's vow, Kindama's curse and Kuntī's boon, the dice game, Ambā and Śikhaṇḍin, Karṇa's curses and Gāndhārī's curse. They added 672 gated claims and took the karma chains from 65 to 117; the first prophecies appeared. |
| `new-pack` | `visvarupa new-pack <slug> --id --title` scaffolds a contract-valid pack: manifest, empty spine, ontology, alias registry, TODO and README checklist. It never writes outside `packs/<slug>/`. |
| 2D layout | Satellites (small components and isolates) fold onto a halo ellipse around the main constellation, as in the 3D galaxy halo. Entities named alone in their verses get layout-only chapter anchors, which are never drawn and never shipped as connections. |
| Web polish | "Open Renaissance" becomes "Renaissance" below 480 px. The atlas side panel appears only from 1360 px, so the 900 px map never overflows. Epic readers get sticky "English chapter text ↑ / Cited verses ↓" pills. |
| Launch | `web/public/images/` (raw art) is git-ignored and only `web/public/assets/` WebP ships. The data licence lives in `DATA_LICENSE.md`. `CONTRIBUTING.md` and `docs/BOUNTY_BOARD.md` (generated from `queue status`) open the contributor flywheel. |

### Phase 5 amendments (as built)

| Topic | As built |
| --- | --- |
| Epic expansion | `visvarupa expand-itihasa` (0 LLM tokens) runs after `promote` and writes only `expanded-*` files. It has four parts:<br>1. Every registry-resolved tagger mention becomes a verse → entity `MENTIONS` edge, quoting the verbatim Sanskrit token. Ambiguous and compound mentions are excluded.<br>2. New persons, places, objects and peoples are admitted only when a name is attested twice over: capitalised mid-sentence in the Ganguli/Dutt section aligned to a chapter, and as an inflected Sanskrit form in that chapter. The spelling skeleton maps Bhīṣma and Bhishma to the same key.<br>3. A curated concept lexicon is matched as exact inflected forms.<br>4. Spine sections (upaparvans) become `story` nodes with `IN_STORY` edges, and discovered entities get `CO_OCCURS_WITH` edges.<br>Two filters keep precision: forms far more widespread than their English name are rejected as ordinary words, and registry epithets (Pārtha …) never become new people. Identity is by name (`props.identity = "by-name"`). |
| Sarasvatī | The tagger reads the invocation context (maṅgala verse 0, or *devīṃ* next to the name) as the goddess **Sarasvatī Devī**, and everything else as the river. |
| Extracted labels | `promote` moves a parenthetical gloss into `props.summary` ("Munisuta (…)" → "Munisuta"), unless the short name would collide with another label or registry alias. |
| Cross-text hubs | `build-bridges` auto-hubs any concept, person or place named in ≥ 2 Sacred Texts, after stripping glosses and *-tattva*. A name with two candidates inside one text is skipped. Concept hubs are `auto`; person/place hubs across texts are `review` (same name, identity not yet verified). Text hubs take members through `AUTHOR_OF`. |
| 3D galaxies | `universe-3d.json` places each Sacred Text as a 3D galaxy. Azimuth comes from its 2D layout, each community gets a latitude band, PageRank pulls entities toward the core, and low-degree entities form an outer halo. Galaxy radius combines entity count and spine verses, so the Mahābhārata is the grandest. `packs[].radius` is included. |
| Shelf and reader data | `books.json` lists every corpus (`av:<n>`, `yv:1`, `vr-ce:<n>`). The compiled manifest carries `sources[]` with the corpora each source serves. `fullgraph` connections carry `n`, the cited edges behind each connection. |
| Navigation | There are four pillars: Viśvarūpa, 3D Cosmos (`#/cosmos`, with `#/observatory` aliased), Sacred Texts and Open Renaissance. Karma Chains is a tab in the epic workspaces; `#/chains` and `#/compare` stay linkable. The UI says "Sacred Text(s)". |

### Phase 4 amendments (as built)

| Topic | As built |
| --- | --- |
| Full-pack graphs | The earlier "15–40 nodes per interactive view" cap is lifted for *entity* graphs, by the maintainer's decision. `compile` writes `fullgraph.json` per pack: every entity with deterministic ForceAtlas2 positions. These are community-seeded and computed on the main component, with principal axis horizontal and p98 outlier clamp; small components and isolates sit in rows just below it. The shard also carries the strongest ≤ 6,000 ties (review flagged; `co-cited` added where direct ties are sparse). 4–48 KB gz. Verses, lemmas and assertions are still never dots. Focus views keep the ≤ 40 ego cap. |
| 3D Observatory | `universe-3d.json` (≈ 125 KB gz for nine texts, lazy) places one constellation per Sacred Text on a ring around the shared hubs (ring order `UNIVERSE_ORDER`: texts that quote or teach one another are neighbours; neighbours never touch, for any number of texts). Each constellation is its pack's own 2D layout on a tilted disc, so 2D and 3D agree. It includes intra-pack edges, hub arcs and per-pair textual-bridge arcs. `three` is only dynamically imported. |
| Labels | Gītā chapter and person labels are derived from GitaGraph's own Devanāgarī: deterministic transliteration, plus the homorganic-nasal spelling before stops (सांख्ययोग → Sāṅkhya Yoga; श्रीकृष्ण → Śrī Kṛṣṇa). The old ASCII labels stay as `source-label` aliases. |
| Signature-attested authorship | A Trika AUTHORED edge is stored only when the work names its author in its own words. A spine verse that names him is cited directly (Spanda Kārikā 4.2 → Vasugupta). An unnumbered closing signature verse (Bhairavastava → Abhinavagupta) cites the work's span plus the verbatim words; no locus is invented. These edges stay `review`. All other lineage claims stay in `TODO_REPAIR.json`. Text hubs get members through the bridge predicate `AUTHOR_OF` (Abhinavagupta → Gītārthasaṅgraha). |
| Verse counts | `metrics.spine_verses` (verses the corpora define) and `cited_verses` (distinct verses an edge stands on) replace the ambiguous `verses_linked`. |
| Layer labels | `manifest.layers {labels, by_predicate}` and index `layers`. Adapter packs' single layer is **Anukramaṇī** (Vedas) or **Doctrinal** (Gītā, Upaniṣads, Trika), never "Causal". |
| Epigraph | `index.json.epigraph` is compiled, never typed. bg:11.13 Devanāgarī and IAST come from the Gītā pack; the English is K. M. Ganguli's own sentence for the verse (CE 6.33, public domain). |
| Artwork | `pipeline/scripts/process_assets.py` turns `web/public/images/*` (source, not shipped: Vite drops `dist/images`) into budgeted WebP under `web/public/assets/`. Icons are un-blended to transparent gold (≤ 15 KB); medallions get a circular alpha (≤ 40 KB); plates ≤ 120 KB; hero, arch and banners ≤ 220 KB plus 800 w variants. It also writes `web/src/lib/assets.gen.ts` (dimensions, so there is no layout shift). |
| Web shell | Hashed bundles go to `/build/` (immutable); art in `/assets/` is cached for a week with revalidation. Wide layout tokens: `--maxw: 1720px`, `--gutter: clamp(1.25rem, 3vw, 3.5rem)`, full-bleed `.studio`. Motion uses `lib/motion.ts` and is GPU-composited only. |

### Phase 3 amendments (as built)

| Topic | As built |
| --- | --- |
| Ontology | Added `prophecy` kind and `MANIFESTS_AS`, `VIBHUTI_OF`, `LEGAL_FATHER_OF` (inverse-functional), `FOUNDS`, `BESTOWS_RULE`, `PROPHESIED_BY`, `PROPHECY_ABOUT`. |
| Tagger | `STOPWORDS` blocklist (pronouns, verb forms of *bhū*/*kṛ*, *yamau*, *aṅga*, *śukram* …) is skipped before alias matching. Frame listeners address their narrator (`FRAME_ASKER`), and a post-pass fills empty addressees from the adjacent turn. |
| Co-occurrence provenance | A `CO_OCCURS_WITH` prov entry cites the **span** from the earlier partner's first mention to the later one's within the adhyāya/sarga (`locus` … `to`). It never cites a verse where only one of the pair appears. |
| "First cited" | An entity's first locus is its own grounded node prov (first mention + verbatim quote); the earliest edge locus is used only for nodes without prov (adapter packs). |
| Communities | Louvain is randomised, so `topology()` runs 11 fixed seeds and reports **medians with ranges** (`communities`, `communities_ge5`, `modularity` + `*_range`). The displayed partition is a median run. Thesis copy uses `communities_ge5` (communities of ≥ 5 members). |
| Comparator scope | Persons-only, unless the persons graph has no edges (Upaniṣads), in which case all entities are used. |
| Bridges | Cross-kind hub membership is allowed only where curated (`CROSS_KIND_PACKS`: Śiva ↔ Trika's *śiva-tattva*, Puruṣa ↔ the Vedic concept). The "hubs spanning ≥ 2 packs" count is member-based everywhere; text hubs join packs through textual links instead. |
| Web | `web/` uses Vite 6, React 19 and TypeScript, with no graph library and a hash router (static hosting, no rewrites). Every view is lazy-loaded. Shards are fetched on demand and keyed by CRC32 (matches Python `zlib.crc32`). The site is static: `vercel.json` / `web/scripts/build.sh` for Vercel or Cloudflare Pages. |

## 0. Design principles

1. **A pack is a folder of plain text files.** Packs are JSONL/TSV/JSON that you can review in git. There is no database to run and no server to call. Contributors need only `uv`.
2. **Source ≠ compiled.** PRs contain *source* (human- and agent-authored). `visvarupa build` deterministically compiles the *web artefacts*: shards, layouts, indexes and metrics. Compiled output is never hand-edited and never committed by contributors.
3. **Provenance or it didn't happen.** Every stored semantic edge carries at least one verse locus (`corpus:book.chapter.verse`). Structural edges are derived from the corpus spine, never stored.
4. **Deterministic first, LLM last.** Structure, speaker tags, alias mentions and co-occurrence come from code. The LLM is used only for typed relations and causal mechanics, through a checkpointed queue whose output must pass quote-grounding gates.
5. **No hairballs, by construction.** The UI never draws more than a fixed budget of nodes. Verses, lemmas and assertions are never drawn as dots. Layouts are precomputed. Packs and bridges load lazily. Budgets are enforced in CI, because VedaGraph's lag came from un-re-measured growth.
6. **Federated, not merged.** Packs stay independent and are joined only through `bridges/`. A pack can be added, removed or rebuilt without touching another pack.

---

## 1. Monorepo layout

```text
visvarupa/
├─ CLAUDE.md                  # master guide for humans and AI agents
├─ README.md
├─ pyproject.toml             # uv project; console script `visvarupa`
├─ uv.lock
├─ pipeline/
│  └─ visvarupa/              # the Python package
│     ├─ cli.py               # Typer entrypoint
│     ├─ contract/            # pydantic models → generated JSON Schemas
│     ├─ ids.py               # ID and locus grammar, NFC, IAST/Devanāgarī/ASCII folding
│     ├─ aliases.py           # alias registry and resolver
│     ├─ gates/               # validation gates G0–G10 (see §6)
│     ├─ stage/               # raw → DuckDB/Parquet, one parser per source
│     ├─ tag/                 # deterministic passes: speakers, frames, alias mentions
│     ├─ extract/             # checkpointed LLM queue (api mode and agent mode)
│     ├─ compile/             # pack source → web artefacts (shards, layout, metrics, search)
│     └─ adapters/            # gitagraph, upasarathi, vedagraph, trikakosh (read-only importers)
├─ packs/
│  ├─ mbh/                    # Mahābhārata (BORI CE spine)
│  ├─ ram/                    # Vālmīki Rāmāyaṇa
│  ├─ gita/                   # Bhagavad Gītā (adapter: GitaGraph)
│  ├─ upan/                   # 13 principal Upaniṣads (adapter: Upasarathi)
│  ├─ veda/                   # Saṃhitās (adapter: VedaGraph)
│  └─ trika/                  # Kashmir Śaivism (adapter: Trikakosh)
├─ bridges/                   # cross-corpus layer (§5)
├─ schemas/                   # generated *.schema.json, for non-Python tooling (do not hand-edit)
├─ templates/pack/            # `visvarupa new-pack` scaffold
├─ skills/
│  └─ tradition-pack/SKILL.md # agent skill: build and validate a pack (≤ 6 KB, size-tested)
├─ web/                       # Next.js static-export frontend (§7)
│  └─ public/packs/           # ← compiled output (gitignored; built in CI)
├─ data/                      # gitignored working area
│  ├─ raw/<source_id>/        # fetched sources + fetch manifest (sha256, url, date)
│  ├─ staged/itihasa.duckdb   # staging DB for both epics
│  └─ work/                   # extraction queue, results, ledgers
├─ tests/
└─ docs/
```

**Who needs what.**
- A pack contributor needs `uv` and Python 3.12 only.
- A web contributor additionally needs Node ≥ 22 and pnpm.
- Nothing requires Neo4j, Docker or a paid service.

---

## 2. Identity and locus grammar (shared by every pack)

| Thing | Grammar | Examples |
| --- | --- | --- |
| Pack id | `[a-z][a-z0-9]{1,7}` | `mbh`, `ram`, `gita`, `upan`, `veda`, `trika` |
| Corpus id (globally unique, declared in a manifest) | `[a-z][a-z0-9-]{1,15}` | `mbh` (BORI CE), `mbh-kmg` (Ganguli sections), `vr` (Vālmīki, RSVP vulgate), `vr-ce` (Baroda CE), `bg`, `rv`, `katha`, `ss` |
| **Locus** (verse address) | `<corpus>:<n>(.<n>){0,3}[a-f]?` | `mbh:6.24.47`, `vr:2.64.53`, `bg:2.47`, `rv:1.164.20`, `katha:1.2.19`, `ss:1.1` |
| Locus range | two loci in `prov.locus` / `prov.to`, same corpus | `mbh:3.257.1` → `mbh:3.276.17` |
| Entity id | `<pack>:<kind>/<slug>` | `mbh:person/bhishma`, `ram:place/lanka`, `mbh:concept/dharma`, `mbh:curse/kindama-pandu` |
| Bridge hub id | `canon:<kind>/<slug>` | `canon:concept/dharma`, `canon:person/hanuman` |

**Locus rules**
- Path levels are named per corpus in `structure.json`. For Itihāsa the path is exactly **`book.chapter.verse`**:
  - Mahābhārata: parvan.adhyāya.śloka
  - Rāmāyaṇa: kāṇḍa.sarga.śloka
- Loci are stored **unpadded**. Sorting uses the integer tuple.
- An optional pāda suffix (`a`–`f`) is allowed for half-verse precision.
- A locus is valid only if it exists in the corpus spine (`structure.json` verse counts). The validator checks this offline.
- **Different numbering systems are different corpora.** K.M. Ganguli follows the vulgate. If it is ever cited by its own section numbers, it is corpus `mbh-kmg`, never `mbh`. Mapping between the two is an alignment table in `bridges/align/`, never an implicit renumbering.

**Entity id rules**
- The id carries the *kind*, because `mbh:person/dharma` (the deity, father of Yudhiṣṭhira) and `mbh:concept/dharma` must never collide.
- The fine-grained class (deva/ṛṣi/rākṣasa…) is a property, so reclassifying an entity never changes its id.
- Slugs are ASCII-folded IAST, lowercase and hyphenated, and stable forever. Renames go through an alias, never an id change.
- Entities are **named as the text names them.** Later-tradition names are aliases tagged `tradition: later`. For example, the ascetic boy Daśaratha kills is unnamed in Vālmīki; "Śravaṇa" is an alias with `later`.

---

## 3. The universal Tradition Pack contract (`visvarupa.pack/1`)

> **Note on examples:** the verse loci and quotes in this document's JSON examples are *illustrative placeholders* that show the shape of the data. They are not citations. Real loci come only from staged text (Phase 1) and must pass gates G5 and G6.

### 3.1 Source files (what a PR contains)

```text
packs/<pack>/
├─ manifest.json              # REQUIRED: identity, corpora, sources, licences, UI hints
├─ README.md                  # REQUIRED: thesis, scope, sources, known gaps (human)
├─ ontology.yaml              # REQUIRED: pack's node kinds and predicates (extends core)
├─ corpus/
│  ├─ <corpus>.structure.json # REQUIRED: the spine (books → chapters → verse counts, named sections)
│  └─ <corpus>/<book>.jsonl   # passages; one verse per line (only if the licence allows; else omit)
├─ nodes/*.jsonl              # REQUIRED: entities (≥ 1 file; shard by book for big packs)
├─ edges/*.jsonl              # REQUIRED: semantic assertions with provenance
├─ aliases.tsv                # REQUIRED: alias registry (may be empty for tiny packs)
├─ segments.jsonl             # optional: Layer-1 speaker/frame segments (generated by `tag`)
├─ paths.json                 # optional: guided editorial paths (Upasarathi pattern)
├─ calibration.jsonl          # optional: reviewer rejections → negative examples for extraction
└─ proposals.jsonl            # optional: out-of-ontology claims awaiting schema review (never compiled)
```

All text files must be:
- UTF-8, NFC-normalised, LF line endings
- **one record per line, sorted by id, with sorted keys**, so diffs are minimal and rebuilds are byte-identical

### 3.2 `manifest.json`

```json
{
  "contract": "visvarupa.pack/1",
  "id": "mbh",
  "version": "0.1.0",
  "title": { "en": "Mahābhārata", "iast": "mahābhārata", "sa": "महाभारतम्" },
  "tradition": "itihasa",
  "thesis": "One sentence the UI uses as the pack's framing line.",
  "corpora": [
    {
      "id": "mbh",
      "edition": "BORI Critical Edition (Poona, 1933–1966)",
      "levels": ["parvan", "adhyaya", "shloka"],
      "structure": "corpus/mbh.structure.json",
      "passages": "corpus/mbh/",
      "sources": ["src:bori-ce-sa", "src:kmg-en"]
    }
  ],
  "sources": [
    {
      "id": "src:bori-ce-sa",
      "role": "primary-text",
      "lang": "sa",
      "title": "…",
      "url": "…",
      "licence": "…",
      "sha256": "…",
      "retrieved": "2026-12-01",
      "redistribute": false
    }
  ],
  "ontology": { "core": "itihasa/1", "file": "ontology.yaml" },
  "licence": { "graph": "CC-BY-4.0", "text": "see sources[]" },
  "coverage": { "books": "1-18", "layers": ["L1", "L2", "L3"], "notes": "Star passages and appendices excluded." },
  "ui": { "accent": "#9a5a0c", "default_view": "overview", "featured": ["mbh:person/bhishma"] },
  "maintainers": ["<github-handle>"]
}
```

- `role` ∈ `primary-text | gloss | lexical | reference`.
- **A source with `lang: en` whose translator is not an Indian scholar, or is not public domain, can never be `primary-text` or `gloss` in an Itihāsa pack** (gate G10).

### 3.3 Corpus spine (`<corpus>.structure.json`)

```json
{
  "corpus": "mbh",
  "levels": ["parvan", "adhyaya", "shloka"],
  "books": [
    {
      "n": 1,
      "name": "Ādiparvan",
      "chapters": [
        { "n": 1, "verses": 210 },
        { "n": 2, "verses": 243 }
      ],
      "sections": [
        { "name": "Anukramaṇikā", "from": "mbh:1.1.1", "to": "mbh:1.1.210" }
      ]
    }
  ]
}
```

The spine is generated by `stage` from the primary text. It is the ground truth for gate G5 and for the UI's book/chapter navigation. Every pack's spine also defines the verse nodes: **verse nodes are implicit, never written to `nodes/`.**

### 3.4 Passages (`corpus/<corpus>/<book>.jsonl`)

```json
{"locus":"mbh:6.24.47","sa":"karmaṇy evādhikāras te …","dev":"कर्मण्येवाधिकारस्ते …","speaker":"mbh:person/krishna","gloss":{"src":"src:kmg-en","ref":"mbh-kmg:6.26.47","text":"…"},"meter":"anustubh"}
```

- `sa` holds the canonical text in IAST; `dev` holds the Devanāgarī rendering.
- Both are generated deterministically from the source transliteration, and **the source script is never retyped by an LLM**.
- `gloss` is optional. It is attached only where an alignment exists.

**Licence-restricted text** (`redistribute:false`, e.g. the BORI CE electronic text, which is © BORI with no redistribution grant):
- The Sanskrit is staged **locally** for extraction and grounding.
- The pack commits only the spine, loci, short provenance quotes (≤ one verse) and the public-domain gloss (Ganguli).
- The reader shows the gloss plus quoted verses, and links to the source site for the full Sanskrit, until permission is obtained (D8).

### 3.5 Nodes (`nodes/*.jsonl`)

```json
{"id":"mbh:person/bhishma","kind":"person","label":"Bhīṣma","sa":"भीष्म","en":"Bhishma","class":"human","props":{"gender":"m","born_as":"devavrata"},"basis":"text","prov":[{"locus":"mbh:1.94.35","quote":"…"}],"quality":{}}
```

| Field | Req. | Notes |
| --- | --- | --- |
| `id`, `kind`, `label` | ✔ | `label` is IAST display form |
| `sa`, `en` | – | Devanāgarī and plain-English forms (search uses all three) |
| `class` | – | sub-kind from `ontology.yaml` (`deva`, `rakshasa`, `river`…) |
| `props` | – | validated against the kind's property schema in `ontology.yaml` |
| `basis` | ✔ | `text` \| `commentary` \| `editorial` \| `adapter` |
| `prov` | ✔ | ≥ 1 locus where the entity is introduced or defined (concept nodes may cite their teaching verses) |
| `quality` | – | per-field flags, e.g. `{"iast":"placeholder"}`. The UI shows these honestly (this is the Trikakosh lesson). |

### 3.6 Edges (`edges/*.jsonl`): one record per `(s, p, t)`, all supporting loci merged

```json
{"s":"mbh:person/amba","p":"VOW_TAKEN","t":"mbh:vow/amba-destroy-bhishma","basis":"text","why":"Ambā vows to bring about Bhīṣma's death.","conf":0.92,"status":"auto","prov":[{"locus":"mbh:5.187.15","quote":"…","by":"llm:claude-opus-5-5/l3-v1","run":"r2026-12-04a"}]}
```

| Field | Req. | Notes |
| --- | --- | --- |
| `s`, `p`, `t` | ✔ | `p` is UPPER_SNAKE and must exist in the ontology, with valid domain and range |
| `basis` | ✔ | `text` (the verse states it) \| `commentary` \| `editorial` (curated scholarly link) \| `derived` (computed, e.g. co-occurrence) |
| `prov[]` | ✔ | ≥ 1. Each item has a `locus`, optional `to` (range end) and `quote`, plus `by` (extractor/model/prompt version) and `run` |
| `why` | ✔ unless `derived` | ≤ 240 chars, in plain English |
| `conf` | – | 0–1. Below 0.75 the edge is forced into `status: review` |
| `status` | ✔ | `auto` \| `review` \| `approved` (human-reviewed). Only `auto`/`approved` compile by default. |
| `props` | – | e.g. `{"causal":"explicit"}`, `{"role":"charioteer"}` |

**Hard rule (G5).** Every stored edge has at least one `prov.locus` that parses, exists in the spine and lies in the pack's own corpora. The only exception is `basis: editorial` edges whose predicate is flagged `allow_secondary: true` in the ontology (e.g. lineage of commentators). These must instead carry `prov[].cite`, a bibliographic citation.

### 3.7 Alias registry (`aliases.tsv`)

```text
alias	entity	kind	lang	scope	weight	tradition	note
Gāṅgeya	mbh:person/bhishma	matronymic	sa	*	1.0	text
Devavrata	mbh:person/bhishma	birth-name	sa	*	1.0	text
Pārtha	mbh:person/arjuna	patronymic	sa	mbh:5-11	0.85	text	ambiguous: yudhishthira, bhima
Pārtha	mbh:person/yudhishthira	patronymic	sa	*	0.10	text
Pārtha	mbh:person/bhima	patronymic	sa	*	0.05	text
Kṛṣṇā	mbh:person/draupadi	epithet	sa	*	0.9	text	feminine; ≠ Kṛṣṇa
Raghava	ram:person/rama	patronymic	sa	*	0.80	text	ambiguous: lakshmana, bharata
Śravaṇa	ram:person/ascetic-boy	name	sa	*	1.0	later	unnamed in Vālmīki
```

- **One alias may map to several entities.** The `weight` values are *priors* and `scope` narrows them (a book or chapter range).
- The resolver (§4.2) combines priors with context. It never silently merges an ambiguous alias; ambiguity goes to `review`.
- Matching is on **normalised keys**: NFC → IAST → ASCII fold, plus Devanāgarī and Harvard-Kyoto forms generated automatically. Contributors write one form; the build expands the rest.

### 3.8 Compiled artefacts (`visvarupa build` → `web/public/packs/<pack>/<contenthash>/`)

| File | Loaded when | Budget (gzip) | Content |
| --- | --- | --- | --- |
| `../index.json` (shared) | app boot | ≤ 20 KB | all packs: id, title, thesis, counts, accent, latest hash |
| `manifest.json` | pack opened | ≤ 8 KB | counts, books, kinds, file table with sha256 and bytes |
| `overview.json` | pack opened | ≤ 120 KB | top-K entities (K=150) by PageRank: id, label, kind, community, x, y; aggregated edges among them |
| `entities.json` | first search / focus | ≤ 300 KB | **columnar** arrays for *all* entities: id, label, kind, rank, degree, community, first locus, per-book presence vector |
| `search.json` | first keystroke | ≤ 250 KB | normalised alias key → entity ids (IAST/ASCII/Devanāgarī/English), prefix-sorted |
| `ego/<bucket>.json` | entity focused | ≤ 60 KB each | precomputed **top-40 neighbours per entity** (ranked, grouped by predicate), with first locus. Bucketed by id hash (~64 files). |
| `book/<n>.json` | book view | ≤ 150 KB | entities active in book n, in-book layout, event spine in narrative order |
| `text/<corpus>/<book>/<chapter>.json` | reader opened | ≤ 60 KB | passages with entity spans and speaker lane |
| `prov/<bucket>.json` | provenance drawer | ≤ 80 KB | full prov records for edges (quotes are kept out of the hot path) |
| `chains.json` | karma-chain view | ≤ 100 KB | precomputed top causal chains (§4.3) |
| `metrics.json` | stats / about | ≤ 20 KB | the `precomputed_metrics` block (§3.9) |

The build **fails** if any budget is exceeded (gate G9). Hashed directories make CDN caching immutable. Only `index.json` is revalidated: this is VedaGraph's hash-pinning lesson, kept.

### 3.9 `precomputed_metrics` (computed in `build`, never authored)

| Metric | Computation |
| --- | --- |
| degree | Per entity: degree, weighted degree, and degree per predicate group. |
| PageRank | PageRank on the semantic graph, with structural and derived edges excluded. |
| Louvain community | Fixed seed. Colours both the overview and the book views. |
| Presence | Per-book presence vector (mention counts), first and last locus, and speaking volume (verses spoken, from `segments`). |
| Layout | Coordinates for `overview` and for each `book/n`. ForceAtlas2 with a fixed seed, run in Python. Hubs are pinned in rings, communities laid out first (VedaGraph's "constellations" fix). |
| Hub-penalised path weights | For the "Sutra path" finder. |
| Karma chains | Top-N causal chains, with length, explicitness ratio and loci. |
| Coverage | Per book: chapters with Layer 2/3 extraction done, grounding %, review backlog. Shown in the UI as coverage, not hidden. |

---

## 4. The four-layer Itihāsa ontology (`core: itihasa/1`)

### Layer 1: Provenance backbone (deterministic, no LLM)

- **Spine:** `Corpus → Book → Chapter → Verse` is implicit from `structure.json`. Named `sections` (MBh *upaparvan*s) are ranges on the spine.
- **Discourse segments** (`segments.jsonl`) are generated by `visvarupa tag`. Each segment is `{speaker, addressee?, from, to, depth, parent?}`.
  - **Speaker tags:** `<name> uvāca` / `<name> uvāc` lines in the Sanskrit, cross-checked against "X said:" in the gloss.
  - **Frame stack:** a small curated `frames.yaml` declares the known narrations, and the tagger nests every turn inside the correct frame:
    - Ugraśravas → Śaunaka (Naimiṣa)
    - Vaiśampāyana → Janamejaya (sarpasatra)
    - Sañjaya → Dhṛtarāṣṭra (war books)
    - Bhīṣma → Yudhiṣṭhira (Śānti/Anuśāsana)
    - Mārkaṇḍeya → Yudhiṣṭhira (Āraṇyaka tales)
    - Rāmāyaṇa: Nārada → Vālmīki, and Lava–Kuśa's recitation
  - Segments are **not graph nodes in the UI** (that avoids VedaGraph's reified-node explosion). They feed:
    - the reader's speaker lane
    - each verse's `speaker`
    - aggregated `ADDRESSES` edges (Person → Person, with turn counts)
    - addressee context for alias resolution

### Layer 2: Canonical entities and the pre-seeded alias registry

**Node kinds and classes**

| Kind | Classes / key props |
| --- | --- |
| `person` | class: human, deva, asura, dānava, rākṣasa, vānara, ṛkṣa, nāga, ṛṣi, apsaras, gandharva, yakṣa, animal; gender; titles |
| `group` | family, army (akṣauhiṇī), clan, assembly |
| `lineage` | vaṃśa / gotra: Kuru, Bharata, Yadu–Vṛṣṇi, Pāñcāla, Ikṣvāku/Raghu, Pulastya |
| `place` | city, kingdom, region, river, mountain, forest, āśrama, tīrtha, battlefield, island, ocean, loka. Optional `geo` only with a source and `precision: exact\|approx\|traditional` |
| `object` | astra, bow, conch, chariot, jewel. E.g. Gāṇḍīva, Pāñcajanya, Brahmaśiras, Śiva's bow at Mithilā, Sītā's cūḍāmaṇi |
| `concept` | domain: dharma, ethics, polity, metaphysics, ritual, yoga, cosmology |
| `event` | birth, death, marriage, svayaṃvara, battle, duel, abduction, exile, coronation, sacrifice, dice game, journey, teaching. Props: `narr` (first locus = narrative order) and `chrono` (story-time order index, which differs because the MBh narrates non-linearly) |
| `text` | embedded texts: Bhagavad Gītā, Anugītā, Viduranīti, Sanatsujātīya, Nalopākhyāna, Rāmopākhyāna, Viṣṇusahasranāma… |

**Core predicates (Layer 2)**
- **Kinship:** FATHER_OF, MOTHER_OF, DIVINE_FATHER_OF, FOSTER_PARENT_OF, SPOUSE_OF (symmetric), SIBLING_OF (symmetric; `props.half`)
- **Lineage and affiliation:** OF_LINEAGE, MEMBER_OF
- **Roles:** TEACHER_OF, CHARIOTEER_OF, MINISTER_OF, RULES
- **Alliances:** ALLY_OF, ENEMY_OF
- **Combat:** KILLS, DEFEATS, WIELDS
- **Events and places:** PARTICIPATES_IN (`props.role`), OCCURS_AT, LOCATED_IN, PRECEDES
- **Other:** INCARNATION_OF, ADDRESSES (Layer-1 derived), MENTIONS (`derived`, co-occurrence)

**Solving the epithet explosion.** Resolution runs in this order and stops at the first decisive step:
1. **Exact unambiguous alias** (weight 1.0 in scope) → resolved.
2. **Morphology.** Sanskrit inflections are reduced to stems before lookup (*arjunaḥ / arjunam / arjunena → arjuna*). This uses a deterministic stemmer plus, where licensed, lemma annotations. Vocatives are flagged.
3. **Discourse context from Layer 1:**
   - A vocative *Pārtha* inside a segment whose addressee is Arjuna resolves to Arjuna.
   - *Bhārata* spoken by Sañjaya resolves to Dhṛtarāṣṭra.
   - *Kṛṣṇā* (feminine) resolves to Draupadī.
4. **Scope priors.** Per-book weights from `aliases.tsv`, e.g. *Kaunteya* in Bhīṣmaparvan resolves to Arjuna.
5. **LLM adjudication** for the remainder only. The model receives the verse plus one verse either side and a **closed candidate list**, and returns one candidate or `unknown`. Answers are cached by `(locus, alias)`.
6. **Unresolved** mentions go to `data/work/unresolved.parquet`. These feed the new-entity review, and are **never auto-created**.

**Seeding.** About 400 MBh and 200 Rāmāyaṇa aliases are hand-seeded in Phase 1, before any extraction. Examples:
- Arjuna: Dhanañjaya, Phalguna, Savyasācin, Kirīṭin, Guḍākeśa, Bībhatsu, Jiṣṇu, Vijaya, Śvetavāhana, Pārtha*, Kaunteya*, Bhārata*
- Kṛṣṇa: Keśava, Vāsudeva, Janārdana, Mādhava, Hṛṣīkeśa, Govinda, Acyuta
- Rāma: Rāghava*, Dāśarathi, Kākutstha*, Raghunandana
- Sītā: Vaidehī, Jānakī, Maithilī
- Rāvaṇa: Daśagrīva, Daśānana, Laṅkeśvara, Paulastya*
- Hanumān: Māruti, Āñjaneya, Vāyuputra, Pavanasuta

(\* marks an ambiguous alias.) The 82 RamayanaGraph V1 aliases are reviewed and absorbed.

### Layer 3: Causal and moral mechanics (the "Karma chain" layer)

N-ary mechanics are **reified as nodes**. There are only hundreds per epic, so this is safe, unlike VedaGraph's 35k assertion nodes. Each also emits a binary **shortcut edge**, so simple queries and the UI stay cheap.

| Mechanic node | Reified edges | Shortcut edge (the requested names) |
| --- | --- | --- |
| `curse` {content, condition, release} | UTTERED_BY → person · CURSE_ON → person · TRIGGERED_BY → event · FULFILLED_IN → event · RELEASED_BY → event | **`CURSED_BY`** (target → curser) |
| `boon` {content, limits} | GRANTED_BY → person · GRANTED_TO → person · EARNED_BY → event (tapas/service) · INVOKED_IN → event · FULFILLED_IN → event | **`BOON_GRANTED`** (giver → recipient) |
| `vow` {content, kind: celibacy, revenge, truth, protection, abstention} | VOW_OF → person · CONSTRAINS → person/event · KEPT_IN / BROKEN_IN → event | **`VOW_TAKEN`** (person → vow) |
| `conflict` {question, sides} | FACES ← person · BETWEEN → concept (×2, `props.side`) · RESOLVED_BY → event · ADJUDICATED_BY → person | **`DHARMA_CONFLICT`** (person → conflict) |

**Generic causal edges** (between events and mechanics): `CAUSES`, `ENABLES`, `PREVENTS`, `MOTIVATES`.
- Each carries `props.causal`: `explicit` when the text itself states the causation, or `implied` when it rests on narrative sequence or editorial judgement.
- **Only `explicit` edges may be `auto`;** `implied` edges always go to `review`.
- Gate G8 rejects causal cycles in story-time (`chrono`).

**Karma-chain tracing.**
- **Precompute (`build`):** enumerate maximal paths over {TRIGGERED_BY⁻¹, CAUSES, ENABLES, MOTIVATES, INVOKED_IN, FULFILLED_IN} up to depth 12. Rank them by length × explicitness, and keep the top 200 per pack in `chains.json`.
- **On demand:** "Why did X happen?" is a reverse BFS of depth ≤ 8, preferring explicit edges, run over the ego shards.
- **Rendering:** the UI draws a chain as a **vertical timeline** (dagre/columns, ≤ 25 steps), never as a force graph. Every step shows its verse chip.

**Golden chains.** These are the acceptance fixtures for Phase 2. Loci will be assigned from the staged text and are not typed here.
1. Ambā's abduction → Ambā's vow → Śiva's boon → rebirth as Śikhaṇḍin → Bhīṣma's vow not to fight Śikhaṇḍin → Bhīṣma's fall. *(Ādi/Udyoga/Bhīṣma)*
2. Kindama's curse on Pāṇḍu → Kuntī's mantra (Durvāsas' boon) → the divine births of the Pāṇḍavas, and earlier Karṇa. *(Ādi)*
3. Paraśurāma's curse on Karṇa → Karṇa forgets the astra at the decisive moment → Karṇa's death. *(Śānti narration, Karṇa)*
4. Gāndhārī's curse on Kṛṣṇa → the destruction of the Yādavas. *(Strī → Mausala)*
5. Daśaratha kills the ascetic's son → the father's curse → Kaikeyī invokes her two boons → Rāma's exile → Daśaratha's death. *(Ayodhyā)*
6. Brahmā's boon to Rāvaṇa (not humans) → Viṣṇu's human incarnation → Rāvaṇa's death. *(Bāla, Yuddha, Uttara)*
7. Gautama's curse on Ahalyā → her release by Rāma. *(Bāla)*

**Dharma-conflict seeds:**
- Arjuna at Kurukṣetra (Gītā 1–2)
- Draupadī's question in the sabhā
- Yudhiṣṭhira's "Aśvatthāman is dead"
- Karṇa's loyalty after the revelation of his birth
- Rāma's killing of Vālin and Vālin's indictment of it
- Rāma's renunciation of Sītā (Uttara)

**Recension rule.** Episodes absent from the base recension are not in the graph unless tagged `tradition: later` on a separate overlay. Examples: the "Lakṣmaṇa-rekhā" (absent from Vālmīki), and star passages excluded from the BORI CE.

### Layer 4: Cross-corpus bridges: see §5.

---

## 5. Bridge layer (`bridges/`)

```text
bridges/
├─ ontology.yaml              # bridge predicates
├─ hubs.jsonl                 # canon:* hub nodes (shared concepts, persons, places)
├─ identity/*.jsonl           # SAME_AS (pack entity ↔ pack entity, or entity → hub)
├─ textual/*.jsonl            # CONTAINS_TEXT, RETELLS, PARALLEL, QUOTES, COMMENTS_ON, DERIVED_FROM
├─ concepts/*.jsonl           # INSTANCE_OF (pack concept → hub), EVOLVES_INTO, CONTRASTS_WITH
└─ align/*.tsv                # verse-level alignment tables (deterministic, generated)
```

**Bridge record:** the same shape as a pack edge, but `s` and `t` live in different packs, and **`prov` must cite loci on both sides** where a text exists.

```json
{"s":"mbh:person/hanuman","p":"SAME_AS","t":"ram:person/hanuman","basis":"text","why":"Bhīma meets Hanumān, who recounts his service to Rāma.","prov":[{"locus":"mbh:3.147.1","to":"mbh:3.150.15"},{"locus":"vr:5.1.1"}]}
```

**Hubs, not cliques.** A shared concept such as *dharma* appears in every pack. Each pack concept points `INSTANCE_OF → canon:concept/dharma`. That gives *n* edges rather than *n²* SAME_AS links, and the Canon view draws only the hubs.

**Initial bridge sets.** All loci are verified at staging, and none are hand-typed.

| Set | Kind | Notes |
| --- | --- | --- |
| Gītā ⊂ Bhīṣmaparvan | `CONTAINS_TEXT` + `align/gita-bhishma.tsv` | BORI CE places the Gītā in Bhīṣmaparvan adhyāyas 23–40 (vulgate 25–42). Alignment is generated by exact text matching between `bg` and `mbh`. |
| Rāmopākhyāna | `RETELLS` episode→episode | Mārkaṇḍeya's Rāma story in the Āraṇyakaparvan (CE approx. 3.257–3.276, to be confirmed at staging). Mapped episode-by-episode to `vr` sargas, with differences flagged. |
| Shared persons | `SAME_AS` | Hanumān (Bhīma's meeting, Āraṇyaka), Paraśurāma, Agastya, Vasiṣṭha, Viśvāmitra, Nārada, Mārkaṇḍeya, Vibhīṣaṇa, Jāmbavān (if attested in CE), plus deities (Indra, Brahmā, Śiva, Viṣṇu) |
| Cirañjīvins | hub `canon:group/chiranjivins` | Aśvatthāman, Bali, Vyāsa, Hanumān, Vibhīṣaṇa, Kṛpa, Paraśurāma (+ Mārkaṇḍeya). Membership edges must each cite the text. |
| Shared geography | `SAME_AS` to `canon:place/*` | Ayodhyā, Mithilā, Gaṅgā, Yamunā, Sarasvatī, Prayāga, Citrakūṭa, Daṇḍaka, Kurukṣetra, Hastināpura, Indraprastha, Dvārakā, Gokarṇa, Laṅkā, Kiṣkindhā |
| Upaniṣad ↔ Gītā ↔ Veda | `PARALLEL` (identical / parallel / echo) | **Seeded from Upasarathi's existing External nodes.** These include `BG_2.20`, `RV_1.164.20` and `YV_31.18`, e.g. the *dvā suparṇā* verse (RV 1.164.20 ≈ Muṇḍaka 3.1.1 ≈ Śvetāśvatara 4.6) and Kaṭha 1.2.18–19 ≈ Gītā 2.19–20. |
| Veda → Upaniṣad | `DERIVED_FROM` | Īśa = Vājasaneyi Saṃhitā 40, plus the Brāhmaṇa/Āraṇyaka embedding of the major Upaniṣads |
| Trika ↔ Gītā / Upaniṣad | `COMMENTS_ON`, `INSTANCE_OF` | Abhinavagupta's *Gītārthasaṅgraha* comments on the Gītā (Kashmir recension, so verse alignment is flagged). Spanda/Prakāśa/Ātman concept hubs. |
| Dharma lineage | `EVOLVES_INTO` (editorial) | ṛta (Veda) → dharma (Itihāsa/Gītā). `basis: editorial` with a scholarly `cite`, drawn dashed. |

**Loading.**
- Bridges compile into `bridges/<packA>~<packB>.json` shards plus a `bridges/summary.json` of counts per pack pair and kind.
- A shard loads only when its pack pair is visible, or when the bridge lens on an entity is opened.
- An entity's "Also appears in…" chips fetch only the **target entity's ego bucket**, never the other pack's overview.

---

## 6. Validation: `uv run visvarupa validate packs/<pack>`

Gates are re-implemented in clean-room form from the ideas in GitaGraph, Upasarathi and KumoKG (§6 of the audit; KumoKG's code is PolyForm-NC and is not copied).

| Gate | Checks | Severity |
| --- | --- | --- |
| G0 Contract | Manifest parses (pydantic); contract version supported; required files present | error |
| G1 Schema | Every node, edge, alias, segment and passage row validates; no unknown keys | error |
| G2 Identity | ID and locus grammar; uniqueness; namespace = pack id; corpus ids globally unique across `packs/*` | error |
| G3 Integrity | No dangling edge endpoints; no orphan entities (configurable per kind); no self-loops; no duplicate `(s,p,t)` | error |
| G4 Ontology | Kind and class known; `(kind(s), p, kind(t))` is allowed. Out-of-ontology claims belong in `proposals.jsonl`. | error |
| G5 Provenance | Every edge and node has a valid `prov`; each locus exists in the spine; ranges are well-formed; `allow_secondary` is respected | error |
| G6 Grounding | When there is a `quote` and passages are present: exact → normalised (sandhi-space, danda, diacritic-insensitive) → fuzzy ≥ 0.92 (= soft → `review`) → otherwise **reject** | error / review |
| G7 Aliases | Every alias points to an existing entity; each ambiguous alias has a `note`; normalised-key collisions across kinds are reported; no alias equals another entity's id slug | error / warn |
| G8 Logic | Functional predicates (one FATHER_OF per child, one DIVINE_FATHER_OF…); symmetric pairs; no causal cycles in `chrono`; `implied` causal edges are not `auto` | error / review |
| G9 Budgets | Dry-run compile: every file within its §3.8 budget; overview ≤ 150 nodes; ego ≤ 40 | error |
| G10 Sources | Every source has a licence and sha256. `redistribute:false` means no passages committed. Itihāsa primary/gloss sources are Indian-authored or Sanskrit (the authenticity rule). Placeholder-text patterns are rejected. | error |

- **Output:** a compact JSON summary on stdout, used by agents and CI, plus `--human` for a table.
- **Exit codes:** `0` clean, `1` errors, `2` passed with review items.
- **`visvarupa doctor`** prints a scorecard: grounding %, schema %, orphan ratio, review backlog, coverage per book. CI posts it on every PR.

---

## 7. Frontend architecture (`web/`): fast by construction

**Stack.** This is the same family as the two gold standards, so the patterns transfer directly.
- Next.js 15 (App Router) with `output: "export"`, so it is fully static and can be hosted on Vercel, Cloudflare Pages or GitHub Pages.
- React 19, TypeScript, Tailwind 4.
- **React Flow** for the 2D editorial focus and lineage views.
- A **custom Canvas 2D** renderer (typed arrays, pinned coordinates; GitaGraph's `GraphPreview` pattern) for the overview and the Canon map.
- **graphology** for client-side pathfinding over loaded shards.
- A ~60-line BM25 for search (Upasarathi pattern).
- 3D is out of scope for the MVP.

**Stratified views.** You zoom by *meaning*, not by camera:

| Level | View | Draws | Data fetched |
| --- | --- | --- | --- |
| L0 | **Canon map** | ≤ 12 pack nodes, ≤ 30 hubs, bridge bundles with counts | `index.json`, `bridges/summary.json` |
| L1 | **Pack overview** | ≤ 150 entities (60 on mobile), community-coloured, pinned | `manifest` + `overview` |
| L2 | **Book view** (parvan/kāṇḍa) | ≤ 120 in-book entities plus an event spine timeline | `book/<n>` |
| L3 | **Focus** (editorial card view) | 15 cards by default, "show more" up to 40, grouped by relation verb, with leads-to and follows columns (GitaGraph Lineage) | one `ego/<bucket>` |
| L4 | **Reader** | Chapter text with entity spans, speaker lane, and verse chips that open provenance | `text/<corpus>/<b>/<c>` |
| – | **Karma chain** | ≤ 25-step vertical timeline | `chains.json` or ego walk |
| – | **Bridge lens** | "Also in Rāmāyaṇa / Gītā…" chips; side-by-side reader for PARALLEL verses | one bridge shard |

**Never drawn as dots:** verses, lemmas, segments, provenance records, or derived MENTIONS edges in the overview. Verses are reading surfaces; assertions are edges.

**Performance budgets** (CI-enforced with Playwright trace on the largest pack, `mbh`, at 4× CPU throttle):

| Metric | Budget |
| --- | --- |
| App shell JS (gzip) | ≤ 150 KB (React Flow is a lazy chunk) |
| Pack open → interactive | ≤ 1.0 s on desktop, ≤ 2.5 s on a throttled phone |
| Main-thread long tasks > 50 ms during pack open | 0. JSON decode, adjacency and search index all build in a **Web Worker**. |
| Focus switch | ≤ 100 ms p95 |
| Runtime force simulation | none on more than 60 nodes; ego views use deterministic radial or column placement |
| GPU / canvas | DPR ≤ 2; the render loop sleeps when idle; no per-node meshes |

**Static routes.**
- Packs, books and chapters: `/mbh/6/24` covers about 2,000 MBh adhyāyas and about 650 Rāmāyaṇa sargas, plus entity pages.
- Verse deep links are anchors (`/mbh/6/24#47`). We do **not** pre-render 74k verse pages, which is where Upasarathi's per-verse SSG stops scaling.

---

## 8. Adapter plan: wrap existing graphs as packs without re-extraction

Adapters live in `pipeline/visvarupa/adapters/`. Each one:
- **reads** the sibling repo in place (read-only, path passed by flag)
- writes `packs/<id>/` source files
- records the source repo's git commit hash in `manifest.sources[]`

No code is imported from those repos.

| Source → Pack | What we take | Mapping | Repairs and caveats |
| --- | --- | --- | --- |
| **GitaGraph → `gita`** | `public/data/gita-graph.json` (857 n / 5,350 e), Sanskrit and IAST from `gita-verses.json` | `BG_c.v` → `bg:c.v`; Character → `person`; SanskritConcept → `concept`; Emotion and LifeDilemma become pack-extension kinds; `props.verses` → `prov[]`; `props.why` → `why`; curated edges → `basis:text` or `editorial`; lexical edges → `derived`. Drop BELONGS_TO, NEXT_VERSE and NEXT_CHAPTER (derived from the spine). SPOKE → `segments.jsonl`. | Translations come from GPL-3.0 / unclear-licence sources, so they are **linked, not redistributed**, until cleared. Commentary (33.7 MB) stays out of the pack and is linked. The 13.1 non-canonical verse is kept with `quality`. |
| **Upasarathi → `upan`** | `data/corpus/*` (Sanskrit, IAST, words), `data/curated/*`, `public/data/graph.json` stored edges | One corpus per Upaniṣad: `KaU_1.2.2` → `katha:1.2.2`, with śānti `_0` → section `shanti`. `basis` is kept as-is (text / shankara → commentary / editorial). `reviewed:false` → `status: review`. Concept, Dilemma, Story and Person map directly. **External nodes (`BG_*`, `RV_*`, `YV_*`, `BS_*`) become bridge records** in `bridges/textual/`. | English translations (Panoli, Gambhīrānanda…) and Śaṅkara translations: **link-out** pending licence review. Hume (Western) is excluded per the authenticity rule. Paths and the śreyas/preyas thesis carry over directly. |
| **VedaGraph → `veda`** | Canonical JSONL (`data/` canonical builds; *not* the Neo4j dumps): Mantra spine (20,210), Rishi 729, Devatā 214, Chandas 575, Concept 384, and Anukramaṇī assertions (HAS_RISHI / HAS_DEVATA / HAS_CHANDAS) | `VG:RV:SAK:M01:S001:V001` → `rv:1.1.1` (one corpus each for `rv`, `vs`, `av`). `scope_origin` / `attribution_precision` → `prov` + `props.scope`. `knowledge_layer` TIER_A/B → `basis:text`. | **35k SemanticAssertions** are LLM candidates: import as `status: review` into a separate `edges/semantic-candidates.jsonl` that is **off by default** in the UI. **Lemmas (10k) and MENTIONS_LEMMA (154k)** stay out of the graph; they are lexical tooling. The GRETIL Aufrecht text is **CC BY-NC-SA**, so ship loci and metadata only and pick a redistributable Sanskrit source in Phase 1b. |
| **Trikakosh → `trika`** | `src/data/texts/*`, `ontology/*`, `graph/edges.json`, `provenance.json` (sha256 GRETIL pins) | `SS.1.1` → `ss:1.1`; flat texts `VBT.24` → `vbt:24`; Tattva, Concept, Upāya, Mala and Master map to `concept`/`person` with classes; Dhāraṇā becomes a pack kind. **Re-project the inline arrays** (`mappedTattvas`, `usesUpayas`, `explainsConcepts`, `mappedVerses`, `linkedVerses`): 794 → ~1,771 edges, plus `relatedVerses` → RELATED_TO. | **Regenerate IAST** for VBT and SK deterministically from Devanāgarī. Set placeholder `padaccheda` and `practicalContext` to null with `quality` flags. Mark the 112 dhāraṇā rationales `conf:0.3, status:review`. Downgrade `verified_canonical` on templated fields. Fix VBT.24 / VBT.155 segmentation; mark VBT.163 missing. Add `SAME_AS` between duplicate Concept↔Mala/Upāya nodes. Doctrinal lineage edges → `basis:editorial` + `cite`. |
| **RamayanaGraph V1** | Nothing structural | – | Rebuilt from scratch as `ram` (see DATA_ACQUISITION_PLAN). Only the reviewed alias seed and the 18-event checklist are reused, as test fixtures. |

**Adapter acceptance.** Each adapted pack must pass `visvarupa validate` with zero errors. Review-bucket items are allowed and reported. Its `doctor` coverage block must state honestly what was imported versus left out.

---

## 9. Contributor flow (PR-first)

```text
visvarupa new-pack <id>   →   fetch / stage / tag (deterministic)   →   extract (agent or api mode, checkpointed)
      →   validate (gates)   →   doctor (scorecard)   →   build --budgets   →   open PR (source files only)
```

CI on every PR runs validate, doctor, build with budgets, then the web bench on affected packs.

**Review policy:**
- `auto` edges merge.
- `review` items appear as a checklist in the PR body.
- Reviewer rejections land in `calibration.jsonl`, so the next extraction run learns from them.

---

## 10. Decisions needed from the maintainer

| # | Decision | Recommendation |
| --- | --- | --- |
| D1 | Code licence | **Locked: MIT** |
| D2 | Graph data licence | **Locked: CC BY 4.0**. Passages keep their source licence. |
| D3 | KumoKG and VedaGraph are PolyForm-NC | **Resolved:** the owner holds the rights; porting into this MIT repo is permitted |
| D4 | English translations with unclear copyright (Upasarathi, GitaGraph) | Link-out by default; include only after a licence check |
| D5 | Rāmāyaṇa base recension | **IIT Kanpur / RSVP southern vulgate as spine `vr`**, with the Baroda CE (DCS) as parallel corpus `vr-ce` and a per-verse `in_ce` flag (DATA_ACQUISITION_PLAN §2.3) |
| D6 | Non-Indian *tooling* data (e.g. DCS lemma annotations) for morphology only, never displayed as text | Allow as `role: lexical`, attributed |
| D7 | Ṛgveda Sanskrit source (GRETIL Aufrecht is CC BY-NC-SA) | Decide in Phase 1b; ship loci and metadata until then |
| D8 | BORI CE electronic text is © BORI with no redistribution grant | Use locally for extraction and grounding. Publicly ship spine, loci, short quotes and the Ganguli gloss. **Write to BORI / J.D. Smith for permission** to display the full CE text. |

### Phase 9 amendments (as built): the Navaratna and text packs

| Area | As built |
| --- | --- |
| Text packs | `new-text` ingests Wikisource wikitext (several pages, templates/notes stripped, colophons name chapters), repairs a marker that drops its chapter, turns `X uvāca` lines into speaker turns, renumbers an embedded text (`--renumber-top`), aligns a public-domain Indian translation by the Sanskrit it reprints (`--gloss`), reads DCS CoNLL-U, and records `ingest.json` so `--refresh` replays it (lexicon frozen at the first ingest; `--retag` widens it). |
| Extraction for any pack | `queue build|claim|complete <slug>` and `promote <slug>` (`pipeline/visvarupa/textqueue.py`; spec `text-v1`) – no staging database. Batches carry hub tags to verify (`rejects[]` → `rejected_tags.json`), speaker turns to resolve (`speakers[]`, scoped aliases), and the canon's labels for the ideas a chapter names. Promote dedupes by exact IAST label in text packs (vowel length is identity). |
| Doctrine predicates (core) | MEANS_TO, LEADS_TO, OBSTACLE_TO, REMOVES, ASPECT_OF, IDENTIFIED_WITH, PRAISES, EMERGES_FROM, SHAKTI_OF. |
| Bridge curation | `HUB_SPLIT`, `HUB_HOMONYMS`, `HUB_VERIFIED` + `HUB_VERIFIED_PACKS` (a verification covers the packs it names; a later text joins as review), `HUB_EXTRA_MEMBERS`. `find-parallels` reads every pack corpus with committed passages. `index.json → bridges.awaiting` counts cross-references to a corpus no pack holds yet. |
| Web | Every list of Sacred Texts goes through `orderPacks` / `ringPacks` (`lib/format.ts`); counts in copy come from `index.json` (`sacredTexts(n)`, share-card meta at build time); the atlas lays out N plates on an ellipse and keeps its ring gaps on the Gītārthasaṅgraha corridor wherever it runs; a pack without art gets an engraved title plate. |
