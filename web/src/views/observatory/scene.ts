// The WebGL 3D Cosmos. This is the ONLY module that imports three (and OrbitControls); Stage.tsx reaches it
// solely through `await import("./scene")`, so three lands in its own lazy chunk.
//
// Every entity is a soft radial-glow star: one `Points` with a tiny shader (canvas-generated radial-gradient
// sprite, additive blending, size by rank, exp² fog). The highest-ranked stars and the shared hubs wear a second,
// wider corona; the hubs burn as a golden core with a two-layer glow; each Sacred Text carries a faint nebula.
// Intra-pack edges, sweeping quadratic-Bézier hub arcs and the galaxy-to-galaxy bridge ribbons are additive
// LineSegments. Renders on demand only (controls moving, a tween, auto-orbit or hover), pauses while the tab or
// the canvas is hidden. Labels are a pooled HTML overlay projected after each rendered frame with greedy
// collision culling: one galaxy header above each sphere, landmarks only when zoomed in, crisp labels for
// the hovered / selected star and its neighbourhood. Picking is screen-space (no raycaster over 10k sprites).
import {
  AdditiveBlending, BufferAttribute, BufferGeometry, CanvasTexture, Color, DynamicDrawUsage, FogExp2, LineBasicMaterial,
  LineDashedMaterial, LineSegments, Matrix4, Mesh, MeshBasicMaterial, NormalBlending, PerspectiveCamera, Points, PointsMaterial, Quaternion,
  RingGeometry, Scene, ShaderMaterial, Sprite, SpriteMaterial, Vector3, WebGLRenderer, type Material, type Texture,
} from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { fmt } from "../../lib/format";
import type { Pick, SceneApi, SceneOptions, ViewState } from "./types";

// ── tuning ────────────────────────────────────────────────────────────────────────────────────────────
const DEG = Math.PI / 180;
const FOV_WIDE = 40, FOV_TALL = 54; // vertical FOV: landscape · portrait (a phone needs a wider lens)
const DIM_PACK = 0.075; // flown into a galaxy: the other Sacred Texts
const DIM_SEL = 0.2; // a selection: unrelated stars
const EDGE_A = 0.26, EDGE_A_KIND = 0.18, EDGE_LIT = 0.95;
const EDGE_DIM = 0.08; // a selection: unrelated edges keep ≈ 8 % of their light
const ARC_A = 0.2, ARC_LIT = 1, ARC_DIM = 0.03;
const ARC_SEG = 20, PACK_SEG = 84;
const PATH_SEG = 40; // a Sūtra Path thread: segments per hop
const PATH_DIM = 0.1; // a Sūtra Path flown in 3D: everything off the path keeps ≈ 10 % of its light
const PATH_FLY_MS = 2600;
const FLY_MS = 1150, GALAXY_MS = 1750, ENTRY_MS = 2600, HOVER_MS = 40;
const MAX_NB = 18, MAX_HOVER_NB = 8;
const AUTO_SPEED = 0.42; // ≈ 140 s per orbit
const AUTO_RAMP = 1.8; // seconds to ease into (and back out of) the orbit
const OVERVIEW_EL = 29 * DEG, OVERVIEW_EL_TALL = 62 * DEG, PACK_EL = 19 * DEG;
const HEADER_PAD = 40; // px kept free above the topmost galaxy for its header
const HEADER_NUDGE = [0, -0.3, 0.3, -0.6, 0.6]; // sideways tries (× header width) before a header gives up a slot
const STAR_MIN_PX = 2.2;
const CORONA_TOP = 6; // per galaxy
const CORONA_HUBS = 14;

const rng = (seed: number) => () => {
  seed |= 0;
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const s2l = (c: number) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
const easeInOut = (k: number) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);
const easeOut = (k: number) => 1 - Math.pow(1 - k, 3);
const smooth = (k: number) => k * k * (3 - 2 * k);

/** sRGB triple (0..1) of a CSS colour */
function srgb(css: string, out: Float32Array, o: number) {
  const c = new Color();
  c.setStyle(css, "srgb-linear"); // keep the raw sRGB numbers: no conversion
  out[o] = c.r;
  out[o + 1] = c.g;
  out[o + 2] = c.b;
}

/** white radial-gradient sprite (alpha carries the falloff) */
function glowTexture(size: number, stops: [number, number][]): CanvasTexture {
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const g = c.getContext("2d")!;
  const r = size / 2;
  const grad = g.createRadialGradient(r, r, 0, r, r, r);
  for (const [at, a] of stops) grad.addColorStop(at, `rgba(255,255,255,${a})`);
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  const t = new CanvasTexture(c);
  t.needsUpdate = true;
  return t;
}

// one shader for stars, coronas and hubs: world-size sprites, exp² fog, sub-pixel stars fade instead of vanishing
const GLOW_VS = /* glsl */ `
attribute float aSize;
attribute vec4 aColor;
uniform float uScale;
uniform float uMinPx;
uniform float uMaxPx;
uniform float uFog;
varying vec3 vC;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  float depth = max(1.0, -mv.z);
  float px = aSize * uScale / depth;
  float f = uFog * depth;
  float shrink = uMinPx > 0.0 ? clamp(px / uMinPx, 0.0, 1.0) : 1.0;
  vC = aColor.rgb * aColor.a * exp(-f * f) * shrink;
  gl_PointSize = aSize > 0.0 ? clamp(px, uMinPx, uMaxPx) : 0.0;
  gl_Position = aSize > 0.0 ? projectionMatrix * mv : vec4(2.0, 2.0, 2.0, 1.0);
}`;
const GLOW_FS = /* glsl */ `
uniform sampler2D uTex;
varying vec3 vC;
void main() {
  float a = texture2D(uTex, gl_PointCoord).a;
  if (a < 0.003) discard;
  gl_FragColor = vec4(vC * a, 1.0);
}`;

type LabKind = "pack" | "hub" | "mark" | "sel" | "hover" | "nb" | "nbhub";
interface Lab {
  el: HTMLDivElement;
  t: HTMLSpanElement;
  s: HTMLSpanElement;
  kind: LabKind;
  ref: number;
  x: number; y: number; z: number;
  r: number; // world radius of the glyph (labels sit beside it)
  w: number; h: number;
  pack: number;
  tier: number;
  on: boolean;
  dim: boolean;
  shown: boolean;
  lx: number; ly: number;
  dimShown: boolean;
}

/** some data labels are lowercase ("dharma", "aṣṭāvakra"): capitalise for the path's display labels */
const capFirst = (s: string) => (s ? s[0].toLocaleUpperCase() + s.slice(1) : s);

