// Viśvarūpa — the home (route #/), top to bottom:
//   1. the cinematic opening with its live canvas mini-cosmos (home/Hero, home/MiniCosmos)
//   2. a glimpse of the 3D Cosmos with quick-jump pills (home/Glimpse)
//   3. the Sacred Texts as illustrated bookplates (home/Gallery)
//   4. the Unified Cross-Text Atlas: the interactive radial bridge map (below, in this file)
//   5. Voices of the Canon: eight medallions with verbatim quotations from the data (home/Voices)
//
// The atlas: one plate per Sacred Text on a wide ellipse (RING_ORDER, clockwise from the top; any number of texts –
// plates shrink only when neighbours would touch), the shared hubs on concentric elliptical kind-rings inside
// (concept · person · place; text hubs at the centre). The Gītārthasaṅgraha corridor runs through the centre from
// Trika to the Gītā wherever their plates stand, and the rings leave a gap where it crosses them. Each hub sits on
// the side of the Sacred Texts it joins (the barycentre of its plates, projected onto its ring), neighbours are
// spaced by a 1-D least-squares dodge, and labels are horizontal and placed greedily (outward first, then the
// other sides) against every plate, dot, bridge label and already placed label: a label that cannot be placed
// cleanly is not drawn and appears on hover instead, and at most MAX_LABELS are ever drawn at rest.
// Every coordinate is computed from the data deterministically — no simulation, no physics, no randomness.
import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { PackArt } from "../components/Asset";
import { EntityChip, Loading, LocusBadge, Pill } from "../components/Bits";
import { cmp, entityTable, loadHubs, loadIndex, loadTextual, prettyId, readRoute, sortKey, unitOf } from "../lib/data";
import { fmt, humanPred, kindNoun, kindVar, orderPacks, packColor, ringPacks } from "../lib/format";
import { DrawRule, Reveal, reducedMotion } from "../lib/motion";
import { href, replaceQuietly, type Route } from "../lib/router";
import { conceptRoute } from "../lib/concepts";
import { useUI } from "../lib/store";
import type { BridgesSummary, Hub, PackIndexEntry, SiteIndex, TextualLink } from "../lib/types";
import Gallery from "./home/Gallery";
import Glimpse from "./home/Glimpse";
import Hero from "./home/Hero";
import StartHere from "./home/StartHere";
import Trails from "./home/Trails";
import Voices from "./home/Voices";
import { shortTitle, spell, spellCap } from "./home/words";
import "./cosmic.css";

// ───────────────────────────────────────────────────────────── geometry (viewBox units)
type P = [number, number];
type Box = [number, number, number, number]; // x0, y0, x1, y1
const W = 1400, H = 1000, CX = 700, CY = 500;
const PW0 = 248, PH0 = 178; // full plate size (scaled down only when the ring is too crowded)
const EDGE = 14; // outer margin: every plate sits fully inside the canvas
const PLATE_GAP = 14; // least clearance between two neighbouring plates

/** Plate centres on a wide ellipse, clockwise from the top, for any number of Sacred Texts; the largest plate scale
 *  (≤ 1) at which no two plates come closer than PLATE_GAP and every plate stays inside the canvas. */
function plateSlots(n: number): { slots: P[]; pw: number; ph: number; scale: number } {
  for (let s = 1; s >= 0.5; s -= 0.025) {
    const pw = PW0 * s, ph = PH0 * s;
    const ax = W / 2 - EDGE - pw / 2, ay = H / 2 - EDGE - ph / 2;
    const slots: P[] = Array.from({ length: n }, (_, i) => {
      const t = -Math.PI / 2 + (TAU * i) / n;
      return [CX + ax * Math.cos(t), CY + ay * Math.sin(t)];
    });
    const clear = slots.every((a, i) => slots.every((b, j) => j <= i ||
      Math.abs(a[0] - b[0]) >= pw + PLATE_GAP || Math.abs(a[1] - b[1]) >= ph + PLATE_GAP));
    if (clear || s <= 0.5) return { slots, pw, ph, scale: s };
  }
  return { slots: [], pw: PW0, ph: PH0, scale: 1 };
}
const ASPECT = 1.42; // rings are ellipses (rx = ry · ASPECT) to use the wide canvas
const RING_RY: Record<string, number> = { concept: 102, person: 182, place: 254 };
const RING_ORDER = ["concept", "person", "place"];
const HUB_FONT = 15.5; // matches .cm-lbl in cosmic.css
const CHAR_EM = 0.56; // average Inter advance at weight 500, used to size label boxes
const LABEL_GAP = 6; // dot edge → label
const CORRIDOR = 26; // half-height kept clear around the horizontal Gītārthasaṅgraha corridor
const SPACING = 60; // preferred spacing between ring neighbours (viewBox units, measured on ry)
const MAX_LABELS = 36; // labels drawn at rest; the rest appear on hover / focus / selection
const TAU = Math.PI * 2;

const estW = (s: string, f = HUB_FONT, em = CHAR_EM) => s.length * f * em;
const byLabel = (a: Hub, b: Hub) => a.label.localeCompare(b.label, "en", { sensitivity: "base" });
const kindOfId = (id: string) => id.split(":")[1]?.split("/")[0] ?? "concept";
const f1 = (n: number) => n.toFixed(1);
const pct = (v: number, of: number) => `${((v / of) * 100).toFixed(4)}%`;
const hits = (a: Box, b: Box) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
const pad = (b: Box, m: number): Box => [b[0] - m, b[1] - m, b[2] + m, b[3] + m];

// ───────────────────────────────────────────────────────────── the four flagship textual bridges
interface Ctx { sum: BridgesSummary; ram: TextualLink | null }
interface SegLabel { title: string; meta: string }
interface BridgeDef {
  id: string;
  title: string;
  pairs: string[]; // bridges/textual/<pair>.json
  segs: [string, string][]; // plate → plate (pack ids)
  corridor?: boolean; // drawn through the centre of the map instead of as an outer arc
  hub?: string; // canon hub that stands for the bridge
  centerMeta?: string;
  lead: string; // editorial gloss (no numbers – those come from the data)
  meta: (c: Ctx) => string;
  labels: (c: Ctx) => SegLabel[];
}
function pairCount(sum: BridgesSummary, pair: string) {
  const by = sum.textual_by_pair[pair] ?? {};
  return { by, total: Object.values(by).reduce((a, b) => a + b, 0) };
}
/** "mbh:3.258.1" + "mbh:3.276.13" → "mbh 3.258–276" */
function locusRange(a: string, b?: string): string {
  const corpus = a.split(":")[0];
  const ua = unitOf(a), ub = b ? unitOf(b) : ua;
  if (ua === ub) return `${corpus} ${ua}`;
  const pa = ua.split("."), pb = ub.split(".");
  let i = 0;
  while (i < pa.length - 1 && pa[i] === pb[i]) i++;
  return `${corpus} ${ua}–${pb.slice(i).join(".")}`;
}
const BRIDGES: BridgeDef[] = [
  {
    id: "gita-mbh", title: "Gītā ⊂ Bhīṣmaparvan", pairs: ["gita~mbh"], segs: [["gita", "mbh"]],
    lead: "The Bhagavad Gītā is not a separate book: it is spoken on the battlefield inside the Mahābhārata’s Bhīṣmaparvan. Each of its verses is aligned with its place in the epic.",
    meta: ({ sum }) => {
      const c = pairCount(sum, "gita~mbh");
      return `${fmt(c.by.PARALLEL ?? c.total)} verses, one for one`;
    },
    labels: ({ sum }) => {
      const c = pairCount(sum, "gita~mbh");
      return [{ title: "Gītā ⊂ Bhīṣmaparvan", meta: `${fmt(c.by.PARALLEL ?? c.total)} verses` }];
    },
  },
  {
    id: "mbh-ram", title: "Rāmopākhyāna", pairs: ["mbh~ram"], segs: [["mbh", "ram"]],
    lead: "In the forest book of the Mahābhārata the story of Rāma is told again, in brief, to the exiled Pāṇḍavas: one epic carries the other inside it.",
    meta: ({ ram }) => (ram ? `${locusRange(ram.s, ram.s_to)} retells the Rāmāyaṇa` : "retells the Rāmāyaṇa"),
    labels: ({ ram }) => [{ title: "Rāmopākhyāna", meta: ram ? `${locusRange(ram.s, ram.s_to)} · retells the Rāmāyaṇa` : "retells the Rāmāyaṇa" }],
  },
  {
    id: "upan", title: "Upaniṣad cross-references", pairs: ["upan~veda", "gita~upan"], segs: [["veda", "upan"], ["upan", "gita"]],
    lead: "The Upaniṣads quote and echo the Saṃhitā hymns they grew out of; the Gītā in turn reuses Upaniṣadic verses almost word for word.",
    meta: ({ sum }) => `${pairCount(sum, "upan~veda").total} with the Saṃhitās · ${pairCount(sum, "gita~upan").total} with the Gītā`,
    labels: ({ sum }) => [
      { title: "Upaniṣad cross-references", meta: `${pairCount(sum, "upan~veda").total} with the Saṃhitās · ${pairCount(sum, "gita~upan").total} with the Gītā` },
      { title: "Upaniṣad ⇄ Gītā", meta: `${pairCount(sum, "gita~upan").total} cross-references` },
    ],
  },
  {
    id: "trika-gita", title: "Gītārthasaṅgraha", pairs: ["canon~gita", "canon~trika"], segs: [["trika", "gita"]], corridor: true,
    hub: "canon:text/gitartha-sangraha", centerMeta: "Abhinavagupta",
    lead: "Abhinavagupta’s commentary reads the Gītā through Trika doctrine, so Kashmir Śaivism and the Gītā meet in a single text — drawn as the corridor through the centre of the map.",
    meta: ({ sum }) => `Abhinavagupta · ${pairCount(sum, "canon~gita").total + pairCount(sum, "canon~trika").total} links`,
    labels: () => [],
  },
];
const bridgeOfHub = (id: string) => BRIDGES.find((b) => b.hub === id);
const bridgePacks = (b: BridgeDef) => [...new Set(b.segs.flat())];

