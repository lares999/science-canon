// Shapes of the compiled data in public/data/ (produced by `uv run visvarupa compile`).
// See web/DATA_FORMATS.md for the full contract.

export interface PackIndexEntry {
  id: string; // short pack id: mbh, ram, gita, upan, veda, trika
  slug: string; // folder slug: mahabharata, ramayana, bhagavad-gita, …
  title: { en?: string; iast?: string; sa?: string };
  thesis: string;
  tradition: string;
  accent?: string;
  /** parchment-theme accent (manifest ui.accent_light); `accent` serves the obsidian theme */
  accent_light?: string;
  /** shelf position in the canon (manifest ui.order); packs without one follow, alphabetically */
  order?: number;
  /** copperplate art in public/assets/ (manifest ui.plate); missing art → an engraved title plate */
  plate?: string;
  /** short display name for plates, pills and the camera bar (manifest ui.short) */
  short?: string;
  hash: string;
  corpora: { id: string; title: string; levels: string[] }[];
  has_passages: boolean;
  counts: { entities: number; edges: number; karma_chains: number; spine_verses?: number; cited_verses?: number };
  /** edge-layer key → human label present in this pack, e.g. {structural:"Structural", causal:"Causal"} or
   *  {semantic:"Anukramaṇī"} (Vedas) / {semantic:"Doctrinal"} (Gītā, Upaniṣads, Trika) */
  layers?: Record<string, string>;
  first_load_gz: number;
}
/** Hero epigraph compiled from data: Devanāgarī + IAST from the Gītā pack, English = K. M. Ganguli (PD). */
export interface Epigraph {
  locus: string; // bg:11.13
  parallel: string; // mbh:6.33.13
  dev: string;
  iast: string;
  en: string | null;
  en_by: string | null;
  en_ref: string | null;
}
export interface BridgesSummary {
  hubs: number;
  hubs_multi_pack: number;
  hub_links: number;
  textual_links: number;
  textual_by_pair: Record<string, Record<string, number>>;
  shared_hubs_by_pair: Record<string, number>;
  /** cross-references already recorded to a corpus no pack holds yet (e.g. {bs: 17}: the Upaniṣads' Brahma Sūtra
   *  citations) – the links a contributor's new text would close */
  awaiting?: Record<string, number>;
}
export interface SiteIndex {
  packs: PackIndexEntry[];
  bridges: BridgesSummary;
  comparator: string;
  universe?: string; // "universe-3d.json" (lazy; 3D Observatory only)
  epigraph?: Epigraph | null;
  /** pyproject [project.urls] Repository – the clone URL shown on Open Renaissance */
  repo?: string | null;
}

/** fullgraph.json – EVERY entity of a pack with precomputed 2D positions (no layout in the browser).
 *  nodes[k] is entity index k (same order as entities.json rows):  [x, y, community, kindIdx, rank]
 *  x, y ∈ ±1000 (main component within ~±800; small components/isolates in rows just below it);
 *  rank 0..1000 = log-scaled PageRank.  edges: [a, b, layerIdx, weight, review 0|1] (a, b = entity idx). */
export interface FullGraph {
  cols: ["x", "y", "community", "kind", "rank"];
  kinds: string[];
  layers: string[]; // keys into PackIndexEntry.layers / PackManifest.layers.labels (+ "co-cited")
  nodes: [number, number, number, number, number][];
  labels: string[];
  edge_cols: ["a", "b", "layer", "weight", "review"];
  /** [a, b, layerIdx, weight, review, n?] – n = cited edge records behind the connection (0 = co-citation) */
  edges: [number, number, number, number, 0 | 1, number][];
  communities: { size: number; core: string[] }[];
  stats: {
    entities: number; pairs: number; edges_shipped: number; main_component: number; satellite_components: number;
    isolates: number; layout: string;
    /** edge records between two entities / verse→entity records / cited edges behind the shipped connections */
    entity_edges?: number; mention_edges?: number; edges_represented?: number;
  };
}

/** universe-3d.json – all packs in one sky (lazy). One constellation per Sacred Text on a ring around the shared hubs.
 *  nodes: [x, y, z, packIdx, kindIdx, rank, entityIdx]   (entityIdx → that pack's entities.json row)
 *  edges: [globalA, globalB, review]   hubs: [x, y, z, nPacks, kind]   hub_arcs: [globalNode, hubIdx]
 *  pack_arcs: [packIdxA, packIdxB, textualLinkCount]  (verse-level bridges, aggregated per pack pair) */
