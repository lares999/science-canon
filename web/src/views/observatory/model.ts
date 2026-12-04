// Three-free precomputation over universe-3d.json: typed arrays, CSR adjacency, per-galaxy framing (centre +
// radius), a world-scale unit, landmark candidates, kind groups and palette resolution. Shared by the React shell
// (counts, HUD, camera bar) and the scene.
//
// Nothing here assumes a flat disc: every Sacred Text is a sphere (`center`, `radius`). The compiler's
// `packs[].radius` is used when present; otherwise the radius is measured from the node positions.
import { iconFor, type IconName } from "../../components/Asset";
import { kindVar } from "../../lib/format";
import type { Universe } from "../../lib/types";

export interface KindGroup {
  key: IconName | "other";
  label: string;
  kinds: number[]; // kind indices (universe.kinds)
  count: number; // entities in this group (from data)
}

export interface PackStat {
  entities: number;
  edges: number;
  /** galaxy centre (data `center` when the compiler ships `radius`, else the members' centroid) */
  center: [number, number, number];
  /** galaxy radius in world units (data `radius`, else the farthest member from the centre) */
  radius: number;
  /** unit vector (xz) from the sky's centre out through the galaxy: the side the camera frames it from */
  out: [number, number, number];
  short: string; // display title without a leading article / trailing parenthesis
  /** camera-bar label (Mahābhārata, Rāmāyaṇa, Vedas, Gītā, Upaniṣads, Kashmir Śaivism) */
  bar: string;
  /** 0..1: how much a low-ranked star of this galaxy is dimmed so dense galaxies don't blow out additively */
  starDensity: number;
  /** 0..1: idle edge opacity factor (dense galaxies draw fainter threads) */
  edgeDensity: number;
}

export interface Model {
  u: Universe;
  n: number;
  pos: Float32Array; // 3n
  pack: Uint8Array; // n
  kind: Uint8Array; // n
  rank: Float32Array; // n, 0..1
  /** global node index of (packIdx, entityIdx) */
  nodeOf: Int32Array[];
  // CSR adjacency over intra-pack edges
  adjStart: Int32Array; // n + 1
  adj: Int32Array; // neighbour node
  adjEdge: Int32Array; // edge index
  // hub arcs, both directions
  nodeArcStart: Int32Array; // n + 1
  nodeArcs: Int32Array; // arc index
  hubArcStart: Int32Array; // hubs + 1
  hubArcs: Int32Array; // arc index
  /** bitmask of packs each hub touches (via its arcs) */
  hubPacks: Uint8Array;
  packs: PackStat[];
  /** top entities per pack, by rank (landmark label + corona candidates) */
  topByPack: number[][];
  /** hubs ordered by reach (packs touched, then arcs) */
  topHubs: number[];
  groups: KindGroup[];
  groupOfKind: number[];
  textualLinks: number; // Σ pack_arcs counts
  /** centre of the sky (mean of the galaxy centres) */
  centre: [number, number, number];
  /** bounding radius of the whole sky around `centre` (galaxy spheres + hub core) */
  radius: number;
  /** centre and radius of the shared-hub core */
  core: [number, number, number];
  coreRadius: number;
  /** world-scale unit: 1 for galaxies ≈ 400 units across their radius; star / hub sizes scale with it */
  unit: number;
  /** universe pack indices in camera-bar order */
  barOrder: number[];
}

const GROUP_LABEL: Record<string, string> = {
  person: "People", place: "Places", object: "Objects", concept: "Ideas", text: "Texts & metres", event: "Events",
  curse: "Curses", boon: "Boons", vow: "Vows", conflict: "Conflicts of duty", prophecy: "Prophecies", bridge: "Shared across texts", other: "Other",
};
const GROUP_ORDER = ["person", "place", "object", "event", "concept", "text", "curse", "boon", "vow", "conflict", "prophecy", "other"];

/** the camera bar: display order + short names of the Sacred Texts (a pack not listed follows, named by its
 *  manifest ui.short or its title) */
export const BAR: { slug: string; label: string }[] = [
  { slug: "mahabharata", label: "Mahābhārata" },
  { slug: "ramayana", label: "Rāmāyaṇa" },
  { slug: "vedas", label: "Vedas" },
  { slug: "bhagavad-gita", label: "Gītā" },
  { slug: "upanishads", label: "Upaniṣads" },
  { slug: "kashmiri-shaivism", label: "Kashmir Śaivism" },
  { slug: "ashtavakra-gita", label: "Aṣṭāvakra" },
  { slug: "devi-mahatmya", label: "Devī Māhātmya" },
  { slug: "yoga-sutras", label: "Yoga Sūtras" },
];

export const TOP_PER_PACK = 28;

export function shortTitle(t: string): string {
  return t.replace(/^The\s+/, "").replace(/\s*\([^)]*\)\s*$/, "");
}