// ───────────────────────────────────────────────────────────── layout
interface Loaded { idx: SiteIndex; hubs: Hub[]; ram: TextualLink | null; packsById: Map<string, PackIndexEntry> }
interface PlatePos { pack: PackIndexEntry; x: number; y: number }
/** a hub label: text anchor point, its box, and (when pushed out) a leader [x1, y1, x2, y2] relative to the dot */
interface LabelPos { x: number; y: number; anchor: "start" | "middle" | "end"; box: Box; leader?: [number, number, number, number] }
interface HubPos {
  hub: Hub; x: number; y: number; dot: number; packs: string[]; auto: boolean; center: boolean;
  label: LabelPos | null; // placed at rest
  alt: LabelPos | null; // where the name appears on hover when it is not placed at rest
}
interface ArcPos { bridge: BridgeDef; key: string; d: string; ends: [P, P]; label: SegLabel | null; tx: number; ty: number; my: number; anchor: "start" | "middle" | "end" }
interface Layout {
  plates: PlatePos[]; plateById: Map<string, PlatePos>; rings: { kind: string; rx: number; ry: number }[]; hubs: HubPos[];
  arcs: ArcPos[]; pw: number; ph: number; scale: number;
}

/** point where the ray from a plate centre towards `to` leaves the plate (plus a small gap) */
function exitRect(c: P, to: P, gap: number, pw: number, ph: number): P {
  const dx = to[0] - c[0], dy = to[1] - c[1];
  const t = Math.min((pw / 2 + gap) / Math.max(Math.abs(dx), 1e-6), (ph / 2 + gap) / Math.max(Math.abs(dy), 1e-6));
  return [c[0] + dx * t, c[1] + dy * t];
}

/** The two corridor gaps of a ring, centred on the corridor's two legs (ring angles c1 < c2 in [0, 2π)), split it
 *  into two arcs: arc 1 runs from c1 + g to c2 − g, arc 2 from c2 + g round to c1 − g. Hubs are packed on each arc
 *  separately, so a crowd leaning one way tightens on its own side instead of wrapping round the ring. */
interface RingArcs { c1: number; c2: number; g: number; A1: number; A2: number }
function ringArcs(a: number, b: number, g: number): RingArcs {
  const n = (x: number) => ((x % TAU) + TAU) % TAU;
  const [c1, c2] = [n(a), n(b)].sort((x, y) => x - y);
  return { c1, c2, g, A1: Math.max(0, c2 - c1 - 2 * g), A2: Math.max(0, TAU - (c2 - c1) - 2 * g) };
}
/** ring angle → arc parameter u ∈ [0, A1 + A2] (arc 1 is [0, A1), arc 2 is [A1, A1 + A2]); a preference that falls
 *  inside a gap snaps to the nearer arc end */
function toU(theta: number, r: RingArcs): number {
  const t = (((theta - r.c1) % TAU) + TAU) % TAU, d = r.c2 - r.c1;
  if (t >= r.g && t <= d - r.g) return Math.min(t - r.g, r.A1 - 1e-6);
  if (t >= d + r.g && t <= TAU - r.g) return r.A1 + (t - d - r.g);
  if (t < r.g) return 0;
  if (t > TAU - r.g) return r.A1 + r.A2;
  return t < d ? Math.max(0, r.A1 - 1e-6) : r.A1;
}
/** u → ring angle on the arc it was packed on */
const fromU = (u: number, r: RingArcs, second: boolean) => (second ? r.c2 + r.g + (u - r.A1) : r.c1 + r.g + u);

/** 1-D least-squares dodge: sorted preferences → positions ≥ s apart inside [lo, hi] (pool-adjacent clusters) */
function dodge(prefs: number[], s: number, lo: number, hi: number): number[] {
  interface C { n: number; sum: number; x: number }
  const cs: C[] = [];
  const place = (c: C) => { c.x = Math.max(lo, Math.min(c.sum / c.n, hi - (c.n - 1) * s)); };
  for (const p of prefs) {
    const c: C = { n: 1, sum: p, x: 0 };
    place(c);
    cs.push(c);
    while (cs.length > 1) {
      const a = cs[cs.length - 2], b = cs[cs.length - 1];
      if (a.x + a.n * s <= b.x + 1e-9) break;
      a.sum += b.sum - b.n * a.n * s;
      a.n += b.n;
      cs.pop();
      place(a);
    }
  }
  return cs.flatMap((c) => Array.from({ length: c.n }, (_, k) => c.x + k * s));
}

/** label candidates around a dot, outward first: side (anchor start/end) or above/below, by the ring angle;
 *  then the outward direction pushed further out with a hairline leader back to the dot; then inward */
function labelCands(x: number, y: number, a: number, r: number, text: string): LabelPos[] {
  const w = estW(text), h = HUB_FONT * 1.15;
  const R = (e = 0): LabelPos => {
    const o = r + LABEL_GAP + e;
    return { x: x + o, y, anchor: "start", box: [x + o, y - h / 2, x + o + w, y + h / 2], leader: e ? [r + 2, 0, o - 3, 0] : undefined };
  };
  const L = (e = 0): LabelPos => {
    const o = r + LABEL_GAP + e;
    return { x: x - o, y, anchor: "end", box: [x - o - w, y - h / 2, x - o, y + h / 2], leader: e ? [-r - 2, 0, -o + 3, 0] : undefined };
  };
  const U = (e = 0): LabelPos => {
    const o = r + LABEL_GAP + e;
    return { x, y: y - o - h / 2, anchor: "middle", box: [x - w / 2, y - o - h, x + w / 2, y - o], leader: e ? [0, -r - 2, 0, -o + 1] : undefined };
  };
  const D = (e = 0): LabelPos => {
    const o = r + LABEL_GAP + e;
    return { x, y: y + o + h / 2, anchor: "middle", box: [x - w / 2, y + o, x + w / 2, y + o + h], leader: e ? [0, r + 2, 0, o - 1] : undefined };
  };
  const c = Math.cos(a), s = Math.sin(a);
  const side = c >= 0 ? [R, L] : [L, R];
  const vert = s >= 0 ? [D, U] : [U, D];
  const [out, out2, in2, inn] = Math.abs(c) >= 0.42 ? [side[0], vert[0], vert[1], side[1]] : [vert[0], side[0], side[1], vert[1]];
  return [out(), out2(), out(16), out(32), in2(), inn()];
}

