// The home mini-cosmos: a hand-projected 3D star field on a plain 2D canvas (no WebGL, no library).
//
//   • one cluster per Sacred Text on a tilted ring (ring order, as in the atlas and the 3D Cosmos); each is a small two-armed disc whose radius and star count
//     are √-scaled by that text's entity count (index.json → packs[].counts.entities)
//   • a golden core at the centre, sized by the hubs the texts share (index.json → bridges.hubs_multi_pack)
//   • gilt arcs between clusters, weighted by bridges.shared_hubs_by_pair + bridges.textual_by_pair, pulsing softly
//   • a faint far dust layer for depth; pointer parallax on fine pointers
//
// Every point comes from a seeded PRNG, so each load draws the same sky. Stars are blitted from radial-gradient
// sprites rendered once to offscreen canvases; everything is additive ("lighter"), so no depth sort is needed.
// The React wrapper (MiniCosmos.tsx) owns the lifecycle: it pauses when off-screen or hidden and draws a single
// static frame under reduced motion.
import { fold, ringPacks } from "../../lib/format";
import type { PackIndexEntry, SiteIndex } from "../../lib/types";
import { shortTitle } from "./words";

const TAU = Math.PI * 2;
const D = 4.2; // camera distance (ring radius = 1)
type RGB = [number, number, number];

