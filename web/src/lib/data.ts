// Lazy, cached loaders for the compiled shards in public/data/. Every view fetches only what it needs.
import { crc32 } from "./crc32";
import type {
  Books, Chains, Comparator, EgoRecord, Entities, FrameRow, FullGraph, GlobalCoverage, GlossSection, Hub, Metrics,
  Overview, PackIndexEntry, PackManifest, Passage, ProvRecord, SearchIndex, SiteIndex, TextualLink, Universe,
} from "./types";

const BASE = `${import.meta.env.BASE_URL}data/`;
const cache = new Map<string, Promise<unknown>>();

/** `<slug>/<hash>/…` shards are content-addressed (immutable) → safe to take straight from the HTTP cache.
 *  Everything else (index.json, comparator, coverage, universe-3d, bridges/…) is a *pointer* that changes on
 *  every `visvarupa compile`, so it must be revalidated – a stale index.json points at deleted hash folders. */
const IMMUTABLE = /^[^/]+\/[0-9a-f]{8,}\//;

/** The response was not the JSON shard (404, or the static host's index.html fallback): the hash is stale. */
class StaleShard extends Error {}

function getJSON<T>(path: string, mode?: RequestCache): Promise<T> {
  let p = cache.get(path) as Promise<T> | undefined;
  if (!p) {
    p = fetch(BASE + path, { cache: mode ?? (IMMUTABLE.test(path) ? "force-cache" : "no-cache") }).then((r) => {
      const type = r.headers.get("content-type") ?? "";
      if (!r.ok || type.includes("text/html")) throw new StaleShard(`${r.status} ${path}`);
      return r.json() as Promise<T>;
    });
    p.catch(() => cache.delete(path));
    cache.set(path, p);
  }
  return p;
}

/** The site was rebuilt while this tab was open (or the browser held an old index): drop every mutable
 *  pointer and fetch index.json fresh from the network, once, however many shards noticed at the same time. */
let refreshing: Promise<SiteIndex> | null = null;
function refreshIndex(): Promise<SiteIndex> {
  if (!refreshing) {
    for (const k of [...cache.keys()]) if (!IMMUTABLE.test(k)) cache.delete(k);
    tables.clear();
    refreshing = getJSON<SiteIndex>("index.json", "reload");
    refreshing.finally(() => setTimeout(() => { refreshing = null; }, 0)).catch(() => {});
  }
  return refreshing;
}

// ---------------------------------------------------------------- site-level
let indexP: Promise<SiteIndex> | null = null;
/** index.json. On first load every pack's presentation is registered from the data itself – its accent as the
 *  `--pk-<slug>` colour (when the stylesheet has none) and its plate – so a contributor's new Sacred Text is
 *  coloured, ordered and illustrated everywhere without touching the app. */
export const loadIndex = () => (indexP ??= getJSON<SiteIndex>("index.json").then((idx) => {
  registerPacks(idx.packs);
  return idx;
}));

function registerPacks(ps: PackIndexEntry[]): void {
  for (const p of ps) if (p.plate) PACK_PLATES.set(p.slug, p.plate);
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  const css = getComputedStyle(root);
  const missing = ps.filter((p) => p.accent && !css.getPropertyValue(`--pk-${p.slug}`).trim());
  if (!missing.length) return;
  const rule = (pick: (p: PackIndexEntry) => string | undefined) =>
    missing.map((p) => `--pk-${p.slug}: ${pick(p) ?? p.accent};`).join(" ");
  const style = document.createElement("style");
  style.dataset.packAccents = "";
  style.textContent = `:root { ${rule((p) => p.accent)} } [data-theme="light"] { ${rule((p) => p.accent_light)} }`;
  document.head.appendChild(style);
}
/** pack slug → plate asset name, filled from index.json (see Asset.tsx plateOf) */
export const PACK_PLATES = new Map<string, string>();
export const loadComparator = () => getJSON<Comparator>("comparator.json");
export const loadCoverage = () => getJSON<GlobalCoverage>("coverage.json");
export const loadHubs = () => getJSON<Hub[]>("bridges/hubs.json");
export const loadTextual = (pair: string) => getJSON<TextualLink[]>(`bridges/textual/${pair}.json`);
/** 3D sky of every pack – fetch only when the Observatory opens (≈70 KB gz). */
export const loadUniverse = () => getJSON<Universe>("universe-3d.json");

export async function packs(): Promise<PackIndexEntry[]> {
  return (await loadIndex()).packs;
}
export async function packBySlug(slug: string): Promise<PackIndexEntry> {
  const p = (await packs()).find((x) => x.slug === slug);
  if (!p) throw new Error(`unknown pack ${slug}`);
  return p;
}
/** pack for an entity id ("mbh:person/bhishma") or a hub ("canon:…" → null) */
export async function packOfId(id: string): Promise<PackIndexEntry | null> {
  const pid = id.split(":")[0];
  return (await packs()).find((x) => x.id === pid) ?? null;
}
/** pack for a verse address ("mbh:6.24.47", "up:katha.1.2.19") via its corpus */
export async function packOfLocus(locus: string): Promise<PackIndexEntry | null> {
  const corpus = locus.split(":")[0];
  return (await packs()).find((x) => x.corpora.some((c) => c.id === corpus)) ?? null;
}