function buildLayout(d: Loaded, showAuto: boolean): Layout {
  const ring = ringPacks(d.idx.packs);
  const { slots, pw, ph, scale } = plateSlots(ring.length);
  const PW = pw, PH = ph;
  const exit = (c: P, to: P, gap = 5) => exitRect(c, to, gap, PW, PH);
  const plates: PlatePos[] = ring.map((p, i) => ({ pack: p, x: slots[i][0], y: slots[i][1] }));
  const plateById = new Map(plates.map((p) => [p.pack.id, p]));
  // the corridor's two legs (centre → each of its plates), as angles in the normalised ring space
  const corridor = BRIDGES.find((b) => b.corridor);
  const legs = corridor ? corridor.segs[0].map((pid) => plateById.get(pid)).filter((x): x is PlatePos => !!x) : [];
  const legAngle = (pl: PlatePos) => Math.atan2(pl.y - CY, (pl.x - CX) / ASPECT);
  const [gapA, gapB] = legs.length === 2 ? [legAngle(legs[0]), legAngle(legs[1])] : [0, Math.PI];
  // unit direction of each plate in the normalised (circular) ring space
  const dir = new Map<string, P>(plates.map((p) => {
    const vx = (p.x - CX) / ASPECT, vy = p.y - CY, l = Math.hypot(vx, vy) || 1;
    return [p.pack.id, [vx / l, vy / l] as P];
  }));
  const prefAngle = (h: Hub) => {
    let sx = 0, sy = 0;
    for (const pid of new Set(h.members.map((m) => m.pack))) {
      const v = dir.get(pid);
      if (v) { sx += v[0]; sy += v[1]; }
    }
    return Math.hypot(sx, sy) < 1e-6 ? -Math.PI / 2 : Math.atan2(sy, sx);
  };

  // rings are fixed by kind, so toggling the shared epic figures never moves a ring
  const rank = (k: string) => (RING_ORDER.indexOf(k) + 1 || 99);
  const kinds = [...new Set(d.hubs.map((h) => h.kind))].filter((k) => k !== "text").sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
  let extra = Math.max(...Object.values(RING_RY));
  const rings = kinds.map((kind) => {
    const ry = RING_RY[kind] ?? (extra += 56);
    return { kind, ry, rx: ry * ASPECT };
  });

  const visible = d.hubs.filter((h) => h.origin === "curated" || showAuto);
  const order = (ids: string[]) => ring.map((p) => p.id).filter((x) => ids.includes(x));
  const packsOf = (hub: Hub) => {
    const b = bridgeOfHub(hub.id);
    return order([...new Set([...hub.members.map((m) => m.pack), ...(b ? bridgePacks(b) : [])])]);
  };
  const dotR = (hub: Hub) => (hub.origin === "curated" ? 2.8 : 1.9) + 0.85 * Math.max(new Set(hub.members.map((m) => m.pack)).size, 1);

  const hubs: HubPos[] = [];
  const angle = new Map<string, number>();
  for (const rg of rings) {
    const hs = visible.filter((h) => h.kind === rg.kind);
    if (!hs.length) continue;
    const r = ringArcs(gapA, gapB, Math.asin(Math.min(0.9, CORRIDOR / rg.ry)));
    const items = hs.map((h) => ({ h, u: toU(prefAngle(h), r) })).sort((a, b) => a.u - b.u || byLabel(a.h, b.h));
    // the two arcs either side of the corridor are packed independently, so a crowd of hubs leaning one way (the
    // shared epic figures, all Mahābhārata + Rāmāyaṇa) tightens on its own side instead of wrapping round the ring
    const halves = [items.filter((i) => i.u < r.A1), items.filter((i) => i.u >= r.A1)];
    halves.forEach((hv, k) => {
      const len = k ? r.A2 : r.A1;
      const s = hv.length > 1 ? Math.min(SPACING / rg.ry, len / (hv.length - 1)) : 0;
      const us = dodge(hv.map((i) => i.u), s, k ? r.A1 : 0, k ? r.A1 + r.A2 : r.A1);
      hv.forEach(({ h }, i) => {
        const a = fromU(us[i], r, k === 1);
        angle.set(h.id, a);
        hubs.push({ hub: h, x: CX + rg.rx * Math.cos(a), y: CY + rg.ry * Math.sin(a), dot: dotR(h), packs: packsOf(h), auto: h.origin !== "curated", center: false, label: null, alt: null });
      });
    });
  }
  const texts = visible.filter((h) => h.kind === "text").sort(byLabel);
  texts.forEach((h, i) => hubs.push({
    hub: h, x: CX + (i - (texts.length - 1) / 2) * 170, y: CY, dot: 5, packs: packsOf(h), auto: false, center: true, label: null, alt: null,
  }));

  // bridges
  const ctx: Ctx = { sum: d.idx.bridges, ram: d.ram };
  const arcs: ArcPos[] = [];
  for (const b of BRIDGES) {
    const labels = b.labels(ctx);
    b.segs.forEach(([pa, pb], si) => {
      const A = plateById.get(pa), B = plateById.get(pb);
      if (!A || !B) return;
      if (b.corridor) {
        const p0 = exit([A.x, A.y], [CX, CY]), p2 = exit([B.x, B.y], [CX, CY]);
        arcs.push({ bridge: b, key: `${b.id}${si}`, d: `M${f1(p0[0])},${f1(p0[1])} L${CX},${CY} L${f1(p2[0])},${f1(p2[1])}`, ends: [p0, p2], label: null, tx: CX, ty: CY, my: CY, anchor: "middle" });
        return;
      }
      const p0 = exit([A.x, A.y], [B.x, B.y]), p2 = exit([B.x, B.y], [A.x, A.y]);
      const mx = (p0[0] + p2[0]) / 2, my = (p0[1] + p2[1]) / 2;
      let nx = mx - CX, ny = my - CY;
      const nl = Math.hypot(nx, ny) || 1;
      nx /= nl; ny /= nl;
      const bow = 30;
      const q: P = [mx + 2 * bow * nx, my + 2 * bow * ny];
      const lab = labels[si] ?? null;
      // label: outward from the arc first; further out, then the other anchor – the first box clear of every plate
      // and inside the canvas (neighbouring plates sit close on a ring of nine)
      const w = lab ? Math.max(estW(lab.title, 19, 0.47), estW(lab.meta, 14, 0.55)) : 0;
      const place = (dist: number, anchor: "start" | "middle" | "end") => {
        const at: P = [mx + dist * nx, my + dist * ny];
        // title / meta baselines: stacked away from the centre
        const ty = anchor === "middle" ? (ny < 0 ? at[1] - 20 : at[1] + 14) : at[1] - 4;
        const tmy = anchor === "middle" ? (ny < 0 ? at[1] - 2 : at[1] + 32) : at[1] + 15;
        const x0 = anchor === "start" ? at[0] : anchor === "end" ? at[0] - w : at[0] - w / 2;
        return { tx: at[0], ty, my: tmy, anchor, box: [x0, Math.min(ty, tmy) - 17, x0 + w, Math.max(ty, tmy) + 5] as Box };
      };
      const first = nx > 0.4 ? "start" : nx < -0.4 ? "end" : "middle";
      const anchors: ("start" | "middle" | "end")[] = [first, ...(["start", "middle", "end"] as const).filter((a) => a !== first)];
      const plateBoxes = plates.map((pl): Box => pad([pl.x - PW / 2, pl.y - PH / 2, pl.x + PW / 2, pl.y + PH / 2], 6));
      const fits = (bx: Box) => bx[0] >= 6 && bx[2] <= W - 6 && bx[1] >= 6 && bx[3] <= H - 6 && !plateBoxes.some((o) => hits(bx, o));
      let best = place(bow + 12, first);
      if (lab) {
        found: for (const dist of [bow + 12, bow + 40, bow + 72, bow + 110]) {
          for (const a of anchors) {
            const c = place(dist, a);
            if (fits(c.box)) { best = c; break found; }
          }
        }
      }
      arcs.push({
        bridge: b, key: `${b.id}${si}`, ends: [p0, p2], label: lab, tx: best.tx, ty: best.ty, my: best.my, anchor: best.anchor,
        d: `M${f1(p0[0])},${f1(p0[1])} Q${f1(q[0])},${f1(q[1])} ${f1(p2[0])},${f1(p2[1])}`,
      });
    });
  }

  // ── labels: greedy, deterministic, collision-free ───────────────────
  const obstacles: Box[] = plates.map((p) => pad([p.x - PW / 2, p.y - PH / 2, p.x + PW / 2, p.y + PH / 2], 8));
  for (const leg of legs) { // the corridor hairline, centre → plate, as a chain of small boxes (it may be slanted)
    const e = exit([leg.x, leg.y], [CX, CY]);
    const n = Math.max(2, Math.ceil(Math.hypot(e[0] - CX, e[1] - CY) / 14));
    for (let k = 0; k <= n; k++) {
      const x = CX + ((e[0] - CX) * k) / n, y = CY + ((e[1] - CY) * k) / n;
      obstacles.push([x - 7, y - 4, x + 7, y + 4]);
    }
  }
  for (const a of arcs) {
    if (!a.label) continue;
    const wt = estW(a.label.title, 19, 0.47), wm = estW(a.label.meta, 14, 0.55), w = Math.max(wt, wm);
    const x0 = a.anchor === "start" ? a.tx : a.anchor === "end" ? a.tx - w : a.tx - w / 2;
    obstacles.push(pad([x0, Math.min(a.ty, a.my) - 17, x0 + w, Math.max(a.ty, a.my) + 5], 4));
  }
  for (const hp of hubs) {
    if (!hp.center) continue;
    const w = estW(hp.hub.label, 21, 0.47), m = estW(bridgeOfHub(hp.hub.id)?.centerMeta ?? "", 11.5, 0.85);
    obstacles.push(pad([hp.x - w / 2, hp.y - 32, hp.x + w / 2, hp.y - 8], 4), pad([hp.x - m / 2, hp.y + 14, hp.x + m / 2, hp.y + 28], 4));
  }
  const dotBox = (hp: HubPos): Box => pad([hp.x - hp.dot, hp.y - hp.dot, hp.x + hp.dot, hp.y + hp.dot], 3);
  const span = (h: Hub) => new Set(h.members.map((m) => m.pack)).size;
  const queue = hubs.filter((hp) => !hp.center).sort((a, b) =>
    Number(a.auto) - Number(b.auto) || span(b.hub) - span(a.hub) || byLabel(a.hub, b.hub));
  const placed: Box[] = [];
  let drawn = 0;
  for (const hp of queue) {
    const cands = labelCands(hp.x, hp.y, angle.get(hp.hub.id) ?? 0, hp.dot, hp.hub.label);
    hp.alt = cands[0];
    if (drawn >= MAX_LABELS) continue;
    const ok = cands.find((c) => {
      const b = pad(c.box, 2);
      if (b[0] < 4 || b[1] < 4 || b[2] > W - 4 || b[3] > H - 4) return false;
      const ld: Box | null = c.leader ? pad([
        hp.x + Math.min(c.leader[0], c.leader[2]), hp.y + Math.min(c.leader[1], c.leader[3]),
        hp.x + Math.max(c.leader[0], c.leader[2]), hp.y + Math.max(c.leader[1], c.leader[3]),
      ], 1.5) : null;
      const clear = (x: Box) => !obstacles.some((o) => hits(x, o)) && !placed.some((o) => hits(x, o)) && !hubs.some((o) => o !== hp && hits(x, dotBox(o)));
      return clear(b) && (!ld || clear(ld));
    });
    if (ok) {
      hp.label = ok;
      placed.push(ok.box);
      if (ok.leader) placed.push(pad([
        hp.x + Math.min(ok.leader[0], ok.leader[2]), hp.y + Math.min(ok.leader[1], ok.leader[3]),
        hp.x + Math.max(ok.leader[0], ok.leader[2]), hp.y + Math.max(ok.leader[1], ok.leader[3]),
      ], 1));
      drawn++;
    }
  }
  return { plates, plateById, rings, hubs, arcs, pw: PW, ph: PH, scale };
}