// ───────────────────────────────────────────────────────────── deterministic randomness
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function hashStr(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
const gauss = (r: () => number) => Math.sqrt(-2 * Math.log(Math.max(1e-9, r()))) * Math.cos(TAU * r());

// ───────────────────────────────────────────────────────────── colours (read from the .obsidian design tokens)
function parseColor(s: string, fallback: RGB): RGB {
  const v = s.trim();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(v);
  if (hex) {
    const h = hex[1].length === 3 ? hex[1].replace(/./g, (c) => c + c) : hex[1];
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }
  const rgb = /rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/i.exec(v);
  return rgb ? [+rgb[1], +rgb[2], +rgb[3]] : fallback;
}
const mix = (a: RGB, b: RGB, t: number): RGB => [0, 1, 2].map((i) => Math.round(a[i] + (b[i] - a[i]) * t)) as RGB;
const rgba = (c: RGB, a: number) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
const WHITE: RGB = [255, 250, 238];

// ───────────────────────────────────────────────────────────── scene
interface Cluster {
  slug: string;
  label: string;
  rgb: RGB;
  x: number; y: number; z: number; // centre (world; y points down the screen)
  r: number; // radius (world)
  basis: number[]; // e1, e2, normal – local disc → world
  spin: number; // rad/s about its own normal
  phase: number;
}
interface Arc { pts: Float32Array; w: number; phase: number }
interface Scene {
  clusters: Cluster[]; // the Sacred Texts, then the golden core (last)
  n: number;
  lu: Float32Array; lv: Float32Array; lh: Float32Array; // local coordinates
  ci: Uint8Array; // cluster index
  size: Float32Array; // sprite size in CSS px at the reference depth
  alpha: Float32Array;
  tw: Float32Array; // twinkle frequency
  tp: Float32Array; // twinkle phase
  bright: Uint8Array;
  dust: Float32Array; // x, y ∈ [−1.1, 1.1], nearness ∈ [0.2, 1], size, alpha
  arcs: Arc[];
}

function basisFor(rnd: () => number): number[] {
  // disc normal tilted away from the ring axis (y), then any two orthonormal vectors in the disc
  const th = 0.25 + rnd() * 0.75, ph = rnd() * TAU;
  const n = [Math.sin(th) * Math.cos(ph), Math.cos(th), Math.sin(th) * Math.sin(ph)];
  let e1 = [n[1], -n[0], 0];
  const l = Math.hypot(e1[0], e1[1]) || 1;
  e1 = [e1[0] / l, e1[1] / l, 0];
  const e2 = [n[1] * e1[2] - n[2] * e1[1], n[2] * e1[0] - n[0] * e1[2], n[0] * e1[1] - n[1] * e1[0]];
  return [...e1, ...e2, ...n];
}

/** "Vālmīki Rāmāyaṇa" → "Rāmāyaṇa", "Principal Upaniṣads" → "Upaniṣads" (the last word when it is the work's own
 *  IAST name), otherwise the short English title. Used for canvas labels and quick-jump pills. */
export function compactTitle(p: PackIndexEntry): string {
  const s = shortTitle(p);
  const words = s.split(" ");
  const last = words[words.length - 1];
  const head = fold(last).slice(0, 6);
  return words.length > 1 && head.length >= 5 && fold(p.title.iast ?? "").replace(/ /g, "").startsWith(head) ? last : s;
}

function buildScene(idx: SiteIndex, colors: Map<string, RGB>, gold: RGB, budget: number): Scene {
  const packs: PackIndexEntry[] = ringPacks(idx.packs);
  const nmax = Math.max(1, ...packs.map((p) => p.counts.entities));
  const sq = packs.map((p) => Math.sqrt(Math.max(1, p.counts.entities)));
  const sqSum = sq.reduce((a, b) => a + b, 0) || 1;

  const clusters: Cluster[] = packs.map((p, i) => {
    const rnd = mulberry32(hashStr(`cluster:${p.id}`));
    const phi = (i * TAU) / packs.length;
    return {
      slug: p.slug, label: compactTitle(p), rgb: colors.get(p.slug) ?? gold,
      x: Math.cos(phi), y: (rnd() - 0.5) * 0.12, z: Math.sin(phi),
      r: 0.085 + 0.19 * Math.sqrt(p.counts.entities / nmax),
      basis: basisFor(rnd), spin: (rnd() < 0.5 ? -1 : 1) * (0.018 + rnd() * 0.02), phase: rnd() * TAU,
    };
  });
  const hubs = Math.max(1, idx.bridges?.hubs_multi_pack ?? 1);
  const coreRnd = mulberry32(hashStr("core"));
  clusters.push({
    slug: "", label: "", rgb: gold, x: 0, y: 0, z: 0, r: 0.05 + 0.006 * Math.sqrt(hubs),
    basis: basisFor(coreRnd), spin: 0.03, phase: 0,
  });

  const counts = clusters.map((_, k) => (k < packs.length ? Math.max(70, Math.round((budget * sq[k]) / sqSum)) : Math.min(180, Math.max(40, Math.round(Math.sqrt(hubs) * 11)))));
  const n = counts.reduce((a, b) => a + b, 0);
  const s: Scene = {
    clusters, n,
    lu: new Float32Array(n), lv: new Float32Array(n), lh: new Float32Array(n), ci: new Uint8Array(n),
    size: new Float32Array(n), alpha: new Float32Array(n), tw: new Float32Array(n), tp: new Float32Array(n), bright: new Uint8Array(n),
    dust: new Float32Array(0), arcs: [],
  };
  let j = 0;
  clusters.forEach((c, k) => {
    const rnd = mulberry32(hashStr(`stars:${c.slug || "core"}`));
    const core = k === packs.length;
    for (let q = 0; q < counts[k]; q++, j++) {
      let u: number, v: number, h: number;
      if (core) {
        // a soft golden ball
        u = gauss(rnd) * c.r * 0.55; v = gauss(rnd) * c.r * 0.55; h = gauss(rnd) * c.r * 0.45;
      } else if (rnd() < 0.27) {
        // halo
        u = gauss(rnd) * c.r * 0.55; v = gauss(rnd) * c.r * 0.55; h = gauss(rnd) * c.r * 0.38;
      } else {
        // two loosely wound arms
        const rad = c.r * Math.min(1.7, Math.abs(gauss(rnd)) * 0.6);
        const ang = (rnd() < 0.5 ? 0 : Math.PI) + (rad / c.r) * 2.7 + gauss(rnd) * 0.34;
        u = Math.cos(ang) * rad; v = Math.sin(ang) * rad; h = gauss(rnd) * c.r * 0.07;
      }
      const bright = rnd() < (core ? 0.08 : 0.032);
      s.lu[j] = u; s.lv[j] = v; s.lh[j] = h; s.ci[j] = k;
      s.bright[j] = bright ? 1 : 0;
      s.size[j] = bright ? 12 + rnd() * 9 : 3.6 + rnd() * rnd() * 6.5;
      s.alpha[j] = bright ? 0.95 : 0.38 + rnd() * 0.52;
      s.tw[j] = 0.35 + rnd() * 1.4;
      s.tp[j] = rnd() * TAU;
    }
  });

  // far dust: a fixed field behind everything, shifted only by parallax
  const dr = mulberry32(hashStr("dust"));
  const nd = 240;
  s.dust = new Float32Array(nd * 5);
  for (let i = 0; i < nd; i++) {
    const near = 0.2 + dr() * dr() * 0.8;
    s.dust.set([(dr() * 2 - 1) * 1.1, (dr() * 2 - 1) * 1.1, near, 1.6 + near * 2.6, 0.1 + dr() * 0.32], i * 5);
  }

  // bridge arcs: one per pack pair that shares hubs or textual links (log-weighted)
  const kOf = new Map(packs.map((p, k) => [p.id, k]));
  const w = new Map<string, number>();
  for (const [pair, c] of Object.entries(idx.bridges?.shared_hubs_by_pair ?? {})) w.set(pair, (w.get(pair) ?? 0) + c);
  for (const [pair, by] of Object.entries(idx.bridges?.textual_by_pair ?? {})) {
    w.set(pair, (w.get(pair) ?? 0) + Object.values(by).reduce((a, b) => a + b, 0));
  }
  const entries = [...w.entries()].filter(([pair, v]) => {
    const [a, b] = pair.split("~");
    return v > 0 && kOf.has(a) && kOf.has(b);
  });
  const wmax = Math.max(1, ...entries.map(([, v]) => v));
  const ar = mulberry32(hashStr("arcs"));
  for (const [pair, v] of entries.sort(([a], [b]) => (a < b ? -1 : 1))) {
    const [a, b] = pair.split("~").map((x) => kOf.get(x)!);
    const A = clusters[a], B = clusters[b];
    const wn = Math.log1p(v) / Math.log1p(wmax);
    // the bow scales with the chord, so neighbours get a low arch and opposite texts a tall one over the core
    const chord = Math.hypot(A.x - B.x, A.z - B.z);
    const qx = (A.x + B.x) * 0.3, qz = (A.z + B.z) * 0.3, qy = (A.y + B.y) / 2 - (0.2 + 0.26 * wn) * chord;
    const SEG = 26;
    const pts = new Float32Array((SEG + 1) * 3);
    for (let i = 0; i <= SEG; i++) {
      const t = i / SEG, m = 1 - t;
      pts[i * 3] = m * m * A.x + 2 * m * t * qx + t * t * B.x;
      pts[i * 3 + 1] = m * m * A.y + 2 * m * t * qy + t * t * B.y;
      pts[i * 3 + 2] = m * m * A.z + 2 * m * t * qz + t * t * B.z;
    }
    s.arcs.push({ pts, w: wn, phase: ar() * TAU });
  }
  return s;
}

// ───────────────────────────────────────────────────────────── sprites (drawn once)
type Stop = [number, RGB, number];
function sprite(size: number, stops: Stop[]): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const g = c.getContext("2d")!;
  const grad = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  for (const [o, col, a] of stops) grad.addColorStop(o, rgba(col, a));
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  return c;
}
const starSprite = (c: RGB) => sprite(32, [[0, mix(c, WHITE, 0.75), 1], [0.16, mix(c, WHITE, 0.3), 0.9], [0.42, c, 0.22], [1, c, 0]]);
const glowSprite = (c: RGB) => sprite(128, [[0, c, 0.5], [0.3, c, 0.17], [0.65, c, 0.045], [1, c, 0]]);