// ---------------------------------------------------------------- pack-level
async function packFile<T>(slug: string, file: string): Promise<T> {
  const p = await packBySlug(slug);
  try {
    return await getJSON<T>(`${slug}/${p.hash}/${file}`);
  } catch (e) {
    if (!(e instanceof StaleShard)) throw e;
    // self-heal: re-read the index once and retry with the current hash
    const fresh = (await refreshIndex()).packs.find((x) => x.slug === slug);
    if (!fresh || fresh.hash === p.hash) throw e;
    return getJSON<T>(`${slug}/${fresh.hash}/${file}`);
  }
}
export const loadManifest = (slug: string) => packFile<PackManifest>(slug, "manifest.json");
export const loadOverview = (slug: string) => packFile<Overview>(slug, "overview.json");
export const loadEntities = (slug: string) => packFile<Entities>(slug, "entities.json");
export const loadSearch = (slug: string) => packFile<SearchIndex>(slug, "search.json");
export const loadBooks = (slug: string) => packFile<Books>(slug, "books.json");
export const loadMetrics = (slug: string) => packFile<Metrics>(slug, "metrics.json");
export const loadChains = (slug: string) => packFile<Chains>(slug, "chains.json");
/** every entity with precomputed x/y + strongest edges (the 2D studio canvas; 4–48 KB gz per pack) */
export const loadFullGraph = (slug: string) => packFile<FullGraph>(slug, "fullgraph.json");
export const loadFrames = (slug: string, book: string) => packFile<FrameRow[]>(slug, `frames/${book}.json`);
export const loadGloss = (slug: string, name: string) => packFile<GlossSection>(slug, `gloss/${name}.json`);
export const loadText = (slug: string, corpus: string, unit: string) =>
  packFile<Record<string, Passage>>(slug, `text/${corpus}/${unit}.json`);

export async function loadEgo(slug: string, entityId: string): Promise<EgoRecord | null> {
  const m = await loadManifest(slug);
  const b = crc32(entityId) % m.ego_buckets;
  const bucket = await packFile<Record<string, EgoRecord>>(slug, `ego/${b}.json`);
  return bucket[entityId] ?? null;
}
export async function loadProv(slug: string, s: string, p: string, t: string): Promise<ProvRecord | null> {
  const m = await loadManifest(slug);
  const key = `${s}|${p}|${t}`;
  const b = crc32(key) % m.prov_buckets;
  const bucket = await packFile<Record<string, ProvRecord>>(slug, `prov/${b}.json`);
  return bucket[key] ?? null;
}

// ---------------------------------------------------------------- entity helpers
export interface EntityTable {
  rows: Entities["rows"];
  byId: Map<string, number>;
  label(idOrIdx: string | number): string;
}
const tables = new Map<string, Promise<EntityTable>>();
export function entityTable(slug: string): Promise<EntityTable> {
  let t = tables.get(slug);
  if (!t) {
    t = loadEntities(slug).then((e) => {
      const byId = new Map(e.rows.map((r, i) => [r[0], i] as const));
      return {
        rows: e.rows,
        byId,
        label: (x: string | number) => {
          if (typeof x === "number") return e.rows[x]?.[1] ?? String(x);
          const i = byId.get(x);
          return i === undefined ? prettyId(x) : e.rows[i][1];
        },
      };
    });
    tables.set(slug, t);
    t.catch(() => tables.delete(slug)); // a failed load must stay retryable
  }
  return t;
}
export function prettyId(id: string): string {
  const slug = id.split("/").pop() ?? id;
  return slug.replace(/-/g, " ");
}

/** frame segment covering a locus (speaker → addressee · frame narrator) */
export async function frameAt(slug: string, locus: string): Promise<FrameRow | null> {
  const [corpus, path] = locus.split(":");
  const parts = path.split(".");
  const book = parts[0];
  let rows: FrameRow[];
  try {
    rows = await loadFrames(slug, book);
  } catch {
    return null;
  }
  const key = sortKey(locus);
  let best: FrameRow | null = null;
  for (const r of rows) {
    if (!r[0].startsWith(corpus + ":")) continue;
    if (cmp(sortKey(r[0]), key) <= 0 && cmp(key, sortKey(r[1])) <= 0) best = r;
  }
  return best;
}
export function sortKey(locus: string): (number | string)[] {
  const path = locus.split(":")[1] ?? "";
  return path.split(".").map((p) => (/^\d+$/.test(p) ? Number(p) : p));
}
export function cmp(a: (number | string)[], b: (number | string)[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i], y = b[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    if (x === y) continue;
    if (typeof x === "number" && typeof y === "number") return x - y;
    return String(x) < String(y) ? -1 : 1;
  }
  return 0;
}
/** unit (chapter path) of a locus: mbh:6.24.47 → 6.24 ; up:katha.1.2.19 → katha.1.2 */
export function unitOf(locus: string): string {
  const path = locus.split(":")[1] ?? "";
  const parts = path.replace(/[a-f]+$/, "").split(".");
  return parts.slice(0, -1).join(".") || "_";
}

/** THE way to build a "Read verse" / "Open in Reader" link. Carries the exact verse (?v=) so the Reader resolves the
 *  right corpus (rv/av/yv, vr/vr-ce …), scrolls to it and pulses it. Use with href()/navigate(). */
export function readRoute(slug: string, locus: string): { view: "explore"; slug: string; read: string; locus: string } {
  return { view: "explore", slug, read: unitOf(locus), locus };
}