// ───────────────────────────────────────────────────────────── small pieces
type Sel = { type: "hub"; id: string } | { type: "bridge"; id: string } | null;
type Focus = { hub?: string; pack?: string; bridge?: string };

const onKey = (fn: () => void) => (e: KeyboardEvent) => {
  if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    fn();
  }
};

/** kind glyph as an SVG mark: concept ◇, person ●, place ◆, text ▤; auto (shared epic) hubs drawn hollow */
function HubGlyph({ kind, r, hollow }: { kind: string; r: number; hollow?: boolean }) {
  const c = kindVar(kind);
  const fill = hollow || kind === "concept" ? "var(--bg)" : c;
  const sw = hollow || kind === "concept" ? 1.4 : 0;
  if (kind === "concept" || kind === "place") {
    const k = r * 1.3;
    return <polygon points={`0,${-k} ${k},0 0,${k} ${-k},0`} fill={fill} stroke={c} strokeWidth={sw} />;
  }
  if (kind === "text") return <rect x={-r} y={-r} width={r * 2} height={r * 2} fill="var(--bg)" stroke={c} strokeWidth={1.4} />;
  return <circle r={r} fill={fill} stroke={c} strokeWidth={sw} />;
}

function useEntityLabels(ids: string[], slugOf: (id: string) => string | undefined): Record<string, string> {
  const key = ids.join("|");
  const [labels, setLabels] = useState<Record<string, string>>({});
  useEffect(() => {
    let live = true;
    const slugs = [...new Set(ids.map(slugOf).filter((s): s is string => !!s))];
    Promise.all(slugs.map((s) => entityTable(s)
      .then((t) => ids.filter((i) => slugOf(i) === s).map((i) => [i, t.label(i)] as [string, string]))
      .catch(() => [] as [string, string][])))
      .then((xs) => { if (live) setLabels(Object.fromEntries(xs.flat())); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return labels;
}

// ───────────────────────────────────────────────────────────── view
export default function CosmicMap({ route }: { route: Route }) {
  const routeHub = route.view === "map" ? route.hub : undefined;
  const [idx, setIdx] = useState<SiteIndex | null>(null);
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showAuto, setShowAuto] = useState(false);
  const [sel, setSel] = useState<Sel>(routeHub ? { type: "hub", id: routeHub } : null);
  const [hover, setHover] = useState<Focus | null>(null);
  const mapRef = useRef<HTMLElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let live = true;
    loadIndex().then((i) => live && setIdx(i)).catch(() => undefined); // the glimpse + gallery need only the index
    Promise.all([loadIndex(), loadHubs(), loadTextual("mbh~ram").catch(() => [] as TextualLink[])])
      .then(([idx, hubs, ram]) => {
        if (live) setData({ idx, hubs, ram: ram.find((l) => l.p === "RETELLS") ?? ram[0] ?? null, packsById: new Map(idx.packs.map((p) => [p.id, p])) });
      })
      .catch((e) => live && setError(String(e)));
    return () => { live = false; };
  }, []);

  // the route (hash) is the source of truth on arrival / external navigation
  useEffect(() => {
    setSel(routeHub ? { type: "hub", id: routeHub } : null);
  }, [route, routeHub]);

  const selHub = sel?.type === "hub" ? data?.hubs.find((h) => h.id === sel.id) ?? null : null;
  const selBridge = sel?.type === "bridge" ? BRIDGES.find((b) => b.id === sel.id) ?? null : null;
  useEffect(() => {
    if (selHub?.origin === "auto-epics") setShowAuto(true);
  }, [selHub]);

  const L = useMemo(() => (data ? buildLayout(data, showAuto) : null), [data, showAuto]);
  const ready = !!L;

  // land on the drawing itself (toolbar + map + panel), so the whole constellation is in view
  const scrollToMap = (smooth: boolean) =>
    (stageRef.current ?? mapRef.current)?.scrollIntoView({ behavior: smooth && !reducedMotion() ? "smooth" : "auto", block: "start" });
  const scrollToStart = () =>
    document.getElementById("start-here")?.scrollIntoView({ behavior: reducedMotion() ? "auto" : "smooth", block: "start" });

  // arriving with ?hub= (a shared link, the palette, the drawer): bring the map into view
  const seenHub = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!ready || !routeHub || seenHub.current === routeHub) return;
    const first = seenHub.current === undefined;
    seenHub.current = routeHub;
    scrollToMap(!first);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, routeHub]);

  // on narrow screens the map pans inside its frame: start with the rosette centred
  const scrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = scrollRef.current;
    if (ready && el && el.scrollWidth > el.clientWidth) el.scrollLeft = (el.scrollWidth - el.clientWidth) / 2;
  }, [ready]);

  /** select a hub: same URL as navigate({view:"map", hub}) but without the router's scroll-to-top */
  const selectHub = (id: string | null) => {
    setSel(id ? { type: "hub", id } : null);
    replaceQuietly(id ? { view: "map", hub: id } : { view: "map" });
  };
  const selectBridge = (id: string | null) => {
    setSel(id ? { type: "bridge", id } : null);
    replaceQuietly({ view: "map" });
  };
  const toggleAuto = (on: boolean) => {
    setShowAuto(on);
    if (!on && selHub?.origin === "auto-epics") selectHub(null);
  };

  const focus: Focus | null = hover ?? (sel ? (sel.type === "hub" ? { hub: sel.id } : { bridge: sel.id }) : null);
  const fHub = focus?.hub ? L?.hubs.find((h) => h.hub.id === focus.hub) : undefined;
  const fBridge = focus?.bridge ? BRIDGES.find((b) => b.id === focus.bridge) : undefined;
  const litPacks: Set<string> | null = !focus ? null
    : focus.hub ? new Set(fHub?.packs ?? []) : focus.pack ? new Set([focus.pack]) : new Set(fBridge ? bridgePacks(fBridge) : []);
  const hubLit = (hp: HubPos) => !focus || (focus.hub ? hp.hub.id === focus.hub : focus.pack ? hp.packs.includes(focus.pack) : fBridge?.hub === hp.hub.id);
  const spokeLit = (hp: HubPos, pid: string) => !!focus && (focus.hub ? hp.hub.id === focus.hub : focus.pack ? pid === focus.pack : false);
  const bridgeLit = (b: BridgeDef) => !focus || (focus.bridge ? b.id === focus.bridge : focus.hub ? b.hub === focus.hub : focus.pack ? bridgePacks(b).includes(focus.pack) : false);

  const counts = useMemo(() => {
    if (!data) return null;
    const ps = data.idx.packs;
    return {
      entities: ps.reduce((a, p) => a + p.counts.entities, 0),
      edges: ps.reduce((a, p) => a + p.counts.edges, 0),
      auto: data.hubs.filter((h) => h.origin !== "curated").length,
      curated: data.hubs.filter((h) => h.origin === "curated").length,
    };
  }, [data]);

  const ctx: Ctx | null = data ? { sum: data.idx.bridges, ram: data.ram } : null;
  const ordered = data ? orderPacks(data.idx.packs) : [];
  // names that are not drawn at rest appear for the hovered / focused / selected hub
  const extraLabels = L ? L.hubs.filter((hp) => !hp.center && !hp.label && hp.alt && (hp.hub.id === focus?.hub || (sel?.type === "hub" && sel.id === hp.hub.id))) : [];

  return (
    <div className="home">
      <Hero onExplore={scrollToStart} />

      <div className="page cm">
        <StartHere idx={idx} />
        <Trails idx={idx} />
        <Glimpse idx={idx} />
        <Gallery idx={idx} />
        <Divider />

        {/* ── the Unified Cross-Text Atlas ────────────────────── */}
        <section className="cm-map" id="cosmic-map" ref={mapRef} aria-labelledby="cm-title">
          <header className="cm-head">
            <div className="cm-head-t">
              <Reveal className="eyebrow">The cross-text atlas</Reveal>
              <Reveal as="h2" id="cm-title" className="display-2" delay={1}>
                {ordered.length ? `What the ${spell(ordered.length)} Sacred Texts share` : "What the Sacred Texts share"}
              </Reveal>
            </div>
            {data && counts ? (
              <Reveal as="p" className="lede cm-lede" delay={2}>
                In the eleventh chapter of the Gītā, Arjuna is shown the whole universe held in a single form. This map attempts something
                humbler. Around the edge sit the texts ({ordered.map((p, i) => (
                  <span key={p.id}>{i ? (i === ordered.length - 1 ? " and " : ", ") : ""}<span className="cm-lede-pk" style={{ "--pk": packColor(p.slug) } as CSSProperties}>{shortTitle(p)}</span></span>
                ))}); each point inside is an idea, figure or place that appears in more than one of them, and its lines show which.
                Gold arcs join verses that echo each other from text to text. Every link names the verse it comes from: {fmt(counts.entities)} people,
                places and ideas, and {fmt(counts.edges)} verse-cited links in all.
              </Reveal>
            ) : (
              <div className="cm-lede"><Loading h={96} /></div>
            )}
          </header>

          {error ? <div className="empty">Could not load the map: {error}</div> : null}

          <div className="cm-stage" ref={stageRef}>
            <div className="cm-main">
              <div className="cm-toolbar">
                <span className="cm-hint">
                  <span className="cm-hint-fine">Point at a mark to see which texts share it · click it to see where it appears · click a picture to open that text.</span>
                  <span className="cm-hint-touch">Tap a mark to see where it appears · tap a picture to open that text · swipe sideways to move.</span>
                </span>
                <div className="seg" role="group" aria-label="Which shared marks to show">
                  <button className={!showAuto ? "on" : ""} aria-pressed={!showAuto} onClick={() => toggleAuto(false)}>
                    Checked by hand <span className="cm-seg-n">{counts ? counts.curated : "·"}</span>
                  </button>
                  <button className={showAuto ? "on" : ""} aria-pressed={showAuto} onClick={() => toggleAuto(true)}>
                    + Figures of both epics <span className="cm-seg-n">{counts ? counts.auto : "·"}</span>
                  </button>
                </div>
              </div>

              {data ? <HubExplorer data={data} showAuto={showAuto} sel={selHub?.id ?? null} onHub={selectHub} /> : null}

              <figure className="cm-figure cm-desk">
                <div className="cm-scroll" ref={scrollRef}>
                  <div className="cm-canvas">
                    {L && data && ctx ? (
                      <>
                        <svg className="cm-svg" viewBox={`0 0 ${W} ${H}`} role="group"
                          aria-label={`${spellCap(L.plates.length)} Sacred Texts around rings of the ideas, figures and places they share`}
                          onMouseLeave={() => setHover(null)}>
                          {/* ring guides */}
                          {L.rings.map((r) => <ellipse key={r.kind} className="cm-ring" cx={CX} cy={CY} rx={r.rx} ry={r.ry} />)}

                          {/* spokes: hub → the edge of each plate it spans (lit ones drawn last, on top) */}
                          <g className="cm-spokes">
                            {(() => {
                              const all = L.hubs.flatMap((hp) => (hp.center ? [] : hp.packs.map((pid) => ({ hp, pid, lit: spokeLit(hp, pid) }))));
                              return [...all.filter((s) => !s.lit), ...all.filter((s) => s.lit)].map(({ hp, pid, lit }) => {
                                const pl = L.plateById.get(pid);
                                if (!pl) return null;
                                const e = exitRect([pl.x, pl.y], [hp.x, hp.y], 1, L.pw, L.ph);
                                const cls = `cm-spoke${hp.auto ? " auto" : ""}${lit ? " lit" : focus ? " cm-dim" : ""}`;
                                return <line key={hp.hub.id + pid} className={cls} x1={f1(hp.x)} y1={f1(hp.y)} x2={f1(e[0])} y2={f1(e[1])} stroke={packColor(pl.pack.slug)} />;
                              });
                            })()}
                          </g>

                          {/* textual bridges (gilt) */}
                          {L.arcs.map((a) => {
                            const lit = bridgeLit(a.bridge);
                            const isSel = sel?.type === "bridge" && sel.id === a.bridge.id;
                            return (
                              <g key={a.key} className={`cm-bridge${focus ? (lit ? " lit" : " cm-dim") : ""}${isSel ? " sel" : ""}`} role="button" tabIndex={0}
                                aria-label={`Text inside another: ${a.bridge.title} — ${a.bridge.meta(ctx)}`} aria-pressed={isSel}
                                onMouseEnter={() => setHover({ bridge: a.bridge.id })} onMouseLeave={() => setHover(null)}
                                onFocus={() => setHover({ bridge: a.bridge.id })} onBlur={() => setHover(null)}
                                onClick={() => selectBridge(isSel ? null : a.bridge.id)} onKeyDown={onKey(() => selectBridge(isSel ? null : a.bridge.id))}>
                                <path className="cm-arc-hit" d={a.d} />
                                <path className="cm-arc" d={a.d} />
                                {a.ends.map((e, i) => <circle key={i} className="cm-arc-end" cx={f1(e[0])} cy={f1(e[1])} r={2.6} />)}
                                {a.label ? (
                                  <text className="cm-arc-lbl" textAnchor={a.anchor}>
                                    <tspan className="cm-arc-t cm-halo" x={f1(a.tx)} y={f1(a.ty)}>{a.label.title}</tspan>
                                    <tspan className="cm-arc-m cm-halo" x={f1(a.tx)} y={f1(a.my)}>{a.label.meta}</tspan>
                                  </text>
                                ) : null}
                              </g>
                            );
                          })}

                          {/* hubs */}
                          {L.hubs.map((hp) => {
                            const lit = hubLit(hp);
                            const isSel = sel?.type === "hub" && sel.id === hp.hub.id;
                            const n = hp.packs.length;
                            const lb = hp.label;
                            return (
                              <g key={hp.hub.id} className={`cm-hub${hp.auto ? " auto" : ""}${hp.center ? " center" : ""}${focus ? (lit ? " lit" : " cm-dim") : ""}`}
                                transform={`translate(${f1(hp.x)},${f1(hp.y)})`} role="button" tabIndex={0} aria-pressed={isSel}
                                aria-label={`${hp.hub.label}: a shared ${kindNoun(hp.hub.kind)}, named in ${n} Sacred Text${n === 1 ? "" : "s"}`}
                                onMouseEnter={() => setHover({ hub: hp.hub.id })} onMouseLeave={() => setHover(null)}
                                onFocus={() => setHover({ hub: hp.hub.id })} onBlur={() => setHover(null)}
                                onClick={() => selectHub(isSel ? null : hp.hub.id)} onKeyDown={onKey(() => selectHub(isSel ? null : hp.hub.id))}>
                                <circle className="cm-hit" r={hp.center ? 16 : Math.max(10, hp.dot + 5)} />
                                <circle className="cm-focus" r={hp.dot + 5} />
                                {isSel ? <circle className="cm-sel" r={hp.dot + 5} /> : null}
                                <HubGlyph kind={hp.hub.kind} r={hp.dot} hollow={hp.auto} />
                                {hp.center ? (
                                  <>
                                    <text className="cm-bindu-t cm-halo" y={-14} textAnchor="middle">{hp.hub.label}</text>
                                    {bridgeOfHub(hp.hub.id)?.centerMeta ? (
                                      <text className="cm-bindu-m cm-halo" y={26} textAnchor="middle">{bridgeOfHub(hp.hub.id)?.centerMeta}</text>
                                    ) : null}
                                  </>
                                ) : lb ? (
                                  <>
                                    {lb.leader ? <line className="cm-leader" x1={lb.leader[0]} y1={f1(lb.leader[1])} x2={f1(lb.leader[2])} y2={f1(lb.leader[3])} /> : null}
                                    <text className="cm-lbl cm-halo" x={f1(lb.x - hp.x)} y={f1(lb.y - hp.y)} textAnchor={lb.anchor} dominantBaseline="central">{hp.hub.label}</text>
                                  </>
                                ) : null}
                              </g>
                            );
                          })}

                          {/* names not drawn at rest: shown for the hovered / selected hub, above everything */}
                          {extraLabels.map((hp) => (
                            <text key={hp.hub.id} className="cm-lbl cm-halo cm-lbl-float" x={f1(hp.alt!.x)} y={f1(hp.alt!.y)} textAnchor={hp.alt!.anchor}
                              dominantBaseline="central" pointerEvents="none">{hp.hub.label}</text>
                          ))}
                        </svg>

                        {/* plates (HTML over the SVG, sized in canvas units so they scale with it) */}
                        <div className="cm-plates">
                          {L.plates.map((pl) => {
                            const p = pl.pack;
                            const hot = !!litPacks?.has(p.id);
                            const faint = !!litPacks && !hot;
                            return (
                              <a key={p.id} href={href({ view: "explore", slug: p.slug })}
                                className={`cm-plate${hot ? " hot" : ""}${faint ? " faint" : ""}`}
                                style={{
                                  "--pk": packColor(p.slug), left: pct(pl.x - L.pw / 2, W), top: pct(pl.y - L.ph / 2, H), width: pct(L.pw, W), height: pct(L.ph, H),
                                  ...(L.scale < 1 ? { "--u": `calc(100cqw / ${W} * ${L.scale.toFixed(3)})` } : {}),
                                } as CSSProperties}
                                aria-label={`${p.title.en}: ${fmt(p.counts.entities)} people, places and ideas. Open this text`}
                                onMouseEnter={() => setHover({ pack: p.id })} onMouseLeave={() => setHover(null)}
                                onFocus={() => setHover({ pack: p.id })} onBlur={() => setHover(null)}>
                                <span className="cm-plate-art" aria-hidden>
                                  <PackArt p={p} sizes="240px" />
                                </span>
                                <span className="cm-plate-rule" aria-hidden />
                                <span className="cm-plate-t">{shortTitle(p)}</span>
                                <span className="cm-plate-s">
                                  <span className="cm-plate-iast">{p.title.iast}</span>
                                  {p.title.sa ? <span className="cm-plate-deva" lang="sa">{p.title.sa}</span> : null}
                                </span>
                                <span className="cm-plate-m">{fmt(p.counts.entities)} people &amp; ideas</span>
                              </a>
                            );
                          })}
                        </div>
                      </>
                    ) : (
                      <div className="skeleton cm-svg" style={{ aspectRatio: `${W} / ${H}` }} aria-busy="true" />
                    )}
                  </div>
                </div>
              </figure>

              <div className="cm-desk"><Legend /></div>
            </div>

            {/* ── side panel (on a phone the Hub Explorer above shows the chosen hub; bridges still open here) ── */}
            <aside className={`cm-panel plate bookplate${selHub ? " is-hub" : ""}`} aria-live="polite">
              {!data || !ctx ? (
                <div className="cm-panel-bd"><Loading h={240} label="Loading what the texts share…" /></div>
              ) : selHub ? (
                <HubPanel key={selHub.id} hub={selHub} data={data} ctx={ctx} onClear={() => selectHub(null)} onHub={selectHub} />
              ) : selBridge ? (
                <BridgePanel key={selBridge.id} b={selBridge} data={data} ctx={ctx} onClear={() => selectBridge(null)} onHub={selectHub} />
              ) : (
                <IntroPanel data={data} ctx={ctx} onHub={selectHub} onBridge={selectBridge} />
              )}
            </aside>
          </div>
        </section>

        <Divider />
        <Voices />
      </div>
    </div>
  );
}