// ───────────────────────────────────────────────────────────── renderer
export type CosmosVariant = "hero" | "card";
/** An elliptical alpha falloff applied inside the canvas (cheaper than a CSS mask over an animating layer):
 *  alpha a0 at the centre → a1 at r1 → 1 at r2 … r3 → 0 at the ellipse edge (r = 1). Radii are fractions of the
 *  canvas: rx of the width, ry of the height (ryBelow, if set, below the centre), around (cx, cy). */
interface Falloff { cx: number; cy: number; rx: number; ry: number; a0: number; a1: number; r1: number; r2: number; r3: number; ryBelow?: number }
interface Frame { cx: number; cy: number; half: number; pitch: number; speed: number; sizeK: number; labels: boolean; mask: Falloff | null }

export class Cosmos {
  running = false;
  private ctx: CanvasRenderingContext2D;
  private scene: Scene;
  private stars: HTMLCanvasElement[];
  private glows: HTMLCanvasElement[];
  private dustSprite: HTMLCanvasElement;
  private gold: RGB;
  private w = 0;
  private h = 0;
  private dpr = 1;
  private t = 0;
  private last = 0;
  private raf = 0;
  private mx = 0; private my = 0; // pointer target, −0.5 … 0.5
  private px = 0; private py = 0; // eased
  private proj = new Float32Array(0); // per cluster: sx, sy, scale, depth
  private B = new Float32Array(0); // per cluster: camera-space basis (e1, e2, n) + centre
  private xy = new Float32Array(64); // projected arc points (reused)