function csr(n: number, pairs: number, keyA: (i: number) => number, val: (i: number) => number) {
  const start = new Int32Array(n + 1);
  for (let i = 0; i < pairs; i++) start[keyA(i) + 1]++;
  for (let i = 0; i < n; i++) start[i + 1] += start[i];
  const fill = start.slice(0, n);
  const out = new Int32Array(pairs);
  for (let i = 0; i < pairs; i++) out[fill[keyA(i)]++] = val(i);
  return { start, out };
}

const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));

export function buildModel(u: Universe): Model {
  const n = u.nodes.length;
  const pos = new Float32Array(n * 3);
  const pack = new Uint8Array(n);
  const kind = new Uint8Array(n);
  const rank = new Float32Array(n);
  const nodeOf = u.packs.map((p) => new Int32Array(p.count).fill(-1));
  for (let i = 0; i < n; i++) {
    const r = u.nodes[i];
    pos[i * 3] = r[0];
    pos[i * 3 + 1] = r[1];
    pos[i * 3 + 2] = r[2];
    pack[i] = r[3];
    kind[i] = r[4];
    rank[i] = clamp(r[5] / 1000, 0, 1);
    const tbl = nodeOf[r[3]];
    if (tbl && r[6] < tbl.length) tbl[r[6]] = i;
  }

  // adjacency (both directions of every intra-pack edge)
  const E = u.edges.length;
  const adjStart = new Int32Array(n + 1);
  for (let e = 0; e < E; e++) {
    adjStart[u.edges[e][0] + 1]++;
    adjStart[u.edges[e][1] + 1]++;
  }
  for (let i = 0; i < n; i++) adjStart[i + 1] += adjStart[i];
  const fill = adjStart.slice(0, n);
  const adj = new Int32Array(E * 2);
  const adjEdge = new Int32Array(E * 2);
  for (let e = 0; e < E; e++) {
    const a = u.edges[e][0], b = u.edges[e][1];
    adj[fill[a]] = b;
    adjEdge[fill[a]++] = e;
    adj[fill[b]] = a;
    adjEdge[fill[b]++] = e;
  }

  const A = u.hub_arcs.length;
  const H = u.hubs.length;
  const byNode = csr(n, A, (i) => u.hub_arcs[i][0], (i) => i);
  const byHub = csr(H, A, (i) => u.hub_arcs[i][1], (i) => i);
  const hubPacks = new Uint8Array(H);
  for (const [node, h] of u.hub_arcs) hubPacks[h] |= 1 << pack[node];

  // ── galaxies: centre + radius (data first, measured otherwise) ─────────────────────────────────────
  const P = u.packs.length;
  const edgesPer = new Array<number>(P).fill(0);
  for (const e of u.edges) edgesPer[pack[e[0]]]++;
  const raw = u.packs.map((p) => {
    const dataR = (p as { radius?: number }).radius;
    let cx = 0, cy = 0, cz = 0;
    if (typeof dataR === "number" && dataR > 0 && p.center) {
      [cx, cy, cz] = p.center;
    } else {
      let c = 0;
      for (let i = p.offset; i < p.offset + p.count; i++) {
        cx += pos[i * 3];
        cy += pos[i * 3 + 1];
        cz += pos[i * 3 + 2];
        c++;
      }
      c = Math.max(1, c);
      cx /= c; cy /= c; cz /= c;
    }
    let r = 1;
    if (typeof dataR === "number" && dataR > 0) r = dataR;
    else {
      for (let i = p.offset; i < p.offset + p.count; i++) {
        r = Math.max(r, Math.hypot(pos[i * 3] - cx, pos[i * 3 + 1] - cy, pos[i * 3 + 2] - cz));
      }
    }
    return { c: [cx, cy, cz] as [number, number, number], r };
  });

  const centre: [number, number, number] = [0, 0, 0];
  for (const g of raw) {
    centre[0] += g.c[0] / Math.max(1, P);
    centre[1] += g.c[1] / Math.max(1, P);
    centre[2] += g.c[2] / Math.max(1, P);
  }
  const radii = raw.map((g) => g.r).sort((a, b) => a - b);
  const medianR = radii.length ? radii[Math.floor(radii.length / 2)] : 400;
  const unit = clamp(medianR / 400, 0.35, 6);

  const packs: PackStat[] = u.packs.map((p, pi) => {
    const { c, r } = raw[pi];
    const dx = c[0] - centre[0], dz = c[2] - centre[2];
    const len = Math.hypot(dx, dz);
    const out: [number, number, number] = len > 1e-6 ? [dx / len, 0, dz / len] : [0, 0, 1];
    const bar = BAR.find((b) => b.slug === p.slug)?.label ?? p.short ?? shortTitle(p.title);
    return {
      entities: p.count,
      edges: edgesPer[pi],
      center: c,
      radius: r,
      out,
      short: shortTitle(p.title),
      bar,
      // additive light piles up: thin out the faint halo of crowded galaxies (1 below 400 stars, ≈ .55 at 1 800, .34 at 6 000)
      starDensity: clamp(Math.pow(400 / Math.max(400, p.count), 0.4), 0.32, 1),
      edgeDensity: clamp(Math.pow(900 / Math.max(900, edgesPer[pi]), 0.65), 0.12, 1),
    };
  });

  // shared-hub core
  const core: [number, number, number] = [0, 0, 0];
  if (H) {
    for (const h of u.hubs) {
      core[0] += h[0] / H;
      core[1] += h[1] / H;
      core[2] += h[2] / H;
    }
  } else {
    core[0] = centre[0];
    core[1] = centre[1];
    core[2] = centre[2];
  }
  let coreRadius = 60 * unit;
  for (const h of u.hubs) coreRadius = Math.max(coreRadius, Math.hypot(h[0] - core[0], h[1] - core[1], h[2] - core[2]));

  let radius = 1;
  for (const g of packs) radius = Math.max(radius, Math.hypot(g.center[0] - centre[0], g.center[1] - centre[1], g.center[2] - centre[2]) + g.radius);
  radius = Math.max(radius, Math.hypot(core[0] - centre[0], core[1] - centre[1], core[2] - centre[2]) + coreRadius);

  const topByPack = u.packs.map((p) => {
    const idx: number[] = [];
    for (let i = p.offset; i < p.offset + p.count; i++) idx.push(i);
    idx.sort((a, b) => rank[b] - rank[a] || a - b);
    return idx.slice(0, TOP_PER_PACK);
  });

  const arcsPerHub = (h: number) => byHub.start[h + 1] - byHub.start[h];
  const topHubs = u.hubs.map((_, i) => i).sort((a, b) => u.hubs[b][3] - u.hubs[a][3] || arcsPerHub(b) - arcsPerHub(a) || a - b);

  // kind groups follow the sliced icon set (iconFor)
  const kindCount = new Array<number>(u.kinds.length).fill(0);
  for (let i = 0; i < n; i++) kindCount[kind[i]]++;
  const gmap = new Map<string, KindGroup>();
  u.kinds.forEach((k, ki) => {
    const key = (iconFor(k) ?? "other") as KindGroup["key"];
    let g = gmap.get(key);
    if (!g) gmap.set(key, (g = { key, label: GROUP_LABEL[key] ?? key, kinds: [], count: 0 }));
    g.kinds.push(ki);
    g.count += kindCount[ki];
  });
  const groups = [...gmap.values()]
    .filter((g) => g.count > 0)
    .sort((a, b) => GROUP_ORDER.indexOf(a.key) - GROUP_ORDER.indexOf(b.key));
  const groupOfKind = u.kinds.map((_, ki) => groups.findIndex((g) => g.kinds.includes(ki)));

  const barOrder = u.packs
    .map((p, i) => [BAR.findIndex((b) => b.slug === p.slug), i] as const)
    .sort((a, b) => (a[0] < 0 ? 99 : a[0]) - (b[0] < 0 ? 99 : b[0]) || a[1] - b[1])
    .map(([, i]) => i);

  return {
    u, n, pos, pack, kind, rank, nodeOf, adjStart, adj, adjEdge,
    nodeArcStart: byNode.start, nodeArcs: byNode.out, hubArcStart: byHub.start, hubArcs: byHub.out, hubPacks,
    packs, topByPack, topHubs, groups, groupOfKind,
    textualLinks: u.pack_arcs.reduce((s, a) => s + a[2], 0),
    centre, radius, core, coreRadius, unit, barOrder,
  };
}