// ───────────────────────────────────────────────────────────── the phone Atlas (< 900 px): a Hub Explorer
/** Below 900 px the 1400-unit radial atlas would be a sideways-scrolling postage stamp, so the same hubs read as a
 *  native explorer instead: the widest shared ideas, figures and places as pills; for the chosen one, every Sacred Text
 *  it joins (each a tap from the verse that names it there) and its Concept Evolution tapestry. */
const HX_FIRST = 14;
function HubExplorer({ data, showAuto, sel, onHub }: { data: Loaded; showAuto: boolean; sel: string | null; onHub: (id: string) => void }) {
  const [all, setAll] = useState(false);
  const hubs = useMemo(() => {
    const span = (h: Hub) => new Set(h.members.map((m) => m.pack)).size;
    return data.hubs.filter((h) => (showAuto || h.origin === "curated") && span(h) >= 2)
      .map((h) => ({ h, n: span(h) })).sort((a, b) => b.n - a.n || byLabel(a.h, b.h));
  }, [data, showAuto]);
  if (!hubs.length) return null;
  const chosen = hubs.find((x) => x.h.id === sel) ?? hubs[0];
  const first = all ? hubs : hubs.slice(0, HX_FIRST);
  const pills = first.includes(chosen) ? first : [...first, chosen]; // a hub chosen from a link stays in view
  const texts = orderPacks(data.idx.packs).map((p) => ({
    p, m: chosen.h.members.find((x) => x.pack === p.id && x.locus) ?? chosen.h.members.find((x) => x.pack === p.id),
  })).filter((g) => g.m);
  return (
    <div className="cm-hx">
      <div className="cm-hx-pills" role="group" aria-label="Ideas, figures and places shared across the Sacred Texts">
        {pills.map(({ h, n }) => (
          <button key={h.id} className={`cm-hx-pill${h === chosen.h ? " on" : ""}`} aria-pressed={h === chosen.h} onClick={() => onHub(h.id)}>
            <svg width="14" height="14" viewBox="-7 -7 14 14" aria-hidden><HubGlyph kind={h.kind} r={3.6} hollow={h.origin !== "curated"} /></svg>
            <span className="cm-hx-l">{h.label}</span><span className="cm-hx-n">· {n} texts</span>
          </button>
        ))}
        {hubs.length > HX_FIRST ? (
          <button className="cm-hx-pill more" onClick={() => setAll(!all)} aria-expanded={all}>
            {all ? "Fewer hubs" : `+ ${hubs.length - HX_FIRST} more`}
          </button>
        ) : null}
      </div>
      <article className="cm-hx-card plate" aria-live="polite">
        <header className="cm-hx-hd">
          <span className="eyebrow">Shared {kindNoun(chosen.h.kind)} · in {texts.length} Sacred Texts</span>
          <h3 className="display-3">{chosen.h.label}</h3>
        </header>
        <ul className="cm-hx-texts">
          {texts.map(({ p, m }) => (
            <li key={p.id}>
              <a className="cm-hx-text" style={{ "--pk": packColor(p.slug) } as CSSProperties}
                href={href(m!.locus ? readRoute(p.slug, m!.locus) : { view: "explore", slug: p.slug, sel: m!.id })}
                title={m!.locus ? `Read ${m!.locus}` : `Open ${chosen.h.label} in the ${shortTitle(p)}`}>
                <span className="dot" aria-hidden />
                <span className="cm-hx-t">{shortTitle(p)}</span>
                {m!.locus ? <span className="mono cm-hx-v">{m!.locus}</span> : <span className="cm-hx-v">open</span>}
                <span className="cm-hx-go" aria-hidden>›</span>
              </a>
            </li>
          ))}
        </ul>
        <a className="btn solid cm-hx-evo" href={href(conceptRoute(chosen.h.id, data.hubs))}>Follow it across the texts →</a>
      </article>
    </div>
  );
}

