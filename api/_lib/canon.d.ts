// Types for canon.js, so the web app (web/src/lib/canon.ts) runs the very search / path / concept engine the MCP
// server runs. Shapes are the structured results of the MCP tools; fields not listed here are still present at runtime.

export const SITE_DEFAULT: string;
export class ToolError extends Error {
  hints: string[];
  constructor(message: string, hints?: string[]);
}
export function fold(s: string): string;
export function devToIast(s: string): string;
export function queryKey(s: string): string;
export function unitOf(locus: string): string;
export function parseLocus(s: string): { locus: string; corpus: string; path: string; parts: string[]; unit: string; verse: string } | null;

export type NodeType = "entity" | "hub" | "verse";
export interface NodeRef {
  type: NodeType; id: string; label: string; kind?: string; url: string | null;
  /** entity: its Sacred Text's title and pack id */
  text?: string; text_id?: string; rank?: number; first_locus?: string | null; cited_edges?: number; hub?: string | null;
  /** hub: how many texts it spans, and its verification status */
  texts?: number; status?: string;
}
export interface SearchHit {
  type: "entity" | "hub" | "episode" | "chain"; id: string; label: string; kind?: string; text?: string;
  texts?: string[]; first_locus?: string | null; url: string; score: number; members?: number; status?: string;
}
export type BridgeType = "shared-hub" | "verse-parallel" | "doctrinal-resonance" | "causal" | "doctrinal" | "structural";
export interface ResonanceSide { locus: string; to: string | null; label: string; text: string | null; url: string | null }
export interface Resonance {
  relation: "doctrinal_resonance"; a: ResonanceSide; b: ResonanceSide; why: string | null;
  quotes: Record<string, string>; hubs: string[]; status: string;
}
export interface PathHop {
  n: number; from: string; to: string; subject: string; predicate: string; object: string; forward: boolean;
  statement: string; locus: string | null; verse_url: string | null; cross_text: boolean; review: boolean;
  bridge: BridgeType; resonance?: Resonance;
}
export interface PathResult {
  from: NodeRef; to: NodeRef; nodes: NodeRef[]; hops: PathHop[]; cost: number | null; texts?: string[];
  ms: number; settled?: number; note?: string;
}
export interface ConceptAppearance {
  text: string; text_id: string; entity: { id: string; label: string; kind: string; url: string }; status: string;
  locus: string | null; verse_label: string | null; verse_url: string | null;
  verse: { devanagari: string | null; iast: string | null; english: string | null } | null;
  split_note: string | null;
  connections: { statement: string; predicate: string; subject: string; object: string; locus: string | null; verse_url: string | null; review: boolean }[];
}
export interface ConceptResult {
  hub: { id: string; label: string; kind: string; status: string; origin: string; note: string | null; homonym_note: string | null;
    texts: number; url: string; concept_url: string };
  appearances: ConceptAppearance[];
  doctrinal_bridges: Record<string, unknown>[];
  resonances: Resonance[];
  kept_apart: { id: string; label: string; text: string | null; why: string; url: string }[];
  og_image: string;
}
export interface HubRow {
  id: string; label: string; kind: string; origin: string; status: string; packs: number;
  m: [number | string, string | null, string][]; note?: string; homonym?: string; split?: Record<string, string>;
}
export interface PackRow {
  id: string; slug: string; title: string; title_sa?: string | null; short?: string | null; accent?: string | null;
  order?: number | null; offset: number; n: number; hash: string; has_passages: boolean;
  counts: Record<string, number | null>; corpora: { id: string; title: string; levels: string[] }[];
}

export class Canon {
  constructor(index: unknown, loader: (path: string) => Promise<unknown | null>, opts?: { site?: string });
  site: string;
  ix: { totals: Record<string, number>; [k: string]: unknown };
  packs: PackRow[];
  hubs: HubRow[];
  ents: [string, string, number, number, string | null, number, number, string][];
  kinds: string[];
  N: number; H: number; V: number;
  entIx: Map<string, number>;
  hubIx: Map<string, number>;
  packById: Map<string, PackRow>;
  packBySlug: Map<string, PackRow>;
  entPack: Uint16Array;
  search(query: string, opts?: { text?: string; kind?: string; limit?: number }): SearchHit[];
  resolve(term: string, opts?: { prefer?: "any" | "entity" | "hub" }): number;
  node(g: number): NodeRef;
  entity(g: number): NodeRef;
  findPath(from: string, to: string): PathResult;
  compareConcept(term: string): Promise<ConceptResult>;
  getVerse(locus: string): Promise<Record<string, unknown> & { locus: string; label: string; url: string }>;
  getEntityNetwork(term: string, opts?: { limit?: number }): Promise<Record<string, unknown>>;
  traceKarmaChain(term: string): Promise<Record<string, unknown>>;
  strongest(g: number, k?: number): ConceptAppearance["connections"];
  hubDetail(i: number): Record<string, unknown>;
  hubSlug(id: string): string;
  hubBySlug(slugOrId: string): number;
  conceptUrl(id: string): string;
  verseUrl(locus: string): string | null;
  entityUrl(id: string): string;
  hubUrl(id: string): string;
  verseLabel(locus: string): string;
  ogUrl(params: Record<string, string>): string;
  label(id: string): string;
  resonanceRow(row: unknown[]): Resonance;
  textual: unknown[][];
  preds: string[];
}