/** pack index (universe.packs order) for an entity id ("mbh:person/bhishma") */
export function packIndexOfId(u: Universe, id: string): number {
  const pid = id.split(":")[0];
  return u.packs.findIndex((p) => p.id === pid);
}

export interface Palette {
  bg: string;
  pack: string[]; // by pack index
  kind: string[]; // by kind index
  gilt: string;
  gilt2: string;
  ivory: string;
  structural: string;
}

/** Resolve the design tokens from an element that carries data-theme="dark" (the obsidian stage). */
export function resolvePalette(el: Element, u: Universe): Palette {
  const cs = getComputedStyle(el);
  const v = (name: string, fb: string) => cs.getPropertyValue(name).trim() || fb;
  const fromVar = (expr: string, fb: string) => {
    const m = /^var\((--[\w-]+)\)$/.exec(expr.trim());
    return m ? v(m[1], fb) : expr;
  };
  return {
    bg: v("--obsidian", "#090807"),
    pack: u.packs.map((p) => v(`--pk-${p.slug}`, "#c9a45c")),
    kind: u.kinds.map((k) => fromVar(kindVar(k), "#9a927f")),
    gilt: v("--gilt", "#c9a45c"),
    gilt2: v("--gilt-2", "#e3c584"),
    ivory: v("--text", "#ece4d1"),
    structural: v("--structural", "#7e8a92"),
  };
}

/** WebGL probe without three (the fallback must not download the 3D chunk) */
export function hasWebGL(): boolean {
  try {
    const c = document.createElement("canvas");
    const gl = (c.getContext("webgl2") || c.getContext("webgl")) as WebGLRenderingContext | null;
    if (!gl) return false;
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return true;
  } catch {
    return false;
  }
}