function Divider() {
  return (
    <div className="cm-divider" aria-hidden>
      <DrawRule className="cm-divider-l" />
      <svg className="cm-divider-orn" viewBox="-8 -8 16 16" width="16" height="16"><path d="M0,-6 L6,0 L0,6 L-6,0 Z" /></svg>
      <DrawRule className="cm-divider-r" />
    </div>
  );
}

// ───────────────────────────────────────────────────────────── legend
function Legend() {
  const glyph = (kind: string, hollow?: boolean) => (
    <svg width="18" height="18" viewBox="-9 -9 18 18" aria-hidden><HubGlyph kind={kind} r={4.4} hollow={hollow} /></svg>
  );
  return (
    <div className="cm-legend" aria-label="Legend">
      <div className="cm-legend-group">
        <span className="eyebrow">Marks</span>
        <span className="cm-key">{glyph("concept")}Idea · inner ring</span>
        <span className="cm-key">{glyph("person")}Person · middle ring</span>
        <span className="cm-key">{glyph("place")}Place · outer ring</span>
        <span className="cm-key">{glyph("text")}Text · centre</span>
        <span className="cm-key">{glyph("person", true)}Figure of both epics (matched by name)</span>
        <span className="cm-key muted">Bigger mark = named in more texts · each mark sits nearer the texts it joins · unnamed marks show their name when you point at them</span>
      </div>
      <div className="cm-legend-group">
        <span className="eyebrow">Lines</span>
        <span className="cm-key"><svg width="30" height="10" aria-hidden><line x1="1" y1="5" x2="29" y2="5" stroke="var(--pk-mahabharata)" strokeOpacity=".7" /></svg>From a shared mark to a text that names it, in that text’s colour</span>
        <span className="cm-key"><svg width="30" height="12" aria-hidden><path d="M1,10 Q15,0 29,10" fill="none" stroke="var(--gilt)" strokeWidth="1.4" /></svg>One text inside, retelling or commenting on another</span>
        <span className="cm-key muted">Search everything <span className="kbd">⌘K</span></span>
      </div>
    </div>
  );
}