export interface Universe {
  packs: { slug: string; id: string; title: string; center: [number, number, number]; /** galaxy radius (world units) */ radius?: number; offset: number; count: number; short?: string }[];
  kinds: string[];
  node_cols: string[];
  nodes: [number, number, number, number, number, number, number][];
  labels: string[];
  edges: [number, number, 0 | 1][];
  hubs: [number, number, number, number, string][];
  hub_ids: string[];
  hub_labels: string[];
  hub_arcs: [number, number][];
  /** [packA, packB, textual links, of which curated doctrinal resonances] */
  pack_arcs: [number, number, number, number?][];
  stats: { entities: number; edges: number; hubs: number; hub_arcs: number };
}

export interface PackManifest {
  id: string;
  slug: string;
  title: Record<string, string>;
  thesis: string;
  counts: { entities: number; edges: number };
  /** labels: layer key → label; by_predicate: predicate → its layer key (use instead of guessing) */
  layers?: { labels: Record<string, string>; by_predicate: Record<string, string> };
  ego_buckets: number;
  prov_buckets: number;
  files: Record<string, [number, number]>;
  text_shards: number;
  frame_books: string[];
  gloss_sections: number;
  /** source archives; `corpora` = the corpus ids each source serves (Reader citation links) */
  sources?: { id: string; title: string; url: string | null; licence: string; redistribute: boolean; role: string; corpora?: string[]; author?: string }[];
}

/** overview.nodes rows: [entityIdx, x, y, community, label, kindIdx]; edges rows: [aIdx, bIdx, weight] */
export interface Overview {
  cols: string[];
  kinds: string[];
  nodes: [number, number, number, number, string, number][];
  edges: [number, number, number][];
}
/** entities.rows: [id, label, kind, class|null, degree, community, firstLocus|null] – row index = entity idx */
export interface Entities {
  cols: string[];
  rows: [string, string, string, string | null, number, number, string | null][];
}
export interface SearchIndex {
  keys: [string, number[]][];
}
/** ego record per entity: n[predicate] = [targetIdx | locus, ">" | "<", locus|null, review 0|1][] */
export interface EgoRecord {
  n: Record<string, [number | string, ">" | "<", string | null, 0 | 1][]>;
  total: Record<string, number>;
}
export interface ProvItem {
  locus?: string;
  to?: string;
  quote?: string;
  cite?: string;
  by?: string;
  run?: string;
  src?: string;
}
export interface ProvRecord {
  basis: string;
  why: string | null;
  conf: number | null;
  status: "auto" | "review" | "approved";
  layer: string | null;
  causal: string | null;
  prov: ProvItem[];
}
export interface BookInfo {
  /** primary-corpus books: "6"; secondary corpora are qualified: "av:1", "yv:1", "vr-ce:2" */
  n: string;
  corpus?: string;
  name: string;
  chapters: number;
  verses: number;
  top: [number, number][]; // [entityIdx, count]
  units: [string, number, string | null][]; // [unitPath, verseCount, name]
  gloss: Record<string, string[]>; // unitPath → gloss section names
}
export interface SpineSection {
  name: string;
  kind: string;
  from: string;
  to: string;
  note?: string;
}
export interface Books {
  corpus: string | null;
  levels: string[];
  books: BookInfo[];
  sections: SpineSection[];
  frame_cols: string[];
}
/** frame row: [from, to, speakerLabel|null, speakerRaw|null, addresseeLabel|null, depth, frameNarratorLabel|null] */
export type FrameRow = [string, string, string | null, string | null, string | null, number, string | null];
export interface GlossSection {
  ref: string;
  section?: number;
  title?: string;
  upaparvan?: string;
  ce?: string[];
  sarga?: string;
  /** units of the pack's other corpora this section also translates (Dutt's vulgate sarga → Baroda CE sargas) */
  aligned?: Record<string, string[]>;
  name_overlap?: number;
  quality?: string;
  text: string;
  src: string;
}
/** the source of a verse's English: `src` = a manifest source id; `kind: "study"` (or src:visvarupa-study-en) marks a
 *  study rendering written from the committed Sanskrit (always labelled so, CC BY 4.0, under review) */