export function createScene(o: SceneOptions): SceneApi {
  const m = o.model;
  const u = m.u;
  const N = m.n, E = u.edges.length, H = u.hubs.length, A = u.hub_arcs.length, P = u.packs.length;
  const U = m.unit;
  const SKY = Math.max(400, m.radius);
  const FOG = 0.16 / SKY;
  let view: ViewState = o.view;
  let sel: Pick | null = o.selection;
  let hover: Pick | null = null;
  let disposed = false;

  // ── renderer / camera / controls ──────────────────────────────────────────────────────────────────
  const renderer = new WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
  // phones and tablets cap the pixel ratio at 1.75: a crisp sky at a steady 60 fps without heating the device
  const PR = Math.min(window.devicePixelRatio || 1, matchMedia("(pointer: coarse)").matches || innerWidth < 1024 ? 1.75 : 2);
  renderer.setPixelRatio(PR);
  const bgC = new Color(o.palette.bg);
  renderer.setClearColor(bgC, 1);
  const canvas = renderer.domElement;
  canvas.className = "obs-canvas";
  canvas.setAttribute("aria-label", "3D cosmos of every entity in the Sacred Texts. Drag to orbit, scroll to zoom, click a star.");
  canvas.setAttribute("role", "img");
  o.host.appendChild(canvas);
  let maxPoint = 256;
  try {
    const gl = renderer.getContext();
    const range = gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE) as Float32Array | number[] | null;
    if (range && range[1]) maxPoint = range[1];
  } catch { /* keep the default */ }

  const scene = new Scene();
  scene.fog = new FogExp2(bgC.getHex(), FOG);
  const camera = new PerspectiveCamera(FOV_WIDE, 1, Math.max(1, 2 * U), SKY * 40);
  camera.position.set(0, SKY * 0.8, SKY * 3);
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.07;
  controls.rotateSpeed = 0.55;
  controls.zoomSpeed = 0.9;
  controls.panSpeed = 0.7;
  controls.minDistance = 30 * U;
  controls.maxDistance = SKY * 7;
  controls.zoomToCursor = true;
  controls.autoRotateSpeed = 0;

  // ── colours (sRGB floats) ─────────────────────────────────────────────────────────────────────────
  const pal = new Float32Array((P + u.kinds.length + 5) * 3);
  o.palette.pack.forEach((c, i) => srgb(c, pal, i * 3));
  o.palette.kind.forEach((c, i) => srgb(c, pal, (P + i) * 3));
  const GILT = (P + u.kinds.length) * 3, GILT2 = GILT + 3, IVORY = GILT + 6, BG = GILT + 9, HUBLIT = GILT + 12;
  srgb(o.palette.gilt, pal, GILT);
  srgb(o.palette.gilt2, pal, GILT2);
  srgb(o.palette.ivory, pal, IVORY);
  srgb(o.palette.bg, pal, BG);
  for (let c = 0; c < 3; c++) pal[HUBLIT + c] = pal[GILT2 + c] + (pal[IVORY + c] - pal[GILT2 + c]) * 0.45; // a lit hub
  const tmpC = new Float32Array(3);
  /** sRGB of mix(a, b, t) → tmpC */
  const mixS = (a: number, b: number, t: number) => {
    tmpC[0] = pal[a] + (pal[b] - pal[a]) * t;
    tmpC[1] = pal[a + 1] + (pal[b + 1] - pal[a + 1]) * t;
    tmpC[2] = pal[a + 2] + (pal[b + 2] - pal[a + 2]) * t;
  };
  /** linear RGB of mix(a, b, t) → tmpC (built-in line materials expect linear vertex colours) */
  const mixL = (a: number, b: number, t: number) => {
    mixS(a, b, t);
    tmpC[0] = s2l(tmpC[0]);
    tmpC[1] = s2l(tmpC[1]);
    tmpC[2] = s2l(tmpC[2]);
  };

  // ── sprites ───────────────────────────────────────────────────────────────────────────────────────
  const starTex = glowTexture(128, [[0, 1], [0.09, 0.92], [0.18, 0.46], [0.3, 0.17], [0.48, 0.05], [0.7, 0.012], [1, 0]]);
  const haloTex = glowTexture(128, [[0, 0.62], [0.16, 0.34], [0.38, 0.12], [0.62, 0.035], [1, 0]]);
  const uScale = { value: 1 };
  const uFog = { value: FOG };
  const mkGlow = (count: number, tex: Texture, minPx: number, maxPx: number) => {
    const g = new BufferGeometry();
    const p = new Float32Array(Math.max(1, count) * 3);
    const s = new Float32Array(Math.max(1, count));
    const c = new Float32Array(Math.max(1, count) * 4);
    g.setAttribute("position", new BufferAttribute(p, 3));
    g.setAttribute("aSize", new BufferAttribute(s, 1).setUsage(DynamicDrawUsage));
    g.setAttribute("aColor", new BufferAttribute(c, 4).setUsage(DynamicDrawUsage));
    g.setDrawRange(0, count);
    const mat = new ShaderMaterial({
      uniforms: { uTex: { value: tex }, uScale, uFog, uMinPx: { value: minPx * PR }, uMaxPx: { value: Math.min(maxPoint, maxPx * PR) } },
      vertexShader: GLOW_VS, fragmentShader: GLOW_FS,
      transparent: true, depthWrite: false, depthTest: false, blending: AdditiveBlending,
    });
    const pts = new Points(g, mat);
    pts.frustumCulled = false;
    return { g, p, s, c, pts };
  };
  const flagGlow = (L: { g: BufferGeometry }) => {
    L.g.attributes.aSize.needsUpdate = true;
    L.g.attributes.aColor.needsUpdate = true;
  };

  // ── nebulae: a faint pack-tinted haze around each galaxy, and the golden glow of the hub core ─────
  const spriteMat = (css: string, opacity: number) =>
    new SpriteMaterial({ map: haloTex, color: new Color(css), transparent: true, opacity, depthWrite: false, depthTest: false, blending: AdditiveBlending, fog: false });
  const nebulae = m.packs.map((g, p) => {
    const s = new Sprite(spriteMat(o.palette.pack[p], 0.1));
    s.position.set(g.center[0], g.center[1], g.center[2]);
    s.scale.setScalar(g.radius * 2.7);
    s.renderOrder = -2;
    scene.add(s);
    return s;
  });
  // the core's glow is sized by how the hubs actually spread (RMS), not by its outermost hub
  let coreRms = 0;
  for (const h of u.hubs) coreRms += ((h[0] - m.core[0]) ** 2 + (h[1] - m.core[1]) ** 2 + (h[2] - m.core[2]) ** 2) / Math.max(1, H);
  coreRms = Math.max(60 * U, Math.sqrt(coreRms));
  const coreGlow = H ? [
    { s: new Sprite(spriteMat(o.palette.ivory, 0.34)), k: 1.2, a: 0.34 },
    { s: new Sprite(spriteMat(o.palette.gilt2, 0.5)), k: 3, a: 0.5 },
    { s: new Sprite(spriteMat(o.palette.gilt, 0.16)), k: 8, a: 0.16 },
  ] : [];
  for (const c of coreGlow) {
    c.s.position.set(m.core[0], m.core[1], m.core[2]);
    c.s.scale.setScalar(coreRms * c.k);
    c.s.renderOrder = -1;
    scene.add(c.s);
  }

  // ── entities: one glow Points ─────────────────────────────────────────────────────────────────────
  const size = new Float32Array(N);
  for (let i = 0; i < N; i++) size[i] = U * (12 + 50 * Math.pow(m.rank[i], 1.8));
  const stars = mkGlow(N, starTex, STAR_MIN_PX, 150);
  stars.p.set(m.pos.subarray(0, N * 3));
  /** world radius of a star's visible core (labels, rings, picking) */
  const coreR = (i: number) => size[i] * 0.13;

  // coronas: the brightest few stars of every galaxy + the widest-reaching hubs
  const coronaNode: number[] = [];
  m.topByPack.forEach((list) => list.slice(0, CORONA_TOP).forEach((i) => coronaNode.push(i)));
  const coronaHub = m.topHubs.slice(0, Math.min(H, CORONA_HUBS));
  const coronas = mkGlow(coronaNode.length + coronaHub.length, haloTex, 0, 420);
  coronaNode.forEach((i, k) => coronas.p.set(m.pos.subarray(i * 3, i * 3 + 3), k * 3));

  // ── shared hubs: golden stars at the core ─────────────────────────────────────────────────────────
  const hubPos = new Float32Array(H * 3);
  const hubSize = new Float32Array(H);
  for (let h = 0; h < H; h++) {
    hubPos[h * 3] = u.hubs[h][0];
    hubPos[h * 3 + 1] = u.hubs[h][1];
    hubPos[h * 3 + 2] = u.hubs[h][2];
    hubSize[h] = U * (30 + 11 * u.hubs[h][3]);
  }
  const hubStars = mkGlow(H, starTex, STAR_MIN_PX + 0.6, 170);
  hubStars.p.set(hubPos);
  coronaHub.forEach((h, k) => coronas.p.set(hubPos.subarray(h * 3, h * 3 + 3), (coronaNode.length + k) * 3));
  const hubCoreR = (h: number) => hubSize[h] * 0.14;
  const hubDensity = clamp(Math.sqrt(120 / Math.max(120, H)), 0.7, 1); // a crowded core burns a little lower

  // ── line families (additive vertex-alpha LineSegments) ────────────────────────────────────────────
  /** additive light for the sparse gold arcs; plain alpha for the intra-text web, so a few hundred threads
   *  converging on one star settle at the thread colour instead of summing to white */
  const mkLines = (count: number, dashed: boolean, additive: boolean) => {
    const g = new BufferGeometry();
    const p = new Float32Array(Math.max(1, count) * 6);
    const c = new Float32Array(Math.max(1, count) * 8);
    g.setAttribute("position", new BufferAttribute(p, 3));
    g.setAttribute("color", new BufferAttribute(c, 4).setUsage(DynamicDrawUsage));
    g.setDrawRange(0, count * 2);
    const common = { vertexColors: true, transparent: true, depthWrite: false, depthTest: false, blending: additive ? AdditiveBlending : NormalBlending } as const;
    const mt = dashed ? new LineDashedMaterial({ ...common, dashSize: 7 * U, gapSize: 5 * U }) : new LineBasicMaterial(common);
    const l = new LineSegments(g, mt);
    l.frustumCulled = false;
    return { g, p, c, l };
  };

  // intra-pack edges: solid + review-dashed
  const edgeObj = new Uint8Array(E);
  const edgeSlot = new Int32Array(E);
  let nSolid = 0, nDash = 0;
  for (let e = 0; e < E; e++) {
    edgeObj[e] = u.edges[e][2] ? 1 : 0;
    edgeSlot[e] = u.edges[e][2] ? nDash++ : nSolid++;
  }
  const solid = mkLines(nSolid, false, false);
  const dash = mkLines(nDash, true, false);
  for (let e = 0; e < E; e++) {
    const L = edgeObj[e] ? dash : solid;
    const s = edgeSlot[e] * 6;
    const a = u.edges[e][0] * 3, b = u.edges[e][1] * 3;
    L.p[s] = m.pos[a]; L.p[s + 1] = m.pos[a + 1]; L.p[s + 2] = m.pos[a + 2];
    L.p[s + 3] = m.pos[b]; L.p[s + 4] = m.pos[b + 1]; L.p[s + 5] = m.pos[b + 2];
  }
  dash.l.computeLineDistances();

  // hub arcs: sweeping quadratic Béziers from each galaxy's member up and over into its hub
  const bez = (p0: number, p1: number, p2: number, t: number) => (1 - t) * (1 - t) * p0 + 2 * (1 - t) * t * p1 + t * t * p2;
  const arcs = mkLines(A * ARC_SEG, false, true);
  const arcDensity = clamp(Math.sqrt(220 / Math.max(220, A)), 0.4, 1); // hundreds of arcs share one golden budget
  const arcProfile = new Float32Array(ARC_SEG * 2);
  {
    let w = 0;
    for (let k = 0; k < A; k++) {
      const n = u.hub_arcs[k][0] * 3, h = u.hub_arcs[k][1] * 3;
      const ax = m.pos[n], ay = m.pos[n + 1], az = m.pos[n + 2];
      const bx = hubPos[h], by = hubPos[h + 1], bz = hubPos[h + 2];
      const d = Math.hypot(bx - ax, by - ay, bz - az);
      const cx = (ax + bx) / 2, cy = (ay + by) / 2 + d * 0.34, cz = (az + bz) / 2;
      for (let s = 0; s < ARC_SEG; s++) {
        for (const t of [s / ARC_SEG, (s + 1) / ARC_SEG]) {
          arcs.p[w++] = bez(ax, cx, bx, t);
          arcs.p[w++] = bez(ay, cy, by, t);
          arcs.p[w++] = bez(az, cz, bz, t);
        }
      }
    }
    for (let s = 0; s < ARC_SEG * 2; s++) {
      const t = Math.ceil(s / 2) / ARC_SEG;
      arcProfile[s] = (0.35 + 0.65 * t) * smooth(clamp(t / 0.12, 0, 1)); // born in the galaxy, brightest at the hub
    }
  }

  // galaxy ↔ galaxy ribbons: verse-level textual bridges, strands + light by count (no captions)
  const PA = u.pack_arcs.length;
  const maxLinks = Math.max(1, ...u.pack_arcs.map((a) => a[2]));
  const paW = u.pack_arcs.map((a) => 0.16 + 0.5 * (Math.log1p(a[2]) / Math.log1p(maxLinks)));
  const paStrands = u.pack_arcs.map((a) => 1 + Math.round(2 * (Math.log1p(a[2]) / Math.log1p(maxLinks))));
  const paStart: number[] = [];
  let paSegs = 0;
  for (let q2 = 0; q2 < PA; q2++) {
    paStart.push(paSegs);
    paSegs += PACK_SEG * paStrands[q2];
  }
  const parcs = mkLines(paSegs, false, true);
  {
    let w = 0;
    for (let qi = 0; qi < PA; qi++) {
      const [pa, pb] = u.pack_arcs[qi];
      const A0 = m.packs[pa].center, B0 = m.packs[pb].center;
      const d = Math.hypot(B0[0] - A0[0], B0[1] - A0[1], B0[2] - A0[2]);
      const cx = (A0[0] + B0[0]) / 2, cy = (A0[1] + B0[1]) / 2 + d * 0.46, cz = (A0[2] + B0[2]) / 2;
      for (let st = 0; st < paStrands[qi]; st++) {
        const off = (st - (paStrands[qi] - 1) / 2) * 8 * U; // parallel strands read as a ribbon
        for (let s = 0; s < PACK_SEG; s++) {
          for (const t of [s / PACK_SEG, (s + 1) / PACK_SEG]) {
            const lift = Math.sin(Math.PI * t) * off;
            parcs.p[w++] = bez(A0[0], cx, B0[0], t);
            parcs.p[w++] = bez(A0[1], cy + off * 2, B0[1], t) + lift;
            parcs.p[w++] = bez(A0[2], cz, B0[2], t);
          }
        }
      }
    }
  }

  // doctrinal resonances (curated verse ↔ verse readings, pack_arcs col 3): their own higher, softly glowing arc
  // per galaxy pair, three close strands so the light has body
  const RES = u.pack_arcs.map((a, qi) => ({ qi, n: a[3] ?? 0 })).filter((r) => r.n > 0);
  const maxRes = Math.max(1, ...RES.map((r) => r.n));
  const RES_STR = 3;
  const rarcs = mkLines(Math.max(1, RES.length * PACK_SEG * RES_STR), false, true);
  rarcs.g.setDrawRange(0, RES.length * PACK_SEG * RES_STR * 2);
  {
    let w = 0;
    for (const r of RES) {
      const [pa, pb] = u.pack_arcs[r.qi];
      const A0 = m.packs[pa].center, B0 = m.packs[pb].center;
      const d = Math.hypot(B0[0] - A0[0], B0[1] - A0[1], B0[2] - A0[2]);
      const cx = (A0[0] + B0[0]) / 2, cy = (A0[1] + B0[1]) / 2 + d * 0.64, cz = (A0[2] + B0[2]) / 2;
      for (let st = 0; st < RES_STR; st++) {
        const off = (st - 1) * 4 * U;
        for (let sg = 0; sg < PACK_SEG; sg++) {
          for (const t of [sg / PACK_SEG, (sg + 1) / PACK_SEG]) {
            rarcs.p[w++] = bez(A0[0], cx, B0[0], t);
            rarcs.p[w++] = bez(A0[1], cy, B0[1], t) + Math.sin(Math.PI * t) * off;
            rarcs.p[w++] = bez(A0[2], cz, B0[2], t);
          }
        }
      }
    }
  }

  // ── star-dust (seeded, far behind everything) ─────────────────────────────────────────────────────
  const DUST = 2800;
  const dg = new BufferGeometry();
  {
    const sp = new Float32Array(DUST * 3), sc = new Float32Array(DUST * 3);
    const sr = rng(1008);
    for (let i = 0; i < DUST; i++) {
      const uu = sr() * 2 - 1, th = sr() * Math.PI * 2, s = Math.sqrt(1 - uu * uu);
      const r = SKY * (2.4 + 12 * Math.pow(sr(), 0.85));
      sp[i * 3] = s * Math.cos(th) * r;
      sp[i * 3 + 1] = uu * r * 0.8;
      sp[i * 3 + 2] = s * Math.sin(th) * r;
      const g = s2l(0.2 + 0.55 * Math.pow(sr(), 2.4));
      sc[i * 3] = g;
      sc[i * 3 + 1] = g * 0.93;
      sc[i * 3 + 2] = g * 0.8;
    }
    dg.setAttribute("position", new BufferAttribute(sp, 3));
    dg.setAttribute("color", new BufferAttribute(sc, 3));
  }
  const dust = new Points(dg, new PointsMaterial({
    size: 2.6 * PR, sizeAttenuation: false, map: starTex, vertexColors: true, transparent: true, depthWrite: false, depthTest: false,
    blending: AdditiveBlending, fog: false,
  }));
  dust.frustumCulled = false;
  dust.renderOrder = -3;

  scene.add(dust, solid.l, dash.l, parcs.l, rarcs.l, arcs.l, stars.pts, coronas.pts, hubStars.pts);

  // ── a Sūtra Path flown in 3D (setPath): its stars and hubs lit, a gold thread drawn on hop by hop ──────
  let path: Pick[] = [];
  const pathNode = new Uint8Array(N);
  const pathHub = new Uint8Array(H);
  let thread: ReturnType<typeof mkLines> | null = null;
  let threadU: Float32Array = new Float32Array(0); // path parameter 0…1 of every thread vertex
  let threadBase: Float32Array = new Float32Array(0); // a vertex's light at rest (centre strand brightest)
  let pathT0 = 0, pathDur = 1, pathProg = 1;
  const posOf = (q: Pick): [number, number, number] => {
    const src = q.type === "node" ? m.pos : hubPos;
    return [src[q.index * 3], src[q.index * 3 + 1], src[q.index * 3 + 2]];
  };
  function buildThread() {
    if (thread) {
      scene.remove(thread.l);
      thread.g.dispose();
      (thread.l.material as Material).dispose();
      thread = null;
    }
    if (path.length < 2) return;
    const hops = path.length - 1, STR = 3;
    thread = mkLines(hops * PATH_SEG * STR, false, true);
    threadU = new Float32Array(hops * PATH_SEG * STR * 2);
    threadBase = new Float32Array(hops * PATH_SEG * STR * 2);
    let w = 0, v = 0;
    for (let st = 0; st < STR; st++) {
      const off = (st - 1) * 2.6 * U;
      for (let k = 0; k < hops; k++) {
        const [ax, ay, az] = posOf(path[k]);
        const [bx, by, bz] = posOf(path[k + 1]);
        const d = Math.hypot(bx - ax, by - ay, bz - az);
        const cx = (ax + bx) / 2, cy = (ay + by) / 2 + d * 0.3, cz = (az + bz) / 2;
        for (let sg = 0; sg < PATH_SEG; sg++) {
          for (const t of [sg / PATH_SEG, (sg + 1) / PATH_SEG]) {
            thread.p[w++] = bez(ax, cx, bx, t);
            thread.p[w++] = bez(ay, cy, by, t) + Math.sin(Math.PI * t) * off;
            thread.p[w++] = bez(az, cz, bz, t);
            threadU[v] = (k + t) / hops;
            threadBase[v++] = st === 1 ? 1 : 0.34;
          }
        }
      }
    }
    thread.l.renderOrder = 6;
    scene.add(thread.l);
  }
  function paintThread() {
    if (!thread) return;
    mixL(GILT2, IVORY, 0.35);
    const c = thread.c;
    for (let v2 = 0; v2 < threadU.length; v2++) {
      const ahead = pathProg - threadU[v2];
      // drawn so far; the leading edge burns brighter as the thread is spun out
      const a = ahead < 0 ? 0 : threadBase[v2] * (pathProg < 1 && ahead < 0.05 ? 1.6 : 1) * 0.95;
      c[v2 * 4] = tmpC[0];
      c[v2 * 4 + 1] = tmpC[1];
      c[v2 * 4 + 2] = tmpC[2];
      c[v2 * 4 + 3] = a;
    }
    thread.g.attributes.color.needsUpdate = true;
  }
  /** framing of the whole route: its centroid, its spread, the camera swung round it for a sweeping arrival */
  function framePath() {
    let cx = 0, cy = 0, cz = 0;
    for (const q of path) {
      const [x, y, z] = posOf(q);
      cx += x; cy += y; cz += z;
    }
    cx /= path.length; cy /= path.length; cz /= path.length;
    let R = 160 * U;
    for (const q of path) {
      const [x, y, z] = posOf(q);
      const r = q.type === "node" ? coreR(q.index) : hubCoreR(q.index);
      R = Math.max(R, Math.hypot(x - cx, y - cy, z - cz) + r * 6);
    }
    fT.set(cx, cy, cz);
    fD.copy(camera.position).sub(controls.target).normalize().applyAxisAngle(camera.up, o.reducedMotion ? 0 : 0.7);
    fD.y = Math.max(fD.y, 0.32);
    fD.normalize();
    fR = fitDist(R) * 1.12;
  }

  // ── selection / hover reticles (billboarded hairline rings, drawn on top) ─────────────────────────
  const ringGeo = new RingGeometry(1, 1.06, 72);
  const mkRing = (css: string, opacity: number) => {
    const r = new Mesh(ringGeo, new MeshBasicMaterial({ color: new Color(css), transparent: true, opacity, depthTest: false, depthWrite: false, fog: false }));
    r.renderOrder = 10;
    r.visible = false;
    scene.add(r);
    return r;
  };
  const selRing = mkRing(o.palette.gilt2, 0.9);
  const hovRing = mkRing(o.palette.ivory, 0.42);

  // ── state → light ─────────────────────────────────────────────────────────────────────────────────
  const lit = new Uint8Array(N); // 2 = selected, 1 = neighbourhood / counterpart across the canon
  const hubLit = new Uint8Array(H);
  const arcLit = new Uint8Array(A);
  const edgeLit = new Uint8Array(E);

  function computeLit() {
    lit.fill(0);
    hubLit.fill(0);
    arcLit.fill(0);
    edgeLit.fill(0);
    if (!sel) return;
    const lightHub = (h: number, lvl: number) => {
      hubLit[h] = Math.max(hubLit[h], lvl);
      for (let k = m.hubArcStart[h]; k < m.hubArcStart[h + 1]; k++) {
        const a = m.hubArcs[k];
        arcLit[a] = 1;
        const nn = u.hub_arcs[a][0];
        if (!lit[nn]) lit[nn] = 1;
      }
    };
    if (sel.type === "node") {
      const s = sel.index;
      lit[s] = 2;
      for (let k = m.adjStart[s]; k < m.adjStart[s + 1]; k++) {
        if (!lit[m.adj[k]]) lit[m.adj[k]] = 1;
        edgeLit[m.adjEdge[k]] = 1;
      }
      for (let k = m.nodeArcStart[s]; k < m.nodeArcStart[s + 1]; k++) lightHub(u.hub_arcs[m.nodeArcs[k]][1], 1);
      lit[s] = 2;
    } else lightHub(sel.index, 2);
  }

  const baseIdx = new Int32Array(N); // palette offset per node for the colour mode
  function computeBase() {
    for (let i = 0; i < N; i++) baseIdx[i] = view.colorBy === "kind" ? (P + m.kind[i]) * 3 : m.pack[i] * 3;
  }

  /** the light a star gives off at rest: core-to-halo by rank, crowded galaxies' faint halo thinned out */
  const restLight = (i: number) => {
    const r = m.rank[i];
    const dens = m.packs[m.pack[i]].starDensity;
    return (0.27 + 0.6 * Math.pow(r, 0.8)) * (dens + (1 - dens) * r * r);
  };

  function applyColors() {
    const iso = view.isolate;
    const hasSel = sel !== null;
    const hidden = view.hiddenKinds;
    // stars
    for (let i = 0; i < N; i++) {
      const hid = hidden[m.kind[i]] === true;
      const lv = lit[i];
      stars.s[i] = hid ? 0 : size[i] * (lv === 2 ? 1.55 : lv === 1 && hasSel ? 1.12 : 1);
      let f = restLight(i);
      if (iso !== null && m.pack[i] !== iso && !lv) f *= DIM_PACK;
      if (hasSel) f = lv === 2 ? 1.25 : lv ? Math.max(f, 0.75) * 1.1 : f * DIM_SEL;
      // the brightest stars burn toward ivory; the selection toward pale gold
      if (lv === 2) mixS(GILT2, IVORY, 0.55);
      else mixS(baseIdx[i], IVORY, 0.18 * m.rank[i] * m.rank[i] + (lv && hasSel ? 0.16 : 0));
      const c4 = i * 4;
      stars.c[c4] = tmpC[0];
      stars.c[c4 + 1] = tmpC[1];
      stars.c[c4 + 2] = tmpC[2];
      stars.c[c4 + 3] = f;
    }
    flagGlow(stars);
    // hubs
    for (let h = 0; h < H; h++) {
      let f = (u.hubs[h][3] >= 3 ? 1 : 0.78) * hubDensity;
      if (iso !== null && !(m.hubPacks[h] & (1 << iso)) && !hubLit[h]) f *= 0.18;
      if (hasSel && !hubLit[h]) f *= 0.25;
      hubStars.s[h] = hubSize[h] * (hubLit[h] === 2 ? 1.6 : hubLit[h] ? 1.22 : 1);
      mixS(hubLit[h] ? HUBLIT : GILT2, IVORY, 0.08 * u.hubs[h][3]);
      hubStars.c.set([tmpC[0], tmpC[1], tmpC[2], f], h * 4);
    }
    flagGlow(hubStars);
    // coronas follow their star / hub
    coronaNode.forEach((i, k) => {
      const hid = hidden[m.kind[i]] === true;
      coronas.s[k] = hid ? 0 : size[i] * 3.6;
      let f = (0.1 + 0.1 * m.rank[i]) * (0.4 + 0.6 * m.packs[m.pack[i]].starDensity);
      if (iso !== null && m.pack[i] !== iso && !lit[i]) f *= DIM_PACK;
      if (hasSel) f *= lit[i] ? 1.3 : DIM_SEL;
      mixS(baseIdx[i], IVORY, 0.2);
      coronas.c.set([tmpC[0], tmpC[1], tmpC[2], f], k * 4);
    });
    coronaHub.forEach((h, k) => {
      const j = coronaNode.length + k;
      coronas.s[j] = hubSize[h] * 3.2;
      let f = 0.3;
      if (iso !== null && !(m.hubPacks[h] & (1 << iso)) && !hubLit[h]) f *= 0.2;
      if (hasSel) f *= hubLit[h] ? 1.6 : 0.3;
      mixS(GILT2, GILT, 0.3);
      coronas.c.set([tmpC[0], tmpC[1], tmpC[2], f], j * 4);
    });
    flagGlow(coronas);
    // nebulae + the golden core
    nebulae.forEach((s, p) => {
      let a = 0.1;
      if (iso !== null && iso !== p) a *= 0.22;
      if (iso === p) a *= 0.7; // inside it, a breath of colour only
      if (hasSel) a *= 0.45;
      (s.material as SpriteMaterial).opacity = a;
    });
    for (const c of coreGlow) (c.s.material as SpriteMaterial).opacity = c.a * (iso !== null ? 0.45 : 1) * (hasSel && sel?.type !== "hub" ? 0.5 : 1);
    // intra-pack edges
    const kindMode = view.colorBy === "kind";
    for (let e = 0; e < E; e++) {
      const a = u.edges[e][0], b = u.edges[e][1];
      const c = edgeObj[e] ? dash.c : solid.c;
      const o8 = edgeSlot[e] * 8;
      let alpha = 0;
      if (view.edges && !hidden[m.kind[a]] && !hidden[m.kind[b]]) {
        const rest = (kindMode ? EDGE_A_KIND : EDGE_A) * m.packs[m.pack[a]].edgeDensity * (iso !== null && m.pack[a] !== iso ? DIM_PACK : 1);
        alpha = hasSel ? (edgeLit[e] ? EDGE_LIT : rest * EDGE_DIM) : rest;
      }
      if (edgeLit[e]) mixL(GILT2, IVORY, 0.22);
      else if (kindMode) mixL(IVORY, BG, 0.3);
      else mixL(m.pack[a] * 3, IVORY, 0.28);
      c[o8] = c[o8 + 4] = tmpC[0];
      c[o8 + 1] = c[o8 + 5] = tmpC[1];
      c[o8 + 2] = c[o8 + 6] = tmpC[2];
      c[o8 + 3] = c[o8 + 7] = alpha;
    }
    solid.g.attributes.color.needsUpdate = true;
    dash.g.attributes.color.needsUpdate = true;
    // hub arcs
    for (let k = 0; k < A; k++) {
      const node = u.hub_arcs[k][0];
      let alpha = 0;
      if (view.hubArcs && !hidden[m.kind[node]]) {
        const isoF = iso !== null && m.pack[node] !== iso && !arcLit[k] ? DIM_PACK : 1;
        alpha = hasSel ? (arcLit[k] ? ARC_LIT : ARC_DIM * isoF) : ARC_A * arcDensity * isoF;
      }
      if (arcLit[k]) mixL(GILT2, IVORY, 0.2);
      else mixL(GILT, GILT2, 0.25);
      for (let v = 0; v < ARC_SEG * 2; v++) {
        const o4 = (k * ARC_SEG * 2 + v) * 4;
        arcs.c[o4] = tmpC[0];
        arcs.c[o4 + 1] = tmpC[1];
        arcs.c[o4 + 2] = tmpC[2];
        arcs.c[o4 + 3] = alpha * arcProfile[v];
      }
    }
    arcs.g.attributes.color.needsUpdate = true;
    // galaxy ribbons
    mixL(GILT, GILT2, 0.4);
    for (let qi = 0; qi < PA; qi++) {
      const [pa, pb] = u.pack_arcs[qi];
      let alpha = view.bridges ? paW[qi] : 0;
      if (iso !== null && pa !== iso && pb !== iso) alpha *= 0.12;
      if (hasSel) alpha *= 0.3;
      const from = paStart[qi] * 2, to = (paStart[qi] + PACK_SEG * paStrands[qi]) * 2;
      for (let v = from; v < to; v++) {
        const t = ((v - from) % (PACK_SEG * 2)) / (PACK_SEG * 2);
        parcs.c[v * 4] = tmpC[0];
        parcs.c[v * 4 + 1] = tmpC[1];
        parcs.c[v * 4 + 2] = tmpC[2];
        parcs.c[v * 4 + 3] = alpha * Math.pow(Math.sin(Math.PI * t), 0.7);
      }
    }
    parcs.g.attributes.color.needsUpdate = true;
    // doctrinal resonance ribbons
    mixL(GILT2, IVORY, 0.5);
    {
      let v = 0;
      for (const r of RES) {
        const [pa, pb] = u.pack_arcs[r.qi];
        let alpha = view.bridges ? 0.24 + 0.4 * (Math.log1p(r.n) / Math.log1p(maxRes)) : 0;
        if (iso !== null && pa !== iso && pb !== iso) alpha *= 0.12;
        if (hasSel) alpha *= 0.3;
        for (let st = 0; st < RES_STR; st++) {
          const sa = st === 1 ? 1 : 0.4;
          for (let w2 = 0; w2 < PACK_SEG * 2; w2++, v++) {
            const t = w2 / (PACK_SEG * 2);
            rarcs.c[v * 4] = tmpC[0];
            rarcs.c[v * 4 + 1] = tmpC[1];
            rarcs.c[v * 4 + 2] = tmpC[2];
            rarcs.c[v * 4 + 3] = alpha * sa * Math.pow(Math.sin(Math.PI * t), 0.8);
          }
        }
      }
    }
    rarcs.g.attributes.color.needsUpdate = true;
    if (path.length) dimForPath();
  }

  /** a Sūtra Path is shown: the path's stars and hubs burn gold, everything else sinks to ≈ 10 % */
  function dimForPath() {
    for (let i = 0; i < N; i++) {
      if (pathNode[i]) {
        stars.s[i] = size[i] * 1.8;
        mixS(GILT2, IVORY, 0.5);
        stars.c.set([tmpC[0], tmpC[1], tmpC[2], 1.35], i * 4);
      } else stars.c[i * 4 + 3] *= PATH_DIM;
    }
    flagGlow(stars);
    for (let h = 0; h < H; h++) {
      if (pathHub[h]) {
        hubStars.s[h] = hubSize[h] * 1.7;
        mixS(HUBLIT, IVORY, 0.3);
        hubStars.c.set([tmpC[0], tmpC[1], tmpC[2], 1.3], h * 4);
      } else hubStars.c[h * 4 + 3] *= PATH_DIM;
    }
    flagGlow(hubStars);
    coronaNode.forEach((i, k) => { coronas.c[k * 4 + 3] *= pathNode[i] ? 1.4 : PATH_DIM; });
    coronaHub.forEach((h, k) => { coronas.c[(coronaNode.length + k) * 4 + 3] *= pathHub[h] ? 1.4 : PATH_DIM; });
    flagGlow(coronas);
    for (const L of [solid, dash, arcs]) {
      for (let v = 3; v < L.c.length; v += 4) L.c[v] *= PATH_DIM;
      L.g.attributes.color.needsUpdate = true;
    }
    for (const L of [parcs, rarcs]) {
      for (let v = 3; v < L.c.length; v += 4) L.c[v] *= 0.14;
      L.g.attributes.color.needsUpdate = true;
    }
    nebulae.forEach((sp) => { (sp.material as SpriteMaterial).opacity *= 0.35; });
    for (const c of coreGlow) (c.s.material as SpriteMaterial).opacity *= 0.4;
  }

  // ── labels: pooled HTML overlay ───────────────────────────────────────────────────────────────────
  const labels: Lab[] = [];
  const mkLab = (kind: LabKind): Lab => {
    const el = document.createElement("div");
    el.className = `obs-lab is-${kind}`;
    const t = document.createElement("span");
    t.className = "t";
    const s = document.createElement("span");
    s.className = "s";
    el.append(t, s);
    o.labels.appendChild(el);
    const L: Lab = { el, t, s, kind, ref: -1, x: 0, y: 0, z: 0, r: 0, w: 0, h: 0, pack: -1, tier: 0, on: false, dim: false, shown: false, lx: -1, ly: -1, dimShown: false };
    labels.push(L);
    return L;
  };
  const setText = (L: Lab, t: string, s: string) => {
    L.t.textContent = t;
    L.s.textContent = s;
    L.s.style.display = s ? "" : "none";
  };
  const anchorNode = (L: Lab, i: number) => {
    L.ref = i;
    L.x = m.pos[i * 3]; L.y = m.pos[i * 3 + 1]; L.z = m.pos[i * 3 + 2];
    L.r = coreR(i);
    L.pack = m.pack[i];
  };
  const anchorHub = (L: Lab, h: number) => {
    L.ref = h;
    L.x = hubPos[h * 3]; L.y = hubPos[h * 3 + 1]; L.z = hubPos[h * 3 + 2];
    L.r = hubCoreR(h);
    L.pack = -1;
  };
  const kindName = (i: number) => u.kinds[m.kind[i]];
  const hubSub = (h: number) => `shared by ${u.hubs[h][3]} Sacred Texts`;
  // galaxy headers (clickable: fly into that Sacred Text)
  const onHeader = (e: MouseEvent) => {
    const pi = Number((e.currentTarget as HTMLElement).dataset.pack);
    if (Number.isFinite(pi)) o.onGalaxy?.(pi);
  };
  const packLabs = u.packs.map((p, pi) => {
    const L = mkLab("pack");
    setText(L, p.title, `${fmt(m.packs[pi].entities)} people & ideas`);
    const c = m.packs[pi].center;
    L.x = c[0]; L.y = c[1]; L.z = c[2];
    L.r = m.packs[pi].radius;
    L.ref = pi;
    L.pack = pi;
    L.el.dataset.pack = String(pi);
    L.el.style.setProperty("--pk", o.palette.pack[pi]);
    L.el.addEventListener("click", onHeader);
    return L;
  });
  const hubLabs = m.topHubs.slice(0, 10).map((h) => {
    const L = mkLab("hub");
    anchorHub(L, h);
    setText(L, u.hub_labels[h], "");
    return L;
  });
  const markLabs: Lab[] = [];
  m.topByPack.forEach((list) => list.forEach((i, tier) => {
    const L = mkLab("mark");
    anchorNode(L, i);
    L.tier = tier;
    setText(L, u.labels[i], "");
    markLabs.push(L);
  }));
  markLabs.sort((a, b) => a.tier - b.tier || a.ref - b.ref);
  // dynamic pool (selection, hover, neighbourhood)
  const dynPool: Lab[] = [];
  for (let k = 0; k < MAX_NB + 14; k++) dynPool.push(mkLab("nb"));
  let dynUsed = 0;
  const dynMark = new Uint8Array(N);
  let order: Lab[] = [];

  function measure(list: Lab[]) {
    for (const L of list) {
      L.w = L.el.offsetWidth;
      L.h = L.el.offsetHeight;
    }
  }

  function rebuildDynamic() {
    dynMark.fill(0);
    dynUsed = 0;
    const used: Lab[] = [];
    const take = (kind: LabKind) => {
      const L = dynPool[dynUsed++];
      L.kind = kind;
      // keep the live on/dim state so a reassigned label does not flicker
      L.el.className = `obs-lab is-${kind}${L.shown ? " on" : ""}${L.dimShown ? " dim" : ""}`;
      L.el.style.removeProperty("--pk");
      L.on = true;
      L.dim = false;
      used.push(L);
      return L;
    };
    const packShort = (i: number) => m.packs[m.pack[i]].bar;
    if (path.length) {
      const seen = new Set<string>();
      path.forEach((q, k) => {
        const key = `${q.type}:${q.index}`;
        if (seen.has(key) || dynUsed >= dynPool.length) return;
        seen.add(key);
        const L = take(k === 0 || k === path.length - 1 ? "sel" : "nb");
        if (q.type === "node") {
          anchorNode(L, q.index);
          L.r = coreR(q.index) * 1.8;
          setText(L, capFirst(u.labels[q.index]), `${String(k + 1).padStart(2, "0")} · ${packShort(q.index)}`);
          L.el.style.setProperty("--pk", o.palette.pack[m.pack[q.index]]);
          dynMark[q.index] = 1;
        } else {
          anchorHub(L, q.index);
          L.r = hubCoreR(q.index) * 1.7;
          setText(L, u.hub_labels[q.index], `${String(k + 1).padStart(2, "0")} · shared across texts`);
          L.el.style.setProperty("--pk", o.palette.gilt2);
        }
      });
    }
    if (sel?.type === "node") {
      const s = sel.index;
      const L = take("sel");
      anchorNode(L, s);
      L.r = coreR(s) * 1.55;
      setText(L, u.labels[s], `${kindName(s)} · ${packShort(s)}`);
      L.el.style.setProperty("--pk", o.palette.pack[m.pack[s]]);
      dynMark[s] = 1;
    } else if (sel?.type === "hub") {
      const L = take("sel");
      anchorHub(L, sel.index);
      setText(L, u.hub_labels[sel.index], hubSub(sel.index));
      L.el.style.setProperty("--pk", o.palette.gilt2);
    }
    const hoverOther = hover && !(sel && sel.type === hover.type && sel.index === hover.index);
    if (hover && hoverOther) {
      const L = take("hover");
      if (hover.type === "node") {
        anchorNode(L, hover.index);
        setText(L, u.labels[hover.index], `${kindName(hover.index)} · ${packShort(hover.index)}`);
        L.el.style.setProperty("--pk", o.palette.pack[m.pack[hover.index]]);
        dynMark[hover.index] = 1;
      } else {
        anchorHub(L, hover.index);
        setText(L, u.hub_labels[hover.index], hubSub(hover.index));
        L.el.style.setProperty("--pk", o.palette.gilt2);
      }
    }
    const nbOf = (list: number[], max: number, home: number) => {
      list.sort((a, b) => m.rank[b] - m.rank[a] || a - b);
      for (const i of list.slice(0, max)) {
        if (dynUsed >= dynPool.length) break;
        const L = take("nb");
        anchorNode(L, i);
        setText(L, u.labels[i], m.pack[i] !== home ? packShort(i) : "");
        L.el.style.setProperty("--pk", o.palette.pack[m.pack[i]]);
        dynMark[i] = 1;
      }
    };
    if (sel) {
      // neighbourhood: lit entities by rank (counterparts across the canon included), then lit hubs
      const nb: number[] = [];
      for (let i = 0; i < N; i++) if (lit[i] === 1 && !dynMark[i] && !view.hiddenKinds[m.kind[i]]) nb.push(i);
      nbOf(nb, MAX_NB, sel.type === "node" ? m.pack[sel.index] : -1);
      if (sel.type === "node") {
        for (let h = 0; h < H && dynUsed < dynPool.length; h++) {
          if (!hubLit[h]) continue;
          const L = take("nbhub");
          anchorHub(L, h);
          setText(L, u.hub_labels[h], "");
        }
      }
    } else if (hover?.type === "node") {
      // a hovered star names its strongest direct neighbours
      const s = hover.index, nb: number[] = [];
      for (let k = m.adjStart[s]; k < m.adjStart[s + 1]; k++) {
        const j = m.adj[k];
        if (!dynMark[j] && !view.hiddenKinds[m.kind[j]] && !nb.includes(j)) nb.push(j);
      }
      nbOf(nb, MAX_HOVER_NB, m.pack[s]);
    }
    for (let k = dynUsed; k < dynPool.length; k++) {
      dynPool[k].on = false;
      hideLab(dynPool[k]); // out of the layout order from now on: hide it here
    }
    measure(used);
    refreshFlags();
  }

  function refreshFlags() {
    const iso = view.isolate;
    const hasSel = sel !== null || path.length > 0;
    for (const L of packLabs) {
      // the chosen galaxy is already named by the title and the camera bar; studying a star inside it, the
      // other galaxies' names step back entirely
      L.on = iso !== L.ref && !(hasSel && iso !== null);
      L.dim = iso !== null || hasSel;
    }
    for (const L of hubLabs) {
      L.on = !hasSel;
      L.dim = false;
    }
    for (const L of markLabs) {
      L.on = !view.hiddenKinds[m.kind[L.ref]] && (iso === null || L.pack === iso) && !dynMark[L.ref];
      L.dim = hasSel;
    }
    order = [...dynPool.slice(0, dynUsed), ...packLabs, ...hubLabs, ...markLabs];
    requestRender();
  }

  // obstacle rects (HUD, title, camera bar) in label-layer coordinates
  const obst = new Float32Array(16 * 4);
  let nObst = 0;
  let insetTop = 0, insetBottom = 0;
  function relayout() {
    const base = o.labels.getBoundingClientRect();
    nObst = 0;
    let top = 0, bottom = 0;
    for (const { el, inset } of o.obstacles()) {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      if (inset && r.height < base.height * 0.8) {
        if (r.top + r.height / 2 > base.top + base.height / 2) bottom = Math.max(bottom, Math.min(base.height, base.bottom - r.top));
        else top = Math.max(top, Math.min(base.height, r.bottom - base.top));
      }
      if (nObst >= 16) continue;
      obst[nObst * 4] = r.left - base.left - 4;
      obst[nObst * 4 + 1] = r.top - base.top - 4;
      obst[nObst * 4 + 2] = r.width + 8;
      obst[nObst * 4 + 3] = r.height + 8;
      nObst++;
    }
    insetTop = top;
    insetBottom = bottom;
    lensGoal = Math.round((insetBottom - insetTop - HEADER_PAD) / 2);
    requestRender();
  }
  /** shift the principal point so the orbit target sits in the middle of the band the HUD / sheet leaves free;
   *  eased in the frame loop so a sheet sliding up never makes the sky jump */
  let lensY = 0, lensGoal = 0;
  function lens() {
    if (Math.abs(lensY) > 0.25) camera.setViewOffset(W, Hh, 0, lensY, W, Hh);
    else camera.clearViewOffset();
    camera.updateProjectionMatrix();
  }

  const rects = new Float32Array(256 * 4);
  let nRects = 0;
  const v3 = new Vector3();
  const tierN = new Int32Array(P);
  const hits = (x: number, y: number, w: number, h: number) => {
    for (let k = 0; k < nRects; k++) {
      const o4 = k * 4;
      if (x < rects[o4] + rects[o4 + 2] && x + w > rects[o4] && y < rects[o4 + 1] + rects[o4 + 3] && y + h > rects[o4 + 1]) return true;
    }
    return false;
  };
  const hideLab = (L: Lab) => {
    if (L.shown) {
      L.el.classList.remove("on");
      L.shown = false;
    }
  };
  const showLab = (L: Lab, x: number, y: number) => {
    if (!L.shown) {
      L.el.classList.add("on");
      L.shown = true;
    }
    if (L.dim !== L.dimShown) {
      L.el.classList.toggle("dim", L.dim);
      L.dimShown = L.dim;
    }
    if (x !== L.lx || y !== L.ly) {
      L.el.style.transform = `translate3d(${x}px,${y}px,0)`;
      L.lx = x;
      L.ly = y;
    }
    if (nRects < 256) {
      rects[nRects * 4] = x - 3;
      rects[nRects * 4 + 1] = y - 1;
      rects[nRects * 4 + 2] = L.w + 6;
      rects[nRects * 4 + 3] = L.h + 2;
      nRects++;
    }
  };
  const focalPx = () => Hh / 2 / Math.tan((camera.fov * DEG) / 2);

  // per frame: every visible star projected once → each galaxy's on-screen extent (where its header goes) and a
  // coarse occupancy grid of the lit stars (a header never lands on one)
  const CELL = 12;
  let gw = 1, gh = 1;
  let occ = new Uint8Array(1);
  const ext = new Float32Array(P * 4); // minX, minY, maxX, maxY
  const extOk = new Uint8Array(N); // bright enough at rest to count toward its galaxy's extent
  const rest = new Float32Array(N); // resting light per star
  const pvL = new Matrix4();
  function projectStars() {
    gw = Math.max(1, Math.ceil(W / CELL));
    gh = Math.max(1, Math.ceil(Hh / CELL));
    if (occ.length < gw * gh) occ = new Uint8Array(gw * gh);
    else occ.fill(0, 0, gw * gh);
    for (let p = 0; p < P; p++) ext.set([Infinity, Infinity, -Infinity, -Infinity], p * 4);
    camera.updateMatrixWorld();
    pvL.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    const e = pvL.elements;
    const focal = focalPx();
    const mark = (x: number, y: number, z: number, r: number) => {
      const w = e[3] * x + e[7] * y + e[11] * z + e[15];
      if (w <= 1e-3) return -1;
      const nx = (e[0] * x + e[4] * y + e[8] * z + e[12]) / w;
      const ny = (e[1] * x + e[5] * y + e[9] * z + e[13]) / w;
      if (nx < -1.2 || nx > 1.2 || ny < -1.2 || ny > 1.2) return -1;
      sx0 = (nx + 1) * 0.5 * W;
      sy0 = (1 - ny) * 0.5 * Hh;
      return clamp((r * focal) / w, 2, 30);
    };
    let sx0 = 0, sy0 = 0;
    const fill = (rp: number) => {
      const c0 = Math.max(0, Math.floor((sx0 - rp) / CELL)), c1 = Math.min(gw - 1, Math.floor((sx0 + rp) / CELL));
      const r0 = Math.max(0, Math.floor((sy0 - rp) / CELL)), r1 = Math.min(gh - 1, Math.floor((sy0 + rp) / CELL));
      for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) occ[r * gw + c] = 1;
    };
    for (let i = 0; i < N; i++) {
      if (stars.s[i] <= 0) continue;
      const rp = mark(m.pos[i * 3], m.pos[i * 3 + 1], m.pos[i * 3 + 2], coreR(i) * 1.6);
      if (rp < 0) continue;
      if (extOk[i]) {
        const p4 = m.pack[i] * 4;
        if (sx0 < ext[p4]) ext[p4] = sx0;
        if (sy0 - rp < ext[p4 + 1]) ext[p4 + 1] = sy0 - rp;
        if (sx0 > ext[p4 + 2]) ext[p4 + 2] = sx0;
        if (sy0 + rp > ext[p4 + 3]) ext[p4 + 3] = sy0 + rp;
      }
      // occupancy follows a star's resting light (a selection's dimming must not free its slot for a header)
      if (rest[i] >= 0.11 && (view.isolate === null || m.pack[i] === view.isolate || lit[i])) fill(rp);
    }
    for (let h = 0; h < H; h++) {
      const rp = mark(hubPos[h * 3], hubPos[h * 3 + 1], hubPos[h * 3 + 2], hubCoreR(h) * 1.6);
      if (rp >= 0 && hubStars.c[h * 4 + 3] >= 0.11) fill(rp);
    }
  }
  const onStars = (x: number, y: number, w: number, h: number) => {
    const c0 = Math.max(0, Math.floor(x / CELL)), c1 = Math.min(gw - 1, Math.floor((x + w) / CELL));
    const r0 = Math.max(0, Math.floor(y / CELL)), r1 = Math.min(gh - 1, Math.floor((y + h) / CELL));
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) if (occ[r * gw + c]) return true;
    return false;
  };

  let W = 1, Hh = 1;
  function layoutLabels() {
    for (let k = 0; k < nObst * 4; k++) rects[k] = obst[k];
    nRects = nObst;
    const focal = focalPx();
    const cp = camera.position;
    projectStars();
    // landmarks appear only once the camera closes in on a galaxy: none in the full-sky framing (only the
    // headers), more the nearer it gets
    const zoomedIn = view.isolate !== null || camera.position.distanceTo(controls.target) < overviewR * 0.72;
    for (let p = 0; p < P; p++) {
      const c = m.packs[p].center;
      const d = Math.hypot(cp.x - c[0], cp.y - c[1], cp.z - c[2]);
      const near = fitDist(m.packs[p].radius);
      tierN[p] = !zoomedIn ? 0 : d < near * 0.6 ? 28 : d < near * 1.2 ? 14 : d < near * 1.6 ? 6 : 0;
      if (view.isolate !== null && view.isolate !== p) tierN[p] = 0;
    }
    const coreNear = H > 0 && Math.hypot(cp.x - m.core[0], cp.y - m.core[1], cp.z - m.core[2]) < fitDist(m.coreRadius) * 2.4;
    for (let k = 0; k < order.length; k++) {
      const L = order[k];
      if (!L.on || (L.kind === "mark" && L.tier >= tierN[L.pack]) || (L.kind === "hub" && !coreNear)) {
        hideLab(L);
        continue;
      }
      const dx = L.x - cp.x, dy = L.y - cp.y, dz = L.z - cp.z;
      const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (L.kind === "mark" && Math.exp(-(dist * FOG) * (dist * FOG)) < 0.42) {
        hideLab(L); // lost in the fog: not a landmark from here
        continue;
      }
      v3.set(L.x, L.y, L.z).project(camera);
      if (v3.z > 1 || v3.z < -1) {
        hideLab(L);
        continue;
      }
      const sx = (v3.x + 1) * 0.5 * W, sy = (1 - v3.y) * 0.5 * Hh;
      let x: number, y: number;
      if (L.kind === "pack") {
        // a header rides just above its galaxy (the projected extent of its stars; the projected sphere when
        // none is lit), centred on it, and never over a lit star of any galaxy: else just below, else not at all
        if (dist < L.r * 1.1) {
          hideLab(L);
          continue;
        }
        const p4 = L.ref * 4;
        let top: number, bot: number, cx: number;
        if (ext[p4] <= ext[p4 + 2]) {
          top = ext[p4 + 1];
          bot = ext[p4 + 3];
          cx = (ext[p4] + ext[p4 + 2]) / 2;
        } else {
          const rp = (L.r * focal) / Math.sqrt(Math.max(1, dist * dist - L.r * L.r));
          top = sy - rp;
          bot = sy + rp;
          cx = sx;
        }
        // centred above › nudged sideways above › centred below › nudged below › beside it (right, left)
        const free = (xx: number, yy: number) => xx >= 6 && xx + L.w <= W - 6 && yy >= 4 && yy + L.h <= Hh - 4 &&
          !hits(xx, yy, L.w, L.h) && !onStars(xx + 4, yy + 4, L.w - 8, L.h - 8);
        let placed = false;
        for (const yy of [Math.round(top - 8 - L.h), Math.round(bot + 8)]) {
          for (const k of HEADER_NUDGE) {
            const xx = Math.round(clamp(cx - L.w / 2 + k * L.w, 6, W - 6 - L.w));
            if (free(xx, yy)) {
              showLab(L, xx, yy);
              placed = true;
              break;
            }
          }
          if (placed) break;
        }
        if (!placed && ext[p4] <= ext[p4 + 2]) {
          const ym = Math.round((top + bot) / 2 - L.h / 2);
          for (const xx of [Math.round(ext[p4 + 2] + 18), Math.round(ext[p4] - 18 - L.w)]) {
            for (const dy of [0, -0.25, 0.25]) {
              const yy = Math.round(ym + dy * (bot - top));
              if (free(xx, yy)) {
                showLab(L, xx, yy);
                placed = true;
                break;
              }
            }
            if (placed) break;
          }
        }
        if (!placed) hideLab(L);
        continue;
      }
      const rw = L.kind === "sel" || L.kind === "hover" ? Math.max(L.r * 1.9, dist * 0.012) : L.r;
      const rp = (rw * focal) / Math.max(1, dist);
      x = Math.round(sx + rp + 6);
      y = Math.round(sy - L.h / 2);
      if (y < 4 || y + L.h > Hh - 4) {
        hideLab(L);
        continue;
      }
      if (x < 4 || x + L.w > W - 4 || hits(x, y, L.w, L.h)) {
        x = Math.round(sx - rp - 6 - L.w); // try the other side of the star
        if (x < 4 || x + L.w > W - 4 || hits(x, y, L.w, L.h)) {
          hideLab(L);
          continue;
        }
      }
      showLab(L, x, y);
    }
  }

  // ── camera framing / tweens ───────────────────────────────────────────────────────────────────────
  const band = () => clamp((Hh - insetTop - insetBottom - HEADER_PAD) / Hh, 0.35, 1);
  function fitDist(R: number) {
    const t = Math.tan((camera.fov * DEG) / 2);
    const vf = Math.atan(t * band()); // vertical room left by the HUD
    const hf = Math.atan(t * camera.aspect);
    return R / Math.sin(Math.min(vf, hf));
  }
  // exact frustum fit of a set of spheres (galaxies + hub core): binary search on distance along fD
  const fitS = new Float32Array((P + 1) * 4);
  m.packs.forEach((st, p) => fitS.set([st.center[0], st.center[1], st.center[2], st.radius], p * 4));
  fitS.set([m.core[0], m.core[1], m.core[2], m.coreRadius + 20 * U], P * 4);
  const bF = new Vector3(), bR = new Vector3(), bU = new Vector3(), bC = new Vector3();
  function fitSpheres(idx: number[], margin: number, recentre = false) {
    const t = Math.tan((camera.fov * DEG) / 2);
    const tv = t * band(), th = t * camera.aspect;
    const kv = Math.sqrt(1 + tv * tv), kh = Math.sqrt(1 + th * th);
    bF.copy(fD).negate();
    bR.crossVectors(bF, camera.up).normalize();
    bU.crossVectors(bR, bF);
    const fits = (d: number) => {
      for (const s of idx) {
        const r = fitS[s * 4 + 3] * margin;
        bC.set(fitS[s * 4], fitS[s * 4 + 1], fitS[s * 4 + 2]).sub(fT).addScaledVector(fD, -d);
        const z = bC.dot(bF), x = bC.dot(bR), y = bC.dot(bU);
        if (z <= r || z * th - Math.abs(x) < r * kh || z * tv - Math.abs(y) < r * kv) return false;
      }
      return true;
    };
    const search = () => {
      let lo = 10 * U, hi = SKY * 40;
      for (let k = 0; k < 36; k++) {
        const mid = (lo + hi) / 2;
        if (fits(mid)) hi = mid;
        else lo = mid;
      }
      return hi;
    };
    let d = search();
    // the ring is lopsided on screen (the near galaxy hangs low and large): slide the target straight up / down
    // until the projected spheres sit centred in the band, then fit again. World-vertical only, so the orbit axis
    // still runs through the middle of the sky.
    for (let it = 0; recentre && it < 3; it++) {
      let y0 = Infinity, y1 = -Infinity;
      for (const s of idx) {
        const r = fitS[s * 4 + 3] * margin;
        bC.set(fitS[s * 4], fitS[s * 4 + 1], fitS[s * 4 + 2]).sub(fT).addScaledVector(fD, -d);
        const z = bC.dot(bF), y = bC.dot(bU);
        if (z <= r) continue;
        y0 = Math.min(y0, (y - r * kv) / z);
        y1 = Math.max(y1, (y + r * kv) / z);
      }
      if (!Number.isFinite(y0)) break;
      fT.y += (((y0 + y1) / 2) * d) / Math.max(0.3, bU.y);
      d = search();
    }
    return d;
  }
  const ALL = [...Array(P + (H ? 1 : 0)).keys()];
  let overviewR = Infinity; // camera distance of the full-sky framing (landmarks stay hidden at it)
  const fT = new Vector3(), fD = new Vector3();
  let fR = 1;
  /** framing for the current state → fT (target), fD (unit offset direction), fR (distance) */
  function frameFor(p: Pick | null, keepDir: boolean) {
    if (p?.type === "node") {
      const s = p.index;
      fT.set(m.pos[s * 3], m.pos[s * 3 + 1], m.pos[s * 3 + 2]);
      let R = 110 * U;
      for (let k = m.adjStart[s]; k < m.adjStart[s + 1]; k++) {
        const b = m.adj[k] * 3;
        R = Math.max(R, Math.hypot(m.pos[b] - fT.x, m.pos[b + 1] - fT.y, m.pos[b + 2] - fT.z));
      }
      const gR = m.packs[m.pack[s]].radius;
      fR = clamp(fitDist(Math.min(R, gR * 0.8)) * 1.15, 260 * U, fitDist(gR) * 1.1);
      if (keepDir) fD.copy(camera.position).sub(controls.target).normalize();
      else packDir(m.pack[s]);
      return;
    }
    if (p?.type === "hub") {
      const h = p.index;
      fT.set(hubPos[h * 3], hubPos[h * 3 + 1], hubPos[h * 3 + 2]);
      let R = 300 * U;
      for (let k = m.hubArcStart[h]; k < m.hubArcStart[h + 1]; k++) {
        const b = u.hub_arcs[m.hubArcs[k]][0] * 3;
        R = Math.max(R, Math.hypot(m.pos[b] - fT.x, m.pos[b + 1] - fT.y, m.pos[b + 2] - fT.z));
      }
      fR = fitDist(R) * 0.8;
      if (keepDir) fD.copy(camera.position).sub(controls.target).normalize();
      else fD.set(0, Math.sin(overviewEl()), Math.cos(overviewEl()));
      return;
    }
    if (view.isolate !== null) {
      const st = m.packs[view.isolate];
      fT.set(st.center[0], st.center[1], st.center[2]);
      packDir(view.isolate);
      fR = fitSpheres([view.isolate], camera.aspect < 0.8 ? 1.1 : 1.04);
      return;
    }
    fT.set(m.centre[0], m.centre[1], m.centre[2]);
    const el = overviewEl();
    fD.set(0, Math.sin(el), Math.cos(el));
    fR = fitSpheres(ALL, camera.aspect < 0.8 ? 1.16 : 1.03, true); // a phone gets a generous margin round the ring
    overviewR = fR;
  }
  /** portrait screens look down more steeply: the ring of galaxies opens into the tall frame like a maṇḍala */
  const overviewEl = () => (camera.aspect < 0.8 ? OVERVIEW_EL_TALL : OVERVIEW_EL);
  function packDir(p: number) {
    const out = m.packs[p].out;
    const el = camera.aspect < 0.8 ? PACK_EL * 1.6 : PACK_EL;
    fD.set(out[0] * Math.cos(el), Math.sin(el), out[2] * Math.cos(el));
  }

  const tw = {
    on: false, t0: 0, dur: 1, entry: false,
    ta: new Vector3(), tb: new Vector3(), da: new Vector3(), qab: new Quaternion(), ra: 1, rb: 1,
  };
  /** far out in the dust, swung round and above the current framing (fT / fD / fR are left set for flyTo) */
  function placeFar() {
    frameFor(sel, false);
    controls.target.copy(fT);
    dT.copy(fD).applyAxisAngle(camera.up, 1.15);
    dT.y = Math.max(dT.y, 0) + 0.9;
    dT.normalize();
    camera.position.copy(fT).addScaledVector(dT, fR * 3.4);
    controls.update();
  }
  const qT = new Quaternion();
  const dT = new Vector3();
  function flyTo(ms: number, entry = false) {
    tw.ta.copy(controls.target);
    tw.da.copy(camera.position).sub(controls.target);
    tw.ra = Math.max(1, tw.da.length());
    tw.da.normalize();
    tw.tb.copy(fT);
    tw.qab.setFromUnitVectors(tw.da, fD);
    tw.rb = fR;
    tw.t0 = performance.now();
    tw.dur = o.reducedMotion ? 1 : ms;
    tw.entry = entry;
    tw.on = true;
    requestRender();
  }
  function stepTween(now: number) {
    const k = clamp((now - tw.t0) / tw.dur, 0, 1);
    const e = tw.entry ? easeOut(k) : easeInOut(k);
    controls.target.lerpVectors(tw.ta, tw.tb, e);
    qT.identity().slerp(tw.qab, e);
    dT.copy(tw.da).applyQuaternion(qT);
    camera.position.copy(controls.target).addScaledVector(dT, tw.ra * Math.pow(tw.rb / tw.ra, e));
    if (k >= 1) tw.on = false;
  }

  // ── picking: screen-space over every star (sprites have no geometry to raycast) ────────────────────
  const pv = new Matrix4();
  const pickableNode = (i: number) =>
    !view.hiddenKinds[m.kind[i]] && (view.isolate === null || m.pack[i] === view.isolate || lit[i] > 0);
  const pickableHub = (h: number) => view.isolate === null || (m.hubPacks[h] & (1 << view.isolate)) !== 0 || hubLit[h] > 0;
  function pickAt(cx: number, cy: number, touch: boolean): Pick | null {
    camera.updateMatrixWorld();
    pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    const e = pv.elements;
    const focal = focalPx();
    const slack = touch ? 20 : 7;
    let best: Pick | null = null;
    let bestScore = Infinity;
    const test = (x: number, y: number, z: number, r: number) => {
      const w = e[3] * x + e[7] * y + e[11] * z + e[15];
      if (w <= 1e-3) return Infinity;
      const nx = (e[0] * x + e[4] * y + e[8] * z + e[12]) / w;
      const ny = (e[1] * x + e[5] * y + e[9] * z + e[13]) / w;
      if (nx < -1.05 || nx > 1.05 || ny < -1.05 || ny > 1.05) return Infinity;
      const sx = (nx + 1) * 0.5 * W, sy = (1 - ny) * 0.5 * Hh;
      const d = Math.hypot(sx - cx, sy - cy);
      const rp = Math.max(3, (r * focal) / w);
      return d <= rp + slack ? d - rp : Infinity;
    };
    for (let i = 0; i < N; i++) {
      if (!pickableNode(i)) continue;
      const s = test(m.pos[i * 3], m.pos[i * 3 + 1], m.pos[i * 3 + 2], coreR(i) * (lit[i] === 2 ? 1.55 : 1));
      if (s < bestScore) {
        bestScore = s;
        best = { type: "node", index: i };
      }
    }
    for (let h = 0; h < H; h++) {
      if (!pickableHub(h)) continue;
      const s = test(hubPos[h * 3], hubPos[h * 3 + 1], hubPos[h * 3 + 2], hubCoreR(h));
      if (s < bestScore) {
        bestScore = s;
        best = { type: "hub", index: h };
      }
    }
    return best;
  }

  // ── render on demand ──────────────────────────────────────────────────────────────────────────────
  let raf = 0;
  let last = 0;
  let hoverDirty = false, hoverAt = 0, mx = 0, my = 0;
  let settle = 0;
  let onScreen = true;
  let orbit = false, orbitK = 0; // the cinematic orbit eases in and out (orbitK 0..1)
  const lastCam = new Vector3();
  function requestRender() {
    if (!raf && !disposed && !document.hidden && onScreen) raf = requestAnimationFrame(frame);
  }
  const placeRing = (ring: Mesh, p: Pick | null) => {
    if (!p) {
      ring.visible = false;
      return;
    }
    const i3 = p.index * 3;
    const src = p.type === "node" ? m.pos : hubPos;
    ring.position.set(src[i3], src[i3 + 1], src[i3 + 2]);
    const r = p.type === "node" ? coreR(p.index) * (lit[p.index] === 2 ? 1.55 : 1) : hubCoreR(p.index) * 1.6;
    const d = ring.position.distanceTo(camera.position);
    ring.scale.setScalar(Math.max(r * 2.6, d * 0.013));
    ring.quaternion.copy(camera.quaternion);
    ring.visible = true;
  };
  function frame(now: number) {
    raf = 0;
    if (disposed || document.hidden || !onScreen) return;
    const dt = last ? Math.min(0.1, (now - last) / 1000) : 1 / 60;
    last = now;
    let more = false;
    if (tw.on) {
      stepTween(now);
      more = true;
    }
    if (pathProg < 1 && thread) {
      pathProg = clamp((now - pathT0) / pathDur, 0, 1);
      paintThread();
      more = true;
    }
    // orbit: ease in when switched on, hold back during a flight, ease back in afterwards
    const want = orbit && !tw.on ? 1 : 0;
    if (orbitK !== want) {
      orbitK = want ? Math.min(1, orbitK + dt / AUTO_RAMP) : Math.max(0, orbitK - dt / (AUTO_RAMP * 0.35));
    }
    controls.autoRotate = orbitK > 0;
    controls.autoRotateSpeed = AUTO_SPEED * smooth(orbitK);
    if (orbit || orbitK > 0) more = true;
    if (lensY !== lensGoal) {
      lensY = Math.abs(lensGoal - lensY) < 0.5 ? lensGoal : lensY + (lensGoal - lensY) * Math.min(1, dt * 9);
      lens();
      more = true;
    }
    if (controls.update(dt)) {
      // OrbitControls' damping tail is sub-pixel long before it reaches its own epsilon: stop at ~0.03 px
      const eps = camera.position.distanceTo(controls.target) * 2e-5;
      settle = lastCam.distanceToSquared(camera.position) > eps * eps ? 0 : settle + 1;
      lastCam.copy(camera.position);
      if (settle < 3) more = true;
    }
    if (hoverDirty) {
      if (now - hoverAt >= HOVER_MS) {
        hoverDirty = false;
        hoverAt = now;
        const p = pickAt(mx, my, false);
        if (p?.type !== hover?.type || p?.index !== hover?.index) {
          hover = p;
          canvas.style.cursor = p ? "pointer" : "";
          rebuildDynamic();
        }
      } else more = true;
    }
    placeRing(selRing, sel);
    placeRing(hovRing, hover && !(sel && sel.type === hover.type && sel.index === hover.index) ? hover : null);
    renderer.render(scene, camera);
    layoutLabels();
    if (more) requestRender();
    else last = 0;
  }

  // ── input ─────────────────────────────────────────────────────────────────────────────────────────
  let down: { x: number; y: number; t: number; id: number } | null = null;
  const local = (e: PointerEvent) => {
    const r = canvas.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top] as const;
  };
  const onDown = (e: PointerEvent) => {
    const [x, y] = local(e);
    down = { x, y, t: performance.now(), id: e.pointerId };
  };
  const onUp = (e: PointerEvent) => {
    if (!down || down.id !== e.pointerId) return;
    const [x, y] = local(e);
    const moved = Math.hypot(x - down.x, y - down.y);
    const quick = performance.now() - down.t < 650;
    down = null;
    if (moved < 6 && quick && e.button === 0) o.onPick(pickAt(x, y, e.pointerType !== "mouse"));
  };
  const onMove = (e: PointerEvent) => {
    if (e.pointerType === "touch" || down) return;
    [mx, my] = local(e);
    hoverDirty = true;
    requestRender();
  };
  const onLeave = () => {
    hoverDirty = false;
    if (hover) {
      hover = null;
      canvas.style.cursor = "";
      rebuildDynamic();
    }
  };
  canvas.addEventListener("pointerdown", onDown);
  canvas.addEventListener("pointerup", onUp);
  canvas.addEventListener("pointermove", onMove);
  canvas.addEventListener("pointerleave", onLeave);
  const onStart = () => {
    tw.on = false; // the hand always wins over a tween
    if (orbit) {
      orbit = false; // and over the orbit: it yields at once (the damping tail glides it to rest)
      orbitK = 0;
      controls.autoRotate = false;
      o.onAutoOrbitStop();
    }
  };
  controls.addEventListener("start", onStart);
  controls.addEventListener("change", requestRender);
  const onVis = () => {
    if (document.hidden) {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      last = 0;
    } else requestRender();
  };
  document.addEventListener("visibilitychange", onVis);
  // pause while the canvas is scrolled away / its tab panel is hidden
  const io = typeof IntersectionObserver !== "undefined" ? new IntersectionObserver((ents) => {
    const vis = ents.some((en) => en.isIntersecting);
    if (vis === onScreen) return;
    onScreen = vis;
    if (!vis) {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      last = 0;
    } else requestRender();
  }) : null;
  io?.observe(o.host);
  const onLost = (e: Event) => e.preventDefault();
  canvas.addEventListener("webglcontextlost", onLost);
  canvas.addEventListener("webglcontextrestored", requestRender);

  function resize() {
    const r = o.host.getBoundingClientRect();
    W = Math.max(1, Math.round(r.width));
    Hh = Math.max(1, Math.round(r.height));
    renderer.setSize(W, Hh, false);
    camera.aspect = W / Hh;
    // landscape keeps a calm 40° lens; a portrait phone opens it so the ring of galaxies still breathes
    const k = clamp((1.15 - camera.aspect) / 0.6, 0, 1);
    camera.fov = FOV_WIDE + (FOV_TALL - FOV_WIDE) * k;
    uScale.value = (Hh * PR) / (2 * Math.tan((camera.fov * DEG) / 2));
    lens();
    relayout();
  }
  const ro = new ResizeObserver(resize);
  ro.observe(o.host);
  resize();

  // ── initial state ─────────────────────────────────────────────────────────────────────────────────
  for (let i = 0; i < N; i++) {
    rest[i] = restLight(i);
    extOk[i] = rest[i] >= 0.06 ? 1 : 0; // the faint halo belongs to the galaxy too
  }
  computeBase();
  computeLit();
  applyColors();
  measure(labels);
  rebuildDynamic();
  placeFar(); // parked in deep space until entry() glides in
  document.fonts?.ready.then(() => {
    if (disposed) return;
    measure(labels);
    requestRender();
  });

  return {
    setView(v, fly) {
      const isoChanged = v.isolate !== view.isolate;
      const colorChanged = v.colorBy !== view.colorBy;
      view = v;
      if (colorChanged) computeBase();
      applyColors();
      rebuildDynamic();
      if (fly && isoChanged) {
        frameFor(null, false);
        flyTo(GALAXY_MS);
      }
      requestRender();
    },
    select(p, fly) {
      const same = p?.type === sel?.type && p?.index === sel?.index;
      sel = p;
      computeLit();
      applyColors();
      rebuildDynamic();
      if (fly && p && !same) {
        frameFor(p, true);
        flyTo(FLY_MS);
      }
      requestRender();
    },
    setPath(nodes, fly) {
      path = nodes ? nodes.slice() : [];
      pathNode.fill(0);
      pathHub.fill(0);
      for (const q of path) (q.type === "node" ? pathNode : pathHub)[q.index] = 1;
      buildThread();
      pathT0 = performance.now() + (o.reducedMotion ? 0 : 600);
      pathDur = o.reducedMotion ? 1 : 900 + 380 * Math.max(1, path.length - 1);
      pathProg = path.length >= 2 ? (o.reducedMotion ? 1 : 0) : 1;
      paintThread();
      applyColors();
      rebuildDynamic();
      if (fly && path.length) {
        framePath();
        flyTo(PATH_FLY_MS);
      } else if (fly) {
        frameFor(sel, false);
        flyTo(GALAXY_MS);
      }
      requestRender();
    },
    setAutoOrbit(on) {
      orbit = on && !o.reducedMotion;
      requestRender();
    },
    fit() {
      frameFor(null, false);
      flyTo(GALAXY_MS);
    },
    entry() {
      placeFar();
      flyTo(ENTRY_MS, true);
    },
    relayout,
    dispose() {
      disposed = true;
      if (raf) cancelAnimationFrame(raf);
      ro.disconnect();
      io?.disconnect();
      document.removeEventListener("visibilitychange", onVis);
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointerup", onUp);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerleave", onLeave);
      canvas.removeEventListener("webglcontextlost", onLost);
      canvas.removeEventListener("webglcontextrestored", requestRender);
      controls.removeEventListener("start", onStart);
      controls.removeEventListener("change", requestRender);
      controls.dispose();
      const mats = new Set<Material>();
      scene.traverse((ob) => {
        const obj = ob as unknown as { geometry?: BufferGeometry; material?: Material | Material[] };
        obj.geometry?.dispose();
        if (Array.isArray(obj.material)) obj.material.forEach((mm) => mats.add(mm));
        else if (obj.material) mats.add(obj.material);
      });
      mats.forEach((mm) => mm.dispose());
      starTex.dispose();
      haloTex.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
      for (const L of packLabs) L.el.removeEventListener("click", onHeader);
      for (const L of labels) L.el.remove();
      labels.length = 0;
    },
  };
}