// ───────────────────────────────────────────────────────────── panels
function IntroPanel({ data, ctx, onHub, onBridge }: { data: Loaded; ctx: Ctx; onHub: (id: string) => void; onBridge: (id: string) => void }) {
  const span = (h: Hub) => new Set(h.members.map((m) => m.pack)).size;
  const widest = data.hubs.filter((h) => h.origin === "curated" && span(h) > 1).sort((a, b) => span(b) - span(a) || byLabel(a, b)).slice(0, 7);
  return (
    <div className="cm-panel-bd">
      <span className="eyebrow">How to read this map</span>
      <p className="cm-panel-p">
        Each picture around the edge is a Sacred Text. Each mark inside is an idea, figure or place that appears in more than one of
        them, with a thin line to every text that names it. Gold arcs show one text containing, retelling or commenting on another.
        Click any mark to see where it appears.
      </p>
      <div className="stack" style={{ gap: 8 }}>
        <span className="eyebrow">Shared by the most texts</span>
        <ul className="cm-list">
          {widest.map((h) => (
            <li key={h.id}>
              <button className="cm-row" onClick={() => onHub(h.id)}>
                <svg width="16" height="16" viewBox="-8 -8 16 16" aria-hidden><HubGlyph kind={h.kind} r={4} /></svg>
                <span className="serif">{h.label}</span>
                <span className="cm-row-meta">{span(h)} Sacred Texts</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
      <div className="stack" style={{ gap: 8 }}>
        <span className="eyebrow">Texts inside other texts</span>
        <ul className="cm-list">
          {BRIDGES.map((b) => (
            <li key={b.id}>
              <button className="cm-row stacked" onClick={() => onBridge(b.id)}>
                <svg width="16" height="12" aria-hidden><path d="M1,10 Q8,1 15,10" fill="none" stroke="var(--gilt)" strokeWidth="1.3" /></svg>
                <span className="cm-row-text"><span className="serif">{b.title}</span><span className="cm-row-meta">{b.meta(ctx)}</span></span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function PanelHead({ eyebrow, title, onClear }: { eyebrow: string; title: string; onClear: () => void }) {
  return (
    <>
      <div className="cm-panel-top">
        <span className="eyebrow">{eyebrow}</span>
        <button className="btn icon" onClick={onClear} aria-label="Clear selection" title="Clear selection">✕</button>
      </div>
      <h2 className="display-2 cm-panel-title">{title}</h2>
    </>
  );
}

function HubPanel({ hub, data, ctx, onClear, onHub }: { hub: Hub; data: Loaded; ctx: Ctx; onClear: () => void; onHub: (id: string) => void }) {
  const { openDrawer } = useUI();
  const slugOf = (id: string) => data.packsById.get(id.split(":")[0])?.slug;
  const labels = useEntityLabels(hub.members.map((m) => m.id), slugOf);
  const groups = orderPacks(data.idx.packs).map((p) => ({ p, members: hub.members.filter((m) => m.pack === p.id) }))
    .filter((g) => g.members.length);
  const n = groups.length;
  const bridge = bridgeOfHub(hub.id);
  return (
    <div className="cm-panel-bd">
      <PanelHead eyebrow={`Shared ${kindNoun(hub.kind)} · ${hub.origin === "curated" ? "checked by hand" : "a figure of both epics"}`} title={hub.label} onClear={onClear} />
      <p className="cm-panel-meta">
        {n ? <>Named in <b>{n}</b> Sacred Text{n === 1 ? "" : "s"}{hub.members.length > n ? <>, under {hub.members.length} names</> : null}</> : "A text that links Sacred Texts together, rather than something inside one of them."}
      </p>
      {groups.map(({ p, members }) => (
        <section key={p!.id} className="cm-group" style={{ "--pk": packColor(p!.slug) } as CSSProperties}>
          <div className="cm-group-hd"><span className="dot" style={{ background: packColor(p!.slug) }} /><span className="serif">{p!.title.en}</span></div>
          {members.map((m) => (
            <div key={m.id} className="cm-member">
              <EntityChip slug={p!.slug} id={m.id} label={labels[m.id] ?? prettyId(m.id)} kind={kindOfId(m.id)} />
              {m.locus ? <LocusBadge locus={m.locus} /> : null}
            </div>
          ))}
        </section>
      ))}
      {bridge ? <BridgeLinks b={bridge} data={data} ctx={ctx} onHub={onHub} /> : null}
      <div className="row">
        {n >= 2 ? <a className="btn solid" href={href(conceptRoute(hub.id, data.hubs))}>Follow it across the texts →</a> : null}
        <button className="btn gilt" onClick={() => openDrawer({ type: "hub", id: hub.id })}>Details</button>
      </div>
    </div>
  );
}

function BridgePanel({ b, data, ctx, onClear, onHub }: { b: BridgeDef; data: Loaded; ctx: Ctx; onClear: () => void; onHub: (id: string) => void }) {
  const hub = b.hub ? data.hubs.find((h) => h.id === b.hub) : undefined;
  return (
    <div className="cm-panel-bd">
      <PanelHead eyebrow="A text inside another" title={b.title} onClear={onClear} />
      <p className="cm-panel-meta">{b.meta(ctx)}</p>
      <p className="cm-panel-p">{b.lead}</p>
      <BridgeLinks b={b} data={data} ctx={ctx} onHub={onHub} />
      {hub ? (
        <div className="row">
          <button className="btn gilt" onClick={() => onHub(hub.id)}>✺ {hub.label} hub</button>
        </div>
      ) : null}
    </div>
  );
}

/** pair counts + a few sample links (non-parallel links first, then evenly spaced parallels in verse order) */
function BridgeLinks({ b, data, ctx, onHub }: { b: BridgeDef; data: Loaded; ctx: Ctx; onHub: (id: string) => void }) {
  const [links, setLinks] = useState<Record<string, TextualLink[]> | null>(null);
  useEffect(() => {
    let live = true;
    setLinks(null);
    Promise.all(b.pairs.map((p) => loadTextual(p).then((ls) => [p, ls] as [string, TextualLink[]]).catch(() => [p, []] as [string, TextualLink[]])))
      .then((xs) => { if (live) setLinks(Object.fromEntries(xs)); });
    return () => { live = false; };
  }, [b]);
  const per = b.pairs.length > 1 ? 4 : 6;
  return (
    <div className="stack" style={{ gap: 14 }}>
      {b.pairs.map((pair) => {
        const c = pairCount(ctx.sum, pair);
        const ls = links?.[pair];
        return (
          <section key={pair} className="cm-pair">
            <div className="cm-pair-hd">
              <span className="mono">{pair.replace("~", " ⇄ ")}</span>
              <span className="row" style={{ gap: 6 }}>
                {Object.entries(c.by).map(([p, n]) => <Pill key={p} kind="bridge">{LINK_WORD[p] ?? humanPred(p)} {fmt(n)}</Pill>)}
              </span>
            </div>
            {!ls ? <Loading h={96} /> : ls.length === 0 ? <div className="empty small">No links recorded yet.</div> : (
              <ul className="cm-links">
                {sampleLinks(ls, per).map((l, i) => <LinkRow key={i} l={l} data={data} onHub={onHub} />)}
              </ul>
            )}
            {ls && ls.length > per ? <div className="small muted">Showing {Math.min(per, ls.length)} of {fmt(ls.length)} links.</div> : null}
          </section>
        );
      })}
    </div>
  );
}

function sampleLinks(ls: TextualLink[], k: number): TextualLink[] {
  const head = ls.filter((l) => l.p !== "PARALLEL");
  const rest = ls.filter((l) => l.p === "PARALLEL").sort((a, b) => cmp(sortKey(a.s), sortKey(b.s)));
  const m = Math.max(0, k - head.length);
  const picks = m >= rest.length ? rest : Array.from({ length: m }, (_, i) => rest[m === 1 ? 0 : Math.round((i * (rest.length - 1)) / (m - 1))]);
  return [...head.slice(0, k), ...picks];
}

/** a verse-to-verse link in reader's words */
const LINK_WORD: Record<string, string> = {
  PARALLEL: "matches", CONTAINS_TEXT: "contains", RETELLS: "retells", QUOTES: "quotes", COMMENTS_ON: "comments on",
  RESONATES_WITH: "echoes", RELATED_TO: "relates to",
};
const KIND_WORD: Record<string, string> = {
  identical: "same verse", parallel: "shared passage", variant: "variant", echo: "echo", doctrinal: "similar teaching",
};

function LinkRow({ l, data, onHub }: { l: TextualLink; data: Loaded; onHub: (id: string) => void }) {
  const kind = typeof l.props?.kind === "string" ? l.props.kind : null;
  return (
    <li className="cm-link">
      <div className="cm-link-hd">
        <LinkEnd v={l.s} to={l.s_to} data={data} onHub={onHub} />
        <span className="cm-pred">{LINK_WORD[l.p] ?? humanPred(l.p)}</span>
        <LinkEnd v={l.t} to={l.t_to} data={data} onHub={onHub} />
        {kind ? <Pill>{KIND_WORD[kind] ?? kind}</Pill> : null}
        {l.status === "review" ? <Pill kind="review">under review</Pill> : null}
      </div>
      {l.why ? <p className="cm-why">{l.why}</p> : null}
      {l.cite ? <p className="cm-cite">{l.cite}</p> : null}
    </li>
  );
}

function LinkEnd({ v, to, data, onHub }: { v: string; to?: string; data: Loaded; onHub: (id: string) => void }) {
  if (v.startsWith("canon:")) {
    const h = data.hubs.find((x) => x.id === v);
    return <button className="btn gilt cm-hubbtn" onClick={() => onHub(v)}>✺ {h?.label ?? prettyId(v)}</button>;
  }
  if (v.includes("/")) {
    const slug = data.packsById.get(v.split(":")[0])?.slug;
    return slug ? <EntityRef id={v} slug={slug} /> : <span className="mono">{v}</span>;
  }
  return <LocusBadge locus={v} to={to} />;
}

function EntityRef({ id, slug }: { id: string; slug: string }) {
  const labels = useEntityLabels([id], () => slug);
  return <EntityChip slug={slug} id={id} label={labels[id] ?? prettyId(id)} kind={kindOfId(id)} pack />;
}