  constructor(private canvas: HTMLCanvasElement, idx: SiteIndex, private variant: CosmosVariant) {
    const ctx = canvas.getContext("2d", { alpha: true });
    if (!ctx) throw new Error("no 2D canvas context"); // MiniCosmos catches this and leaves the stage dark
    this.ctx = ctx;
    const css = getComputedStyle(canvas);
    this.gold = parseColor(css.getPropertyValue("--gilt-2"), [227, 197, 132]);
    const colors = new Map(idx.packs.map((p) => [p.slug, parseColor(css.getPropertyValue(`--pk-${p.slug}`), this.gold)] as const));
    this.scene = buildScene(idx, colors, this.gold, variant === "hero" ? 1380 : 900);
    this.stars = this.scene.clusters.map((c) => starSprite(c.rgb));
    this.glows = this.scene.clusters.map((c) => glowSprite(c.rgb));
    this.dustSprite = sprite(16, [[0, [255, 246, 228], 0.9], [0.3, [236, 226, 206], 0.35], [1, [236, 226, 206], 0]]);
    this.proj = new Float32Array(this.scene.clusters.length * 4);
    this.B = new Float32Array(this.scene.clusters.length * 12);
  }

  /** match the backing store to the element (DPR capped at 2) */
  /** an element to centre the narrow hero on (the seal), measured on every resize */
  anchor: Element | null = null;
  private ay = -1;

  resize(): void {
    const r = this.canvas.getBoundingClientRect();
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.w = Math.max(1, r.width);
    this.h = Math.max(1, r.height);
    const a = this.anchor?.getBoundingClientRect();
    this.ay = a && a.height ? Math.max(0, Math.min(1, (a.top + a.height / 2 - r.top) / this.h)) : -1;
    const W = Math.round(this.w * this.dpr), H = Math.round(this.h * this.dpr);
    if (this.canvas.width !== W || this.canvas.height !== H) {
      this.canvas.width = W;
      this.canvas.height = H;
    }
  }

  pointer(x: number, y: number): void {
    this.mx = x;
    this.my = y;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.last = performance.now();
    this.raf = requestAnimationFrame(this.tick);
  }
  stop(): void {
    this.running = false;
    cancelAnimationFrame(this.raf);
  }

