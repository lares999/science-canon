# Compiled data contract (`web/public/data/`)

Built by `uv run visvarupa compile` from the committed `packs/` and `bridges/`. Every file is static JSON, fetched lazily.
Use the loaders in `src/lib/data.ts`; types are in `src/lib/types.ts`.

## Site level

| File | Loader | Shape / notes |
| --- | --- | --- |
| `index.json` | `loadIndex()` / `packs()` | `{packs: PackIndexEntry[], bridges: BridgesSummary, epigraph, universe}`. Each pack has `counts` (`entities`, `edges`, `karma_chains`, `spine_verses`, `cited_verses`) and `layers` (layer key → label: `Structural`/`Causal` for the epics, `Anukramaṇī` for the Vedas, `Doctrinal` for Gītā/Upaniṣads/Trika). `epigraph` = `{locus: bg:11.13, parallel: mbh:6.33.13, dev, iast, en, en_by, en_ref}` compiled from the Gītā pack + Ganguli (never retype it). Presentation from the manifest's `ui`: `order` (shelf position), `plate` (asset name; missing art → engraved title plate), `accent` / `accent_light` (registered as `--pk-<slug>` when the stylesheet has none), `short` (plates, pills, camera bar) – so a new Sacred Text needs no web change. `bridges.awaiting` = cross-references already recorded to a corpus no pack holds yet (`{bs: 17}`). |
| `universe-3d.json` | `loadUniverse()` | **3D Cosmos only (lazy, ~90 KB gz).** All entities of all packs: `nodes: [x, y, z, packIdx, kindIdx, rank, entityIdx]`, `labels[]`, `edges: [a, b, review]` (global node indices), `hubs: [x, y, z, nPacks, kind]` + `hub_ids`/`hub_labels`, `hub_arcs: [node, hubIdx]`, `pack_arcs: [packA, packB, textualLinks, resonances]`, `packs: [{slug, id, title, center, radius, offset, count}]`. Each Sacred Text is a true 3D galaxy: azimuth from its 2D layout, a latitude band per community, PageRank pulling entities toward the core, low-degree entities in the outer halo; radius blends entity count and spine verses (the Mahābhārata is the grandest). |
| `comparator.json` | `loadComparator()` | `packs[slug].topology`: density, degree/betweenness centralization, modularity, communities, avg_path_length, top_brokers, top_hubs, largest_communities |
| `coverage.json` | `loadCoverage()` | `epics.{mahabharata,ramayana}.books[]` (per-parvan/kāṇḍa batches, done, pct, causal_edges, review_edges); `packs[]`; `ungraphed[]` |
| `bridges/hubs.json` | `loadHubs()` | `Hub[]`: `{id: "canon:concept/dharma", label, kind, origin, members: [{pack, id, locus}]}` |
| `bridges/textual/<a>~<b>.json` | `loadTextual(pair)` | `TextualLink[]` (`s`, `s_to`, `p`, `t`, `t_to`, `props`, `why`, `status`, `cite`) |
| `bridges/summary.json` | (inside the index) | counts per pack pair |
| `api-index.json` | `api/_lib/canon.js` (`Canon`) | **The cross-canon API index** (`pipeline/visvarupa/apiindex.py`; ~400 KB gz, budget 600 KB) read by the MCP server, the OG cards and the crawler meta tags: `packs[]` (manifest summary, `offset`/`n` into `ents`, sources + `redistribute`), `totals`, `ents[g] = [id, label, kindIdx, rank 0–1000, firstLocus, hubIdx, citedEdges, "aka keys"]` (each pack in its entities.json order), `hubs[]` (`m: [[entityIdx, locus, status]]`, `status` verified/auto/review, curated `note` / `homonym` / `split`, `dev` = the Devanāgarī its member nodes carry), `verses[]`, `adj: [a, b, predIdx, cost, locus, flags]` over nodes entities · hubs · verses (flags 1 review, 2 cross-text, 4 causal, 8 structural, 16 doctrinal/semantic; costs in tenths; co-citation ties are `CO_CITED`; every textual bridge walks the graph, standing on its verse or its provenance locus), `textual[]` (`kind` = `doctrinal_resonance` for curated resonances, `quote` = `locus: words | …`, `hubs` = the hubs a resonance concerns), `chains[]` (steps + hops with loci), `episodes[]`. Read in the browser too (`web/src/lib/canon.ts`: `/paths`, `/concepts/<hub>`, the Cosmos path flight). |
| `../llms.txt` | – | the [llms.txt](https://llmstxt.org) summary of the canon, live counts, the MCP endpoint and tools, the licence (written beside `data/`) |

**Pack ids vs. slugs**

| Pack id | Slug |
| --- | --- |
| `mbh` | `mahabharata` |
| `ram` | `ramayana` |
| `gita` | `bhagavad-gita` |
| `upan` | `upanishads` |
| `veda` | `vedas` |
| `trika` | `kashmiri-shaivism` |

**Corpora → pack:** mbh → mbh; vr, vr-ce → ram; bg → gita; up → upan; rv, av, yv → veda; ks → trika.

**Pair keys** sort the pack ids: `gita~mbh`, `mbh~ram`, `upan~veda`, `gita~upan`, `canon~gita`, `canon~trika`.

## Pack level (`<slug>/<hash>/…`, through `packBySlug(slug).hash`)

| File | Loader | Shape |
| --- | --- | --- |
| `manifest.json` | `loadManifest` | counts, `layers: {labels, by_predicate}` (use `layerKey`/`layerLabel` from `lib/format.ts`), `ego_buckets`, `prov_buckets`, `frame_books` |
| `fullgraph.json` | `loadFullGraph` | **Every entity** with precomputed positions: `nodes[k] = [x, y, community, kindIdx, rank]` where k is the entity idx (entities.json order), `labels[k]`, `edges: [a, b, layerIdx, weight, review]`, `layers[]`, `kinds[]`, `communities[{size, core}]`. ForceAtlas2 run at compile time (deterministic). The main component sits within about ±800 with its principal axis horizontal; small components and isolates sit in rows just below it. 4–48 KB gz. |
| `overview.json` | `loadOverview` | `nodes: [entityIdx, x, y, community, label, kindIdx]` (x/y precomputed, roughly ±1000), `kinds[]`, `edges: [aIdx, bIdx, weight]`. Top ≤ 150 entities. |
| `entities.json` | `loadEntities` / `entityTable(slug)` | `rows[idx] = [id, label, kind, class, degree, community, firstLocus]` |
| `search.json` | `loadSearch` | `keys: [foldedKey, [entityIdx…]][]` |
| `ego/<crc32(id) % ego_buckets>.json` | `loadEgo(slug, id)` | `{n: {PRED: [[targetIdx or locus, ">" or "<", locus, review 0/1]…]}, total: {PRED: count}}`. At most 40 neighbours, round-robin across predicates. |
| `prov/<crc32("s\|p\|t") % prov_buckets>.json` | `loadProv(slug, s, p, t)` | `{basis, why, conf, status, layer, causal, prov: [{locus, to, quote, by, run}]}` |
| `books.json` | `loadBooks` | see below |
| `frames/<book>.json` | `loadFrames` / `frameAt(slug, locus)` | rows `[from, to, speaker, speakerRaw, addressee, depth, frameNarrator]` |
| `gloss/<name>.json` | `loadGloss` | `{ref, title, upaparvan?, ce[], sarga?, quality?, text, src}`. `kmg` = Ganguli, `mnd` = Dutt. |
| `text/<corpus>/<unit>.json` | `loadText` | only for packs with `has_passages` (gita, upan): `locus → {sa (IAST), dev, speaker, links: [[PRED, entityIdx, review]]}`. Epics may have small link-only shards. |
| `chains.json` | `loadChains` | `{count, chains: [{id, title, length, explicit_ratio, steps: [{id, label, kind, locus, cast: [{role, id, label}]}], links: [{p, from, to, causal, locus, quote, status}], books}]}` (mbh, ram only) |
| `metrics.json` | `loadMetrics` | counts by kind, predicate and layer; `spine_verses` (every verse the corpora define) and `cited_verses` (distinct verses at least one edge stands on); `topology`; `topology_persons` (community counts are medians over 11 Louvain seeds, with `*_range`) |
| `coverage.json` | (epics only) | same as `coverage.epics[slug]` |

**`books.json` fields**
- `corpus`, `levels`, `sections` (upaparvans and embedded texts as from/to loci).
- `books[]`, each with:
  - `n`, `name`, `chapters`, `verses`;
  - `top: [[entityIdx, count]]`;
  - `units: [[unitPath, verseCount, name]]`;
  - `gloss: {unitPath: [glossName…]}`.

**Layers.** Use the compiled `manifest.layers.by_predicate` (predicate → layer key) and the pack's `layers` labels, not a hard-coded list. In the epics, `structural` (CO_OCCURS_WITH, ADDRESSED_TO, NARRATED_BY) is deterministic and `causal` is extracted. Adapter packs have one `semantic` layer, labelled **Anukramaṇī** (Vedas) or **Doctrinal** (Gītā, Upaniṣads, Trika); never call it "Causal". `co-cited` (fullgraph only) joins entities cited in the same verse. Hub links (bridges) form the **Bridge** layer. `review = 1` marks edges that are low-confidence or have implied causation; show them dashed.

**Locus grammar.** `corpus:seg.seg…`, always ending in a numeric verse. `unitOf(locus)` gives the chapter path (`mbh:6.24.47` → `6.24`; `up:katha.1.2.19` → `katha.1.2`).