export interface PassageGloss {
  src?: string;
  kind?: "translation" | "study";
  status?: "auto" | "review";
  /** [first, last] locus when the translator renders several verses as one sentence (each verse carries it) */
  span?: [string, string];
  [k: string]: unknown;
}
/** text shard: locus → passage (+ links [predicate, entityIdx, review]) */
export interface Passage {
  sa?: string;
  dev?: string;
  en?: string;
  gloss?: PassageGloss;
  speaker?: string;
  meter?: string;
  props?: Record<string, unknown>;
  links?: [string, number, number][];
}
export interface ChainStep {
  id: string;
  label: string;
  kind: string;
  locus: string | null;
  cast: { role: string; id: string; label: string }[];
}
export interface ChainLink {
  p: string;
  from: string;
  to: string;
  causal: "explicit" | "implied" | null;
  locus: string;
  quote?: string;
  status: string;
}
export interface Chain {
  id: string;
  title: string;
  length: number;
  explicit_ratio: number;
  steps: ChainStep[];
  links: ChainLink[];
  books: string[];
}
export interface Chains {
  count: number;
  chains: Chain[];
}
export interface Topology {
  nodes: number;
  edges: number;
  density: number;
  avg_degree: number;
  components: number;
  lcc_nodes: number;
  degree_centralization: number;
  betweenness_centralization: number;
  modularity: number;
  communities: number;
  communities_ge5: number; // Louvain communities with ≥ 5 members – median over method.louvain_seeds seeds
  communities_ge5_range?: [number, number];
  communities_range?: [number, number];
  modularity_range?: [number, number];
  avg_path_length: number | null;
  diameter_sampled: number | null;
  avg_clustering: number | null;
  top_brokers: { id: string; label: string; betweenness: number }[];
  top_hubs: { id: string; label: string; degree: number }[];
  largest_communities: { size: number; core: string[] }[];
}
export interface Comparator {
  pair: [string, string];
  labels: Record<string, string>;
  note: string;
  packs: Record<string, { title: string; scope: string; topology: Topology; by_layer: Record<string, number> }>;
}
export interface HubMember {
  pack: string; // pack id
  id: string;
  locus: string | null;
  /** approved = identity verified (curated hub or audited auto hub) · auto = same concept name · review = same
   *  name, identity not yet verified */
  status?: "approved" | "auto" | "review";
  why?: string;
}
export interface Hub {
  id: string;
  label: string;
  kind: string;
  origin: "curated" | "auto-epics" | "auto-cross-text";
  members: HubMember[];
}
export interface TextualLink {
  s: string;
  s_to?: string;
  p: string;
  t: string;
  t_to?: string;
  props?: Record<string, unknown>;
  quote?: string;
  why?: string;
  status?: string;
  cite?: string;
}
export interface EpicCoverageBook {
  n: number;
  name: string;
  batches: number;
  done: number;
  pct: number;
  needs_fix: number;
  claimed: number;
  causal_batches: number;
  causal_done: number;
  causal_edges: number;
  review_edges: number;
}
export interface EpicCoverage {
  epic: string;
  updated: string;
  prompt_version: string;
  totals: { batches: number; done: number; pct: number; causal_edges: number; review_edges: number; mechanics: Record<string, number> };
  books: EpicCoverageBook[];
}
export interface GlobalCoverage {
  updated: string | null;
  epics: Record<string, EpicCoverage>;
  packs: { slug: string; title: string; entities: number; edges: number; by_layer: Record<string, number>; status: string }[];
  /** classical texts awaiting a pack (a live slug drops out); `closes` = cross-references it would resolve */
  ungraphed: { name: string; domain: string; corpus: string; slug?: string; awaits?: string; closes?: number }[];
}
export interface Metrics {
  nodes: number;
  edges: number;
  by_kind: Record<string, number>;
  by_predicate: Record<string, number>;
  by_basis: Record<string, number>;
  by_layer: Record<string, number>;
  spine_verses?: number; // every verse the pack's corpora define
  cited_verses?: number; // distinct verses at least one edge stands on (replaces the old "verses_linked")
  passages?: number;
  topology?: Topology;
  topology_persons?: Topology;
  karma_chains?: number;
}