  private tick = (now: number) => {
    if (!this.running) return;
    this.raf = requestAnimationFrame(this.tick);
    const dt = Math.min(0.05, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    this.t += dt;
    const k = Math.min(1, dt * 2.4);
    this.px += (this.mx - this.px) * k;
    this.py += (this.my - this.py) * k;
    this.draw();
  };

  private frame(): Frame {
    const { w, h } = this;
    if (this.variant === "card") {
      // wide card: the canvas spans the whole card and the sky sits on its right, fading out under the text column;
      // narrow card: the canvas is its own band above the text
      const wide = w > 900;
      return wide
        ? { cx: w * 0.735, cy: h * 0.47, half: Math.min(w * 0.19, h * 0.6), pitch: 0.5, speed: TAU / 150, sizeK: 0.85, labels: true,
            mask: { cx: 0.735, cy: 0.5, rx: 0.4, ry: 1.1, a0: 1, a1: 1, r1: 0.1, r2: 0.2, r3: 0.66 } }
        : { cx: w * 0.5, cy: h * 0.46, half: Math.min(w * 0.36, h * 0.6), pitch: 0.5, speed: TAU / 150, sizeK: 0.8, labels: w > 280,
            mask: { cx: 0.5, cy: 0.5, rx: 0.62, ry: 0.9, a0: 1, a1: 1, r1: 0.1, r2: 0.2, r3: 0.8 } };
    }
    // hero, wide: a broad, shallow ring behind the arch, centred a little above the type block. The falloff keeps it
    // quiet inside the type column and lets it vanish at the edges, where the arch's pillars stand.
    if (w > 900) {
      return {
        cx: w * 0.5, cy: h * 0.43, half: w * 0.31, pitch: 0.3, speed: TAU / 210,
        sizeK: Math.max(0.7, Math.min(1.1, w / 1700)), labels: false,
        mask: { cx: 0.5, cy: 0.5, rx: 0.5, ry: 0.58, a0: 0.28, a1: 0.4, r1: 0.34, r2: 0.64, r3: 0.8 },
      };
    }
    // hero, narrow (no arch; the type fills the width): the ring circles the seal at the top and fades out above the
    // title, so the verse and the figures below stay clean
    const ay = this.ay >= 0 ? this.ay : 0.2;
    return {
      cx: w * 0.5, cy: h * ay, half: w * 0.44, pitch: 0.34, speed: TAU / 210, sizeK: 0.72, labels: false,
      mask: { cx: 0.5, cy: ay, rx: 0.95, ry: Math.min(0.36, 340 / h), ryBelow: 96 / h, a0: 0.55, a1: 0.75, r1: 0.3, r2: 0.5, r3: 0.55 },
    };
  }

  draw(): void {
    const { ctx, scene: sc, dpr } = this;
    const f = this.frame();
    const W = this.canvas.width, H = this.canvas.height;
    const t = this.t;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, W, H);
    ctx.globalCompositeOperation = "lighter";

    const yaw = 0.52 + t * f.speed + this.px * 0.24;
    const pitch = f.pitch + this.py * 0.09;
    const cyw = Math.cos(yaw), syw = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
    const F = (f.half * D) * dpr; // focal length in device px (ring radius 1 → f.half CSS px at depth D)
    const ox = (f.cx - this.px * 18) * dpr, oy = (f.cy - this.py * 12) * dpr;
    // world → camera: yaw about y, then pitch about x
    const cam = (x: number, y: number, z: number, out: number[]) => {
      const X = x * cyw - z * syw, Z1 = x * syw + z * cyw;
      out[0] = X;
      out[1] = y * cp - Z1 * sp;
      out[2] = y * sp + Z1 * cp + D;
    };
    const fade = (depth: number) => 0.42 + 0.58 * Math.min(1, Math.max(0, (D + 1.3 - depth) / 2.6));
    const mk = f.mask;
    const mcx = mk ? mk.cx * W : 0, mcy = mk ? mk.cy * H : 0, irx = mk ? 1 / (mk.rx * W) : 0, iry = mk ? 1 / (mk.ry * H) : 0;
    const iryB = mk ? 1 / ((mk.ryBelow ?? mk.ry) * H) : 0;
    /** falloff at a device-pixel position (1 when there is no mask) */
    const at = (x: number, y: number): number => {
      if (!mk) return 1;
      const dx = (x - mcx) * irx, dy = (y - mcy) * (y > mcy ? iryB : iry);
      const r = Math.sqrt(dx * dx + dy * dy);
      if (r >= 1) return 0;
      if (r < mk.r1) return mk.a0 + (mk.a1 - mk.a0) * (r / mk.r1);
      if (r < mk.r2) return mk.a1 + (1 - mk.a1) * ((r - mk.r1) / (mk.r2 - mk.r1));
      if (r < mk.r3) return 1;
      return 1 - (r - mk.r3) / (1 - mk.r3);
    };

    // far dust (parallax only)
    const dd = sc.dust;
    for (let i = 0; i < dd.length; i += 5) {
      const near = dd[i + 2];
      const x = (dd[i] * 0.5 + 0.5) * W - this.px * 26 * near * dpr;
      const y = (dd[i + 1] * 0.5 + 0.5) * H - this.py * 18 * near * dpr;
      const sz = dd[i + 3] * dpr;
      const a = dd[i + 4] * (0.8 + 0.2 * Math.sin(t * 0.6 + i)) * (mk ? 0.35 + 0.65 * at(x, y) : 1);
      if (a < 0.01) continue;
      ctx.globalAlpha = a;
      ctx.drawImage(this.dustSprite, x - sz / 2, y - sz / 2, sz, sz);
    }

    // per-cluster camera basis (spin about own normal, then yaw + pitch) and projected centre
    const nc = sc.clusters.length;
    const B = this.B;
    const tmp = [0, 0, 0];
    for (let k = 0; k < nc; k++) {
      const c = sc.clusters[k];
      const a = t * c.spin + c.phase, ca = Math.cos(a), sa = Math.sin(a);
      const e = c.basis;
      for (let v = 0; v < 3; v++) {
        // e1' = e1·cos + e2·sin, e2' = −e1·sin + e2·cos, n unchanged
        const ka = v === 0 ? ca : v === 1 ? -sa : 0, kb = v === 0 ? sa : v === 1 ? ca : 0;
        const x = v === 2 ? e[6] : e[0] * ka + e[3] * kb;
        const y = v === 2 ? e[7] : e[1] * ka + e[4] * kb;
        const z = v === 2 ? e[8] : e[2] * ka + e[5] * kb;
        const X = x * cyw - z * syw, Z1 = x * syw + z * cyw;
        B[k * 12 + v * 3] = X;
        B[k * 12 + v * 3 + 1] = y * cp - Z1 * sp;
        B[k * 12 + v * 3 + 2] = y * sp + Z1 * cp;
      }
      cam(c.x, c.y, c.z, tmp);
      B[k * 12 + 9] = tmp[0]; B[k * 12 + 10] = tmp[1]; B[k * 12 + 11] = tmp[2];
      const s = F / tmp[2];
      this.proj[k * 4] = ox + tmp[0] * s;
      this.proj[k * 4 + 1] = oy + tmp[1] * s;
      this.proj[k * 4 + 2] = s;
      this.proj[k * 4 + 3] = tmp[2];
    }

    // nebula glow under each cluster (breathing)
    for (let k = 0; k < nc; k++) {
      const c = sc.clusters[k];
      const s = this.proj[k * 4 + 2], depth = this.proj[k * 4 + 3];
      const core = k === nc - 1;
      const sz = c.r * (core ? 9 : 7) * s;
      ctx.globalAlpha = (core ? 0.55 : 0.46) * fade(depth) * (0.82 + 0.18 * Math.sin(t * 0.45 + c.phase)) * at(this.proj[k * 4], this.proj[k * 4 + 1]);
      ctx.drawImage(this.glows[k], this.proj[k * 4] - sz / 2, this.proj[k * 4 + 1] - sz / 2, sz, sz);
    }

    // bridge arcs (gilt, pulsing) with a spark travelling along the heavier ones
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    const goldK = nc - 1;
    ctx.strokeStyle = rgba(this.gold, 1);
    const xy = this.xy;
    for (const arc of sc.arcs) {
      const p = arc.pts, m = p.length / 3;
      for (let i = 0; i < m; i++) {
        cam(p[i * 3], p[i * 3 + 1], p[i * 3 + 2], tmp);
        const s = F / tmp[2];
        xy[i * 2] = ox + tmp[0] * s;
        xy[i * 2 + 1] = oy + tmp[1] * s;
      }
      const base = (0.09 + 0.34 * arc.w) * (0.58 + 0.42 * Math.sin(t * 0.9 + arc.phase));
      ctx.lineWidth = (0.55 + 1.35 * arc.w) * dpr;
      if (!mk) {
        ctx.globalAlpha = base;
        ctx.beginPath();
        ctx.moveTo(xy[0], xy[1]);
        for (let i = 1; i < m; i++) ctx.lineTo(xy[i * 2], xy[i * 2 + 1]);
        ctx.stroke();
      } else {
        // masked: stroke in short runs of segments, each at the falloff of its midpoint
        const RUN = 3;
        for (let i = 0; i < m - 1; i += RUN) {
          const j = Math.min(m - 1, i + RUN);
          const a = base * at((xy[i * 2] + xy[j * 2]) / 2, (xy[i * 2 + 1] + xy[j * 2 + 1]) / 2);
          if (a < 0.008) continue;
          ctx.globalAlpha = a;
          ctx.beginPath();
          ctx.moveTo(xy[i * 2], xy[i * 2 + 1]);
          for (let q = i + 1; q <= j; q++) ctx.lineTo(xy[q * 2], xy[q * 2 + 1]);
          ctx.stroke();
        }
      }
      if (arc.w > 0.3) {
        const u = (t * (0.05 + 0.05 * arc.w) + arc.phase / TAU) % 1;
        const fi = u * (m - 1), i0 = Math.floor(fi), fr = fi - i0, i1 = Math.min(m - 1, i0 + 1);
        cam(p[i0 * 3] + (p[i1 * 3] - p[i0 * 3]) * fr, p[i0 * 3 + 1] + (p[i1 * 3 + 1] - p[i0 * 3 + 1]) * fr, p[i0 * 3 + 2] + (p[i1 * 3 + 2] - p[i0 * 3 + 2]) * fr, tmp);
        const s = F / tmp[2], sz = (5 + 4 * arc.w) * dpr * f.sizeK * (D / tmp[2]);
        const x = ox + tmp[0] * s, y = oy + tmp[1] * s;
        ctx.globalAlpha = 0.75 * Math.sin(Math.PI * u) * arc.w * at(x, y);
        ctx.drawImage(this.stars[goldK], x - sz / 2, y - sz / 2, sz, sz);
      }
    }

    // stars
    const { lu, lv, lh, ci, size, alpha, tw, tp } = sc;
    const sk = dpr * f.sizeK;
    for (let i = 0; i < sc.n; i++) {
      const o = ci[i] * 12;
      const u = lu[i], v = lv[i], hh = lh[i];
      const X = B[o + 9] + u * B[o] + v * B[o + 3] + hh * B[o + 6];
      const Y = B[o + 10] + u * B[o + 1] + v * B[o + 4] + hh * B[o + 7];
      const Z = B[o + 11] + u * B[o + 2] + v * B[o + 5] + hh * B[o + 8];
      if (Z < 0.4) continue;
      const s = F / Z;
      const x = ox + X * s, y = oy + Y * s;
      const sz = size[i] * sk * (D / Z);
      if (x < -sz || y < -sz || x > W + sz || y > H + sz) continue;
      const a = alpha[i] * fade(Z) * (0.8 + 0.2 * Math.sin(t * tw[i] + tp[i])) * at(x, y);
      if (a < 0.01) continue;
      ctx.globalAlpha = a;
      ctx.drawImage(this.stars[ci[i]], x - sz / 2, y - sz / 2, sz, sz);
    }

    // labels (card variant): the text's short name under its cluster
    if (f.labels) {
      ctx.globalCompositeOperation = "source-over";
      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      const fs = Math.round(15 * dpr);
      ctx.font = `italic 500 ${fs}px "Cormorant Garamond", Garamond, serif`;
      for (let k = 0; k < nc - 1; k++) {
        const c = sc.clusters[k];
        const s = this.proj[k * 4 + 2], depth = this.proj[k * 4 + 3];
        ctx.globalAlpha = 0.35 + 0.6 * fade(depth) ** 2;
        ctx.fillStyle = rgba(mix(c.rgb, WHITE, 0.45), 1);
        const x = this.proj[k * 4], y = Math.min(H - fs - 6 * dpr, this.proj[k * 4 + 1] + c.r * s * 0.9 + 6 * dpr);
        ctx.globalAlpha *= at(x, y);
        ctx.fillText(c.label, x, y);
      }
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
  }
}
