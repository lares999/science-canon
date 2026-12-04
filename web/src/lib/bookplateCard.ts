// Copperplate bookplate share cards – one zero-dependency Canvas 2D renderer for verses, karma chains and entities.
//
// Two formats: Story / WhatsApp Status (1080×1350, 4:5) and X / LinkedIn landscape (1200×630, 1.91:1), exported at
// 2× pixel density. The plate is always obsidian (the site's dark tokens, whatever the page theme): deep #0B0A08
// ground, a fine tiled archival grain (a small tile at very low alpha keeps the PNG small), a soft vignette, a double
// antique-gold hairline frame with architectural corner ticks, the Viśvarūpa emblem as a faint watermark, and the
// colophon VIŚVARŪPA · <host>. Every text block is wrapped with measureText and shrunk to fit (then clamped with an
// ellipsis as a last resort), so nothing ever leaves the frame. Text is drawn only from the data it is given – the
// renderer never invents Sanskrit, English or loci.
import { assetUrl } from "../components/Asset";
import { SITE_URL } from "./router";

export type CardFormat = "story" | "landscape";
export const FORMATS: Record<CardFormat, { w: number; h: number; label: string; hint: string }> = {
  story: { w: 1080, h: 1350, label: "Story", hint: "WhatsApp Status · Stories · 4:5" },
  landscape: { w: 1200, h: 630, label: "Landscape", hint: "X · LinkedIn · 1.91:1" },
};
/** exported PNGs are 2× the nominal size (2160×2700 / 2400×1260): crisp on high-DPI screens */
export const EXPORT_SCALE = 2;

interface CardBase {
  /** Sacred Text title, e.g. "Bhagavad Gītā" */
  packTitle: string;
  /** pack slug (accent colour, file name) */
  slug?: string;
  /** pack accent (CSS colour); defaults to the gilt */
  accent?: string;
}
export interface VerseCard extends CardBase {
  type: "verse";
  locus: string;
  dev?: string;
  iast?: string;
  en?: string;
  /** "Swami Vivekananda (tr.)" */
  enBy?: string;
  speaker?: string;
  addressee?: string;
  /** "Sāṃkhya Yoga · Chapter 2" */
  unitLabel?: string;
  /** parallel verses in other Sacred Texts */
  bridges?: string[];
  /** entities the verse is linked to (shown when no Sanskrit can be reproduced) */
  linked?: string[];
  /** licence / edition note, shown small when the text is cited by address only */
  note?: string;
}
export interface ChainCard extends CardBase {
  type: "chain";
  id: string;
  title: string;
  steps: { label: string; locus: string | null; kind: string }[];
  hops: number;
  explicit: number;
  books?: string[];
}
export interface EntityCard extends CardBase {
  type: "entity";
  id: string;
  label: string;
  kind: string;
  cited?: number | null;
  first?: string | null;
  /** the other Sacred Texts it appears in (through the cross-text hubs) */
  texts?: string[];
  note?: string;
}
/** a traced Sūtra Path (/paths): start, the nodes it reaches hop by hop, the Sacred Texts it crosses */
export interface PathCard extends CardBase {
  type: "path";
  from: { label: string; text?: string; slug?: string; accent?: string };
  to: { label: string; text?: string };
  /** every node after the start, in order, with the tie that reached it (review: a curator's reading, drawn dashed) */
  hops: { label: string; text?: string; slug?: string; accent?: string; bridge: string; locus?: string | null; review?: boolean }[];
  /** Sacred Texts the path crosses, in order of first appearance */
  texts: string[];
}
/** a concept across the Sacred Texts (/concepts/<hub>) */
export interface ConceptCard extends CardBase {
  type: "concept";
  hubId: string;
  label: string;
  /** Devanāgarī of the concept, when the data carries one */
  dev?: string | null;
  kind: string;
  /** the attesting texts in canonical order, each with the verse it is anchored to */
  texts: { title: string; slug?: string; accent?: string; locus?: string | null }[];
  note?: string | null;
}
export type BookplateSpec = VerseCard | ChainCard | EntityCard | PathCard | ConceptCard;


// ---------------------------------------------------------------- palette & type (the obsidian tokens)
const INK = "#0b0a08";
const TEXT = "#ece4d1";
const TEXT2 = "#c3b9a4";
const TEXT3 = "#8f8775";
const GILT = "#c9a45c";
const GILT2 = "#e3c584";
const VERMILION = "#d2643f";
const MECH = new Set(["curse", "boon", "vow", "prophecy", "dilemma", "conflict"]);

const FAM = {
  display: '"Cormorant Garamond", Garamond, "Times New Roman", serif',
  serif: '"Source Serif 4", "Source Serif Pro", Georgia, serif',
  sans: 'Inter, "Segoe UI", system-ui, sans-serif',
  mono: '"IBM Plex Mono", "Cascadia Mono", Consolas, monospace',
  deva: '"Tiro Devanagari Sanskrit", "Noto Serif Devanagari", serif',
} as const;
type Fam = keyof typeof FAM;
interface Face { fam: Fam; weight: number; italic?: boolean; spacing?: number /* em */; upper?: boolean }
const font = (f: Face, size: number) => `${f.italic ? "italic " : ""}${f.weight} ${size}px ${FAM[f.fam]}`;

const HOST = (() => {
  try {
    return new URL(SITE_URL).host;
  } catch {
    return "visvarupa.vercel.app";
  }
})();

/** A pack's accent as drawn on obsidian (the dark token, even when the page is parchment). */
export function packAccent(slug: string): string | undefined {
  if (typeof document === "undefined") return undefined;
  const probe = document.createElement("span");
  probe.className = "obsidian";
  probe.style.display = "none";
  document.body.appendChild(probe);
  const v = getComputedStyle(probe).getPropertyValue(`--pk-${slug}`).trim();
  probe.remove();
  return v || undefined;
}

/** Devanāgarī / IAST verse → its own lines (daṇḍa and pipe ends a pāda, as the Reader splits them). */
function verseLines(s: string): string[] {
  return s.replace(/\s*(।|(?<!\|)\|(?!\|))\s*/g, " $1\n").trim().split(/\n+/).map((x) => x.trim()).filter(Boolean);
}

// ---------------------------------------------------------------- assets (fonts, emblem, grain)
let emblemP: Promise<HTMLImageElement | null> | null = null;
function emblem(): Promise<HTMLImageElement | null> {
  emblemP ??= new Promise<HTMLImageElement | null>((resolve) => {
    const img = new Image();
    img.decoding = "async";
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = assetUrl("visvarupa-emblem");
  }).then(async (img) => {
    try {
      await img?.decode();
    } catch {
      /* already decoded or undecodable: drawImage copes */
    }
    return img;
  });
  return emblemP;
}

/** Wait for every face the card uses – with the actual strings, so unicode-range subsets (latin-ext, Devanāgarī)
 *  are fetched too. Never blocks more than 3 s (a missing font falls back; the card still renders). */
async function loadFonts(uses: [Face, string][]): Promise<void> {
  if (typeof document === "undefined" || !document.fonts) return;
  const seen = new Map<string, string>();
  for (const [f, s] of uses) {
    const k = font(f, 40);
    seen.set(k, (seen.get(k) ?? "") + s);
  }
  const all = Promise.all([...seen].map(([k, s]) => document.fonts.load(k, s.slice(0, 4000) || "A").catch(() => [])));
  await Promise.race([all, new Promise((r) => setTimeout(r, 3000))]);
}

const grounds = new Map<string, HTMLCanvasElement>();
/** the obsidian ground with its gilt breath and dark vignette, at 1/6 size (upscaled smoothly by the caller) */
function ground(W: number, H: number): HTMLCanvasElement {
  const key = `${W}x${H}`;
  const hit = grounds.get(key);
  if (hit) return hit;
  const k = 6, w = Math.ceil(W / k), h = Math.ceil(H / k);
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const g = c.getContext("2d")!;
  g.fillStyle = INK;
  g.fillRect(0, 0, w, h);
  const glow = g.createRadialGradient(w / 2, h * 0.42, 0, w / 2, h * 0.42, Math.max(w, h) * 0.62);
  glow.addColorStop(0, "rgba(201,164,92,0.075)");
  glow.addColorStop(0.55, "rgba(201,164,92,0.02)");
  glow.addColorStop(1, "rgba(201,164,92,0)");
  g.fillStyle = glow;
  g.fillRect(0, 0, w, h);
  const vig = g.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.36, w / 2, h / 2, Math.hypot(w, h) * 0.56);
  vig.addColorStop(0, "rgba(0,0,0,0)");
  vig.addColorStop(1, "rgba(0,0,0,0.5)");
  g.fillStyle = vig;
  g.fillRect(0, 0, w, h);
  grounds.set(key, c);
  return c;
}

let grainTile: HTMLCanvasElement | null = null;
/** 160×160 logical-pixel tile of sparse light and dark specks (seeded, so every card has the same paper). */
function grain(): HTMLCanvasElement {
  if (grainTile) return grainTile;
  const n = 160;
  const c = document.createElement("canvas");
  c.width = c.height = n;
  const g = c.getContext("2d")!;
  const img = g.createImageData(n, n);
  let s = 0x9e3779b9;
  const rnd = () => {
    s |= 0;
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  for (let i = 0; i < n * n; i++) {
    const r = rnd();
    if (r > 0.07) continue; // sparse: most pixels untouched (keeps the PNG compressible)
    const light = r < 0.03;
    const v = light ? 236 : 0;
    img.data[i * 4] = v;
    img.data[i * 4 + 1] = light ? 222 : 0;
    img.data[i * 4 + 2] = light ? 190 : 0;
    img.data[i * 4 + 3] = Math.round((light ? 10 : 22) * (0.4 + rnd() * 0.6));
  }
  g.putImageData(img, 0, 0);
  grainTile = c;
  return c;
}

// ---------------------------------------------------------------- text layout
type Ctx = CanvasRenderingContext2D;

function setFace(ctx: Ctx, f: Face, size: number): void {
  ctx.font = font(f, size);
  if ("letterSpacing" in ctx) (ctx as Ctx & { letterSpacing: string }).letterSpacing = `${(f.spacing ?? 0) * size}px`;
}
function measure(ctx: Ctx, f: Face, size: number, s: string): number {
  setFace(ctx, f, size);
  // letterSpacing adds a trailing gap after the last glyph: not part of the ink
  return ctx.measureText(s).width - (f.spacing ?? 0) * size;
}

const seg = typeof Intl !== "undefined" && "Segmenter" in Intl ? new Intl.Segmenter(undefined, { granularity: "grapheme" }) : null;
const graphemes = (s: string) => (seg ? [...seg.segment(s)].map((x) => x.segment) : [...s]);

/** greedy word wrap; a word wider than the line breaks between grapheme clusters (never inside an akṣara) */
function wrap(ctx: Ctx, f: Face, size: number, text: string, maxW: number): string[] {
  const out: string[] = [];
  for (const para of text.split("\n")) {
    const words = para.split(/\s+/).filter(Boolean);
    let line = "";
    for (const w0 of words) {
      let w = w0;
      const cand = line ? `${line} ${w}` : w;
      if (measure(ctx, f, size, cand) <= maxW) {
        line = cand;
        continue;
      }
      if (line) out.push(line);
      line = "";
      while (measure(ctx, f, size, w) > maxW) {
        const gs = graphemes(w);
        let k = gs.length - 1;
        while (k > 1 && measure(ctx, f, size, gs.slice(0, k).join("")) > maxW) k--;
        out.push(gs.slice(0, k).join(""));
        w = gs.slice(k).join("");
      }
      line = w;
    }
    if (line) out.push(line);
  }
  return out;
}

/** cut a line so that line + "…" fits */
function ellipsize(ctx: Ctx, f: Face, size: number, line: string, maxW: number): string {
  if (measure(ctx, f, size, `${line}…`) <= maxW) return `${line}…`;
  let gs = graphemes(line);
  while (gs.length > 1 && measure(ctx, f, size, `${gs.join("").trimEnd()}…`) > maxW) gs = gs.slice(0, -1);
  return `${gs.join("").trimEnd()}…`;
}

interface TextBlock {
  t: "text";
  face: Face;
  size: number;
  min: number;
  color: string;
  text: string;
  lh: number;
  gap: number;
  maxLines?: number;
  /** fit priority: lower shrinks/clamps first */
  keep?: number;
  /** a glyph set in another face before the first line (the ↔ of the bridge line: Plex Mono has no arrows) */
  lead?: { text: string; face: Face; color: string };
}
interface RuleBlock { t: "rule"; h: number; gap: number; w: number }
type Block = TextBlock | RuleBlock;
interface Laid { b: Block; lines: string[]; size: number; h: number; gap: number }

/** Shrink every block together until the stack fits `avail`; then clamp the longest flexible block. With `grow`
 *  (a fraction of `avail`), a short stack is first set up to 1.4× larger while it stays within that fraction. */
function fit(ctx: Ctx, blocks: Block[], maxW: number, avail: number, grow = 0): Laid[] {
  const lay = (k: number, clamp: Map<number, number>): Laid[] => blocks.map((b, i) => {
    if (b.t === "rule") return { b, lines: [], size: 0, h: b.h * Math.max(k, 0.7), gap: b.gap * k };
    const size = Math.max(b.min, Math.round(b.size * k * 10) / 10);
    const lw = leadW(ctx, b, size);
    let lines = wrap(ctx, b.face, size, b.face.upper ? b.text.toUpperCase() : b.text, maxW - lw);
    const cap = Math.min(b.maxLines ?? Infinity, clamp.get(i) ?? Infinity);
    if (lines.length > cap) {
      lines = lines.slice(0, Math.max(1, cap));
      lines[lines.length - 1] = ellipsize(ctx, b.face, size, lines[lines.length - 1], maxW - lw);
    }
    return { b, lines, size, h: lines.length * size * b.lh, gap: b.gap * k };
  });
  const total = (ls: Laid[]) => ls.reduce((s, l, i) => s + l.h + (i ? l.gap : 0), 0);
  const clamp = new Map<number, number>();
  const base = lay(1, clamp);
  if (total(base) <= avail) {
    let best = base;
    for (const k of [1.1, 1.2, 1.3, 1.4]) {
      const ls = lay(k, clamp);
      if (total(ls) > avail * grow || ls.some((l, i) => l.lines.length > base[i].lines.length)) break;
      best = ls;
    }
    return best;
  }
  for (let k = 1; k >= 0.42; k -= 0.03) {
    const ls = lay(k, clamp);
    if (total(ls) <= avail) return ls;
  }
  // at the floor: clamp the block that gives the most lines back, lowest priority first
  for (let guard = 0; guard < 60; guard++) {
    const ls = lay(0.42, clamp);
    if (total(ls) <= avail) return ls;
    let best = -1;
    ls.forEach((l, i) => {
      if (l.b.t !== "text" || l.lines.length <= 1) return;
      const bi = best >= 0 ? (ls[best].b as TextBlock) : null;
      const pi = (l.b as TextBlock).keep ?? 0;
      if (best < 0 || pi < (bi!.keep ?? 0) || (pi === (bi!.keep ?? 0) && l.lines.length > ls[best].lines.length)) best = i;
    });
    if (best < 0) return ls.filter((l, i) => i === 0 || l.b.t !== "text" || ((l.b as TextBlock).keep ?? 0) > 0);
    clamp.set(best, ls[best].lines.length - 1);
  }
  return lay(0.42, clamp);
}

function drawStack(ctx: Ctx, laid: Laid[], cx: number, top: number, maxW: number): number {
  let y = top;
  laid.forEach((l, i) => {
    if (i) y += l.gap;
    if (l.b.t === "rule") {
      ornament(ctx, cx, y + l.h / 2, Math.min(l.b.w, maxW));
    } else {
      const b = l.b;
      setFace(ctx, b.face, l.size);
      ctx.fillStyle = b.color;
      ctx.textAlign = "center";
      ctx.textBaseline = "alphabetic";
      l.lines.forEach((line, j) => {
        const base = y + j * l.size * b.lh + l.size * (b.lh / 2 + 0.34);
        if (b.lead && j === 0) {
          const lw = leadW(ctx, b, l.size);
          const x0 = cx - (lw + measure(ctx, b.face, l.size, line)) / 2;
          setFace(ctx, b.lead.face, l.size);
          ctx.fillStyle = b.lead.color;
          ctx.textAlign = "left";
          ctx.fillText(b.lead.text, x0, base);
          setFace(ctx, b.face, l.size);
          ctx.fillStyle = b.color;
          ctx.fillText(line, x0 + lw, base);
          ctx.textAlign = "center";
          return;
        }
        ctx.fillText(line, cx + ((b.face.spacing ?? 0) * l.size) / 2, base);
      });
    }
    y += l.h;
  });
  return y;
}
function leadW(ctx: Ctx, b: TextBlock, size: number): number {
  return b.lead ? measure(ctx, b.lead.face, size, b.lead.text) + size * 0.55 : 0;
}
const stackH = (laid: Laid[]) => laid.reduce((s, l, i) => s + l.h + (i ? l.gap : 0), 0);

// ---------------------------------------------------------------- ornaments & chrome
function ornament(ctx: Ctx, cx: number, y: number, w: number): void {
  ctx.save();
  ctx.strokeStyle = GILT;
  ctx.globalAlpha = 0.62;
  ctx.lineWidth = 0.75;
  const half = w / 2;
  for (const dir of [-1, 1]) {
    const g = ctx.createLinearGradient(cx, y, cx + dir * half, y);
    g.addColorStop(0, "rgba(201,164,92,0.85)");
    g.addColorStop(1, "rgba(201,164,92,0)");
    ctx.strokeStyle = g;
    ctx.beginPath();
    ctx.moveTo(cx + dir * 11, y);
    ctx.lineTo(cx + dir * half, y);
    ctx.stroke();
  }
  ctx.globalAlpha = 0.9;
  ctx.fillStyle = GILT;
  ctx.beginPath();
  ctx.moveTo(cx, y - 4.5);
  ctx.lineTo(cx + 4.5, y);
  ctx.lineTo(cx, y + 4.5);
  ctx.lineTo(cx - 4.5, y);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

interface Frame { W: number; H: number; m: number; pad: number; top: number; bottom: number; left: number; right: number; story: boolean }

function chrome(ctx: Ctx, W: number, H: number, scale: number, story: boolean, logo: HTMLImageElement | null,
  watermark: { cx: number; cy: number; d: number; alpha: number } | null): Frame {
  // ground + vignette (a breath of gilt at the centre, the edges sinking into the obsidian). Painted small and scaled
  // up: a full-size canvas gradient is dithered pixel by pixel, which makes the PNG several times larger.
  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(ground(W, H), 0, 0, W, H);
  ctx.restore();
  // archival grain: sparse specks one logical pixel wide, tiled
  const pat = ctx.createPattern(grain(), "repeat");
  if (pat) {
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = pat;
    ctx.fillRect(0, 0, W, H);
    ctx.restore();
  }
  void scale;
  if (logo && watermark) {
    ctx.save();
    ctx.globalAlpha = watermark.alpha;
    ctx.drawImage(logo, watermark.cx - watermark.d / 2, watermark.cy - watermark.d / 2, watermark.d, watermark.d);
    ctx.restore();
  }
  // the double hairline frame + architectural ticks
  const m = story ? 34 : 24;
  const gapIn = story ? 9 : 7;
  ctx.save();
  ctx.lineWidth = 0.8;
  ctx.strokeStyle = "rgba(201,164,92,0.58)";
  ctx.strokeRect(m, m, W - 2 * m, H - 2 * m);
  ctx.strokeStyle = "rgba(201,164,92,0.26)";
  ctx.strokeRect(m + gapIn, m + gapIn, W - 2 * (m + gapIn), H - 2 * (m + gapIn));
  ctx.strokeStyle = GILT;
  ctx.lineWidth = 1.6;
  const L = story ? 30 : 22;
  const o = 3; // ticks sit just outside the outer hairline
  for (const [x, y, dx, dy] of [[m, m, 1, 1], [W - m, m, -1, 1], [m, H - m, 1, -1], [W - m, H - m, -1, -1]] as const) {
    ctx.beginPath();
    ctx.moveTo(x - dx * o, y + dy * L);
    ctx.lineTo(x - dx * o, y - dy * o);
    ctx.lineTo(x + dx * L, y - dy * o);
    ctx.stroke();
    // a small square notch on the inner frame's corner
    ctx.save();
    ctx.lineWidth = 0.8;
    ctx.strokeStyle = "rgba(201,164,92,0.7)";
    const ix = x + dx * gapIn, iy = y + dy * gapIn;
    ctx.strokeRect(ix - (dx > 0 ? 0 : 6), iy - (dy > 0 ? 0 : 6), 6, 6);
    ctx.restore();
  }
  // mid-edge ticks (architectural setting-out marks)
  ctx.lineWidth = 1;
  ctx.strokeStyle = "rgba(201,164,92,0.55)";
  const t = story ? 10 : 8;
  for (const [x, y, vx, vy] of [[W / 2, m, 0, -1], [W / 2, H - m, 0, 1], [m, H / 2, -1, 0], [W - m, H / 2, 1, 0]] as const) {
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + vx * t, y + vy * t);
    ctx.stroke();
  }
  ctx.restore();
  const pad = story ? 76 : 56;
  return { W, H, m, pad, top: m + gapIn + (story ? 44 : 26), bottom: H - (m + gapIn) - (story ? 40 : 24), left: pad, right: W - pad, story };
}

const EYEBROW: Face = { fam: "sans", weight: 600, spacing: 0.22, upper: true };
const PILL: Face = { fam: "mono", weight: 500, spacing: 0.01 };

/** header: eyebrow (left) + verified locus / id pill (right); returns the y below it */
function header(ctx: Ctx, fr: Frame, eyebrow: string, pill: string | null, accent: string, pillLabel?: string): number {
  const es = fr.story ? 15 : 12.5;
  const ps = fr.story ? 21 : 16;
  const y = fr.top;
  let pw = 0, ph = 0;
  if (pill) {
    pw = measure(ctx, PILL, ps, pill) + (fr.story ? 30 : 22);
    ph = ps + (fr.story ? 18 : 13);
    const px = fr.right - pw;
    ctx.save();
    ctx.strokeStyle = "rgba(201,164,92,0.62)";
    ctx.lineWidth = 1;
    roundRect(ctx, px, y, pw, ph, 3);
    ctx.stroke();
    ctx.fillStyle = "rgba(201,164,92,0.07)";
    ctx.fill();
    setFace(ctx, PILL, ps);
    ctx.fillStyle = GILT2;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(pill, px + pw / 2, y + ph / 2 + 1);
    if (pillLabel) {
      const ls = fr.story ? 12.5 : 10;
      const lw = measure(ctx, SMALL, ls, pillLabel.toUpperCase());
      setFace(ctx, SMALL, ls);
      ctx.fillStyle = TEXT3;
      ctx.textAlign = "left";
      ctx.fillText(pillLabel.toUpperCase(), px - 14 - lw, y + ph / 2 + 1);
      pw += lw + 14;
    }
    ctx.restore();
  }
  const ex = fr.left;
  const maxEw = fr.right - fr.left - (pw ? pw + 24 : 0) - 22;
  const text = ellipsize2(ctx, EYEBROW, es, eyebrow.toUpperCase(), maxEw);
  const ey = y + (ph ? ph / 2 : es / 2);
  // accent dot: the pack's colour, the only colour on the plate besides the gilt
  ctx.fillStyle = accent;
  ctx.beginPath();
  ctx.arc(ex + 5, ey, fr.story ? 5 : 4, 0, Math.PI * 2);
  ctx.fill();
  setFace(ctx, EYEBROW, es);
  ctx.fillStyle = GILT;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText(text, ex + 22, ey + 1);
  return y + Math.max(ph, es) + (fr.story ? 18 : 12);
}
function ellipsize2(ctx: Ctx, f: Face, size: number, s: string, maxW: number): string {
  return measure(ctx, f, size, s) <= maxW ? s : ellipsize(ctx, f, size, s, maxW);
}

const COLO: Face = { fam: "display", weight: 600, spacing: 0.34 };
const HOSTF: Face = { fam: "sans", weight: 500, spacing: 0.12 };
/** colophon: ─── VIŚVARŪPA · host ─── ; returns its top y */
function colophon(ctx: Ctx, fr: Frame): number {
  const cs = fr.story ? 21 : 16;
  const hs = fr.story ? 15 : 12;
  const y = fr.bottom;
  const a = "VIŚVARŪPA", dot = "  ·  ";
  const wa = measure(ctx, COLO, cs, a), wd = measure(ctx, HOSTF, hs, dot), wh = measure(ctx, HOSTF, hs, HOST);
  const total = wa + wd + wh;
  let x = fr.W / 2 - total / 2;
  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "left";
  setFace(ctx, COLO, cs);
  ctx.fillStyle = GILT;
  ctx.fillText(a, x, y);
  x += wa;
  setFace(ctx, HOSTF, hs);
  ctx.fillStyle = TEXT3;
  ctx.fillText(dot, x, y - 1);
  x += wd;
  ctx.fillStyle = TEXT2;
  ctx.fillText(HOST, x, y - 1);
  // flanking hairlines
  ctx.save();
  ctx.strokeStyle = "rgba(201,164,92,0.35)";
  ctx.lineWidth = 0.75;
  const gapX = fr.story ? 26 : 18, len = fr.story ? 120 : 90;
  const my = y - cs * 0.32;
  ctx.beginPath();
  ctx.moveTo(fr.W / 2 - total / 2 - gapX, my);
  ctx.lineTo(fr.W / 2 - total / 2 - gapX - len, my);
  ctx.moveTo(fr.W / 2 + total / 2 + gapX, my);
  ctx.lineTo(fr.W / 2 + total / 2 + gapX + len, my);
  ctx.stroke();
  ctx.restore();
  return y - cs - (fr.story ? 26 : 16);
}

function roundRect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// ---------------------------------------------------------------- the three cards
const DEV: Face = { fam: "deva", weight: 400 };
const IAST: Face = { fam: "display", weight: 500, italic: true };
const EN: Face = { fam: "serif", weight: 400 };
const ENI: Face = { fam: "serif", weight: 400, italic: true };
const SMALL: Face = { fam: "sans", weight: 500, spacing: 0.16, upper: true };
const SPEAK: Face = { fam: "sans", weight: 600, spacing: 0.2, upper: true };
const MONO: Face = { fam: "mono", weight: 500 };
const TITLE: Face = { fam: "display", weight: 600 };
const TITLE5: Face = { fam: "display", weight: 500 };

const ARROW: Face = { fam: "sans", weight: 500 };
function bridgeLine(bridges: string[] | undefined): string | null {
  const b = [...new Set(bridges ?? [])];
  if (!b.length) return null;
  return `${b.slice(0, 3).join(" · ")}${b.length > 3 ? ` · +${b.length - 3}` : ""}`;
}

function verseBlocks(s: VerseCard, story: boolean): Block[] {
  const k = story ? 1 : 0.66;
  const out: Block[] = [];
  const who = s.speaker ? (s.addressee ? `${s.speaker} → ${s.addressee}` : `${s.speaker} said`) : null;
  const hasSa = !!(s.dev || s.iast);
  if (who) out.push({ t: "text", face: SPEAK, size: 17 * k, min: 10, color: GILT, text: who, lh: 1.3, gap: 0, maxLines: 2, keep: 2 });
  if (hasSa) {
    if (s.dev) out.push({ t: "text", face: DEV, size: 54 * k, min: 18, color: TEXT, text: verseLines(s.dev).join("\n"), lh: 1.52, gap: 26 * k, keep: 3 });
    if (s.dev && s.iast) out.push({ t: "rule", h: 16, gap: 22 * k, w: story ? 260 : 200 });
    if (s.iast) out.push({ t: "text", face: IAST, size: 40 * k, min: 15, color: TEXT2, text: verseLines(s.iast).join("\n"), lh: 1.3, gap: 22 * k, keep: 2 });
  } else {
    out.push({ t: "text", face: TITLE5, size: 84 * k, min: 30, color: TEXT, text: `${s.packTitle} ${s.locus.split(":")[1] ?? s.locus}`, lh: 1.08, gap: who ? 22 * k : 0, maxLines: 2, keep: 3 });
    if (s.unitLabel) out.push({ t: "text", face: ENI, size: 30 * k, min: 13, color: TEXT2, text: s.unitLabel, lh: 1.35, gap: 16 * k, maxLines: 2, keep: 1 });
    if (s.linked?.length) {
      out.push({ t: "rule", h: 16, gap: 26 * k, w: story ? 260 : 200 });
      out.push({ t: "text", face: SMALL, size: 14 * k, min: 9, color: TEXT3, text: "Linked in the graph", lh: 1.3, gap: 20 * k, keep: 1 });
      out.push({ t: "text", face: EN, size: 34 * k, min: 14, color: TEXT, text: s.linked.slice(0, 10).join("  ·  "), lh: 1.42, gap: 10 * k, maxLines: story ? 5 : 2, keep: 1 });
    }
  }
  if (s.en) {
    out.push({ t: "text", face: EN, size: 30 * k, min: 12, color: TEXT, text: `“${s.en}”`, lh: 1.45, gap: (hasSa ? 30 : 24) * k, maxLines: story ? 8 : 4, keep: 0 });
    if (s.enBy) out.push({ t: "text", face: SMALL, size: 13.5 * k, min: 8.5, color: TEXT3, text: `— ${s.enBy}`, lh: 1.3, gap: 14 * k, maxLines: 1, keep: 0 });
  } else if (hasSa && s.unitLabel?.includes(" · ")) {
    // the eyebrow already names the unit; the rest (the book it sits in) goes under the verse
    const rest = s.unitLabel.split(" · ").slice(1).join(" · ");
    out.push({ t: "text", face: ENI, size: 26 * k, min: 12, color: TEXT3, text: rest, lh: 1.35, gap: 26 * k, maxLines: 1, keep: 0 });
  }
  const br = bridgeLine(s.bridges);
  if (br) {
    out.push({ t: "text", face: MONO, size: 20 * k, min: 10, color: GILT2, text: br, lh: 1.4, gap: 28 * k, maxLines: 1, keep: 1,
      lead: { text: "↔", face: ARROW, color: GILT } });
  }
  if (s.note && !hasSa) out.push({ t: "text", face: ENI, size: 18 * k, min: 10, color: TEXT3, text: s.note, lh: 1.4, gap: 22 * k, maxLines: 2, keep: 0 });
  return out;
}

function entityBlocks(s: EntityCard, story: boolean): Block[] {
  const k = story ? 1 : 0.62;
  const out: Block[] = [
    { t: "text", face: TITLE, size: 136 * k, min: 40, color: TEXT, text: s.label, lh: 1.04, gap: 0, maxLines: 2, keep: 3 },
    { t: "text", face: MONO, size: 17 * k, min: 9, color: TEXT3, text: s.id, lh: 1.3, gap: 18 * k, maxLines: 1, keep: 0 },
    { t: "rule", h: 16, gap: 30 * k, w: story ? 300 : 220 },
  ];
  if (typeof s.cited === "number") {
    out.push({ t: "text", face: TITLE, size: 76 * k, min: 26, color: GILT2, text: s.cited.toLocaleString("en-US"), lh: 1.05, gap: 30 * k, maxLines: 1, keep: 2 });
    out.push({ t: "text", face: SMALL, size: 15 * k, min: 9, color: TEXT2, text: s.cited === 1 ? "cited connection" : "cited connections · every one stands on a verse", lh: 1.3, gap: 8 * k, maxLines: 2, keep: 1 });
  }
  if (s.texts?.length) {
    out.push({ t: "text", face: ENI, size: 32 * k, min: 12, color: TEXT2, text: `Also in the ${s.texts.join(" · ")}`, lh: 1.38, gap: 34 * k, maxLines: story ? 3 : 2, keep: 1 });
  }
  if (s.note) out.push({ t: "text", face: EN, size: 24 * k, min: 11, color: TEXT3, text: s.note, lh: 1.45, gap: 22 * k, maxLines: story ? 4 : 2, keep: 0 });
  return out;
}

/** steps to draw: all of them, or the head and tail around one "… N more hops …" marker */
function pickSteps(steps: ChainCard["steps"], max: number): ({ i: number } & ChainCard["steps"][number] | { gap: number })[] {
  if (steps.length <= max) return steps.map((s, i) => ({ ...s, i }));
  const head = Math.ceil((max - 1) / 2), tail = max - 1 - head;
  return [
    ...steps.slice(0, head).map((s, i) => ({ ...s, i })),
    { gap: steps.length - head - tail },
    ...steps.slice(steps.length - tail).map((s, j) => ({ ...s, i: steps.length - tail + j })),
  ];
}

function node(ctx: Ctx, x: number, y: number, r: number, n: number, kind: "origin" | "end" | "mech" | "step"): void {
  ctx.save();
  ctx.lineWidth = 1.5;
  if (kind === "origin") {
    ctx.fillStyle = GILT;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  } else {
    ctx.fillStyle = INK;
    ctx.strokeStyle = kind === "mech" ? VERMILION : GILT;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    if (kind === "end") {
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.arc(x, y, r + 5, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
  setFace(ctx, { fam: "sans", weight: 600 }, r * 0.92);
  ctx.fillStyle = kind === "origin" ? INK : kind === "mech" ? VERMILION : GILT2;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(String(n).padStart(2, "0"), x, y + 1);
  ctx.restore();
}
const stepKind = (i: number, n: number, kind: string): "origin" | "end" | "mech" | "step" =>
  i === 0 ? "origin" : i === n - 1 ? "end" : MECH.has(kind) ? "mech" : "step";

function drawChain(ctx: Ctx, fr: Frame, s: ChainCard, top: number, bottom: number): void {
  const story = fr.story;
  const k = story ? 1 : 0.62;
  const first = s.steps[0], last = s.steps[s.steps.length - 1];
  const head: Block[] = [
    { t: "text", face: TITLE, size: 58 * k, min: 22, color: TEXT, text: first && last ? `${first.label} → ${last.label}` : s.title, lh: 1.12, gap: 0, maxLines: story ? 3 : 2, keep: 3 },
    { t: "text", face: SMALL, size: 14.5 * k, min: 8.5, color: GILT, lh: 1.3, gap: 16 * k, maxLines: 1, keep: 1,
      text: `${s.hops} ${s.hops === 1 ? "hop" : "hops"} · ${s.explicit} explicit · every hop cites a verse${s.books?.length ? ` · ${s.books.join(", ")}` : ""}` },
  ];
  const maxW = fr.right - fr.left;
  const headLaid = fit(ctx, head, maxW, story ? 270 : 128);
  const y1 = drawStack(ctx, headLaid, fr.W / 2, top, maxW) + (story ? 40 : 22);
  const areaH = bottom - y1;
  const n = s.steps.length;
  const LABEL: Face = { fam: "serif", weight: 400 };
  const LOC: Face = { fam: "mono", weight: 500 };
  if (story) {
    const rowsFit = Math.max(3, Math.floor(areaH / 72));
    const shown = pickSteps(s.steps, Math.min(12, rowsFit));
    const rowH = Math.min(118, areaH / shown.length);
    const x0 = fr.left + 26, tx = fr.left + 78, tw = fr.right - tx;
    const ys = shown.map((_, j) => y1 + rowH * (j + 0.5));
    // the thread
    ctx.save();
    ctx.strokeStyle = "rgba(201,164,92,0.75)";
    ctx.lineWidth = 1.5;
    for (let j = 0; j + 1 < shown.length; j++) {
      ctx.setLineDash("gap" in shown[j] || "gap" in shown[j + 1] ? [3, 5] : []);
      ctx.beginPath();
      ctx.moveTo(x0, ys[j]);
      ctx.bezierCurveTo(x0 + 9, ys[j] + rowH * 0.35, x0 - 9, ys[j + 1] - rowH * 0.35, x0, ys[j + 1]);
      ctx.stroke();
    }
    ctx.restore();
    const r = Math.min(19, rowH * 0.24);
    shown.forEach((st, j) => {
      const y = ys[j];
      if ("gap" in st) {
        setFace(ctx, ENI, Math.min(24, rowH * 0.34));
        ctx.fillStyle = TEXT3;
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        ctx.fillText(`… ${st.gap} more ${st.gap === 1 ? "step" : "steps"} …`, tx, y);
        ctx.fillStyle = GILT;
        ctx.beginPath();
        ctx.arc(x0, y, 3, 0, Math.PI * 2);
        ctx.fill();
        return;
      }
      node(ctx, x0, y, r, st.i + 1, stepKind(st.i, n, st.kind));
      const locS = Math.min(16, rowH * 0.2);
      let ls = Math.min(27, rowH * 0.3);
      let lines = wrap(ctx, LABEL, ls, st.label, tw);
      while (lines.length > 2 && ls > 14) { ls -= 1; lines = wrap(ctx, LABEL, ls, st.label, tw); }
      if (lines.length > 2) lines = [lines[0], ellipsize(ctx, LABEL, ls, lines[1], tw)];
      const blockH = lines.length * ls * 1.24 + (st.locus ? locS * 1.5 : 0);
      let ty = y - blockH / 2;
      setFace(ctx, LABEL, ls);
      ctx.fillStyle = TEXT;
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      for (const line of lines) { ctx.fillText(line, tx, ty); ty += ls * 1.24; }
      if (st.locus) {
        setFace(ctx, LOC, locS);
        ctx.fillStyle = MECH.has(st.kind) ? VERMILION : GILT;
        ctx.fillText(`${st.locus}${MECH.has(st.kind) ? `  ·  ${st.kind}` : ""}`, tx, ty + locS * 0.28);
      }
    });
    return;
  }
  // landscape: the thread arches across the plate, labels alternating above and below
  const shown = pickSteps(s.steps, 7);
  const m = shown.length;
  const x0 = fr.left + 60, x1 = fr.right - 60;
  const yMid = y1 + areaH / 2;
  const amp = Math.min(26, areaH * 0.09);
  const pts = shown.map((_, j) => {
    const t = m === 1 ? 0.5 : j / (m - 1);
    return { x: x0 + (x1 - x0) * t, y: yMid - amp * Math.sin(Math.PI * t) };
  });
  ctx.save();
  ctx.strokeStyle = "rgba(201,164,92,0.75)";
  ctx.lineWidth = 1.4;
  for (let j = 0; j + 1 < m; j++) {
    ctx.setLineDash("gap" in shown[j] || "gap" in shown[j + 1] ? [3, 5] : []);
    const a = pts[j], b = pts[j + 1];
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.quadraticCurveTo((a.x + b.x) / 2, (a.y + b.y) / 2 - amp * 0.35, b.x, b.y);
    ctx.stroke();
  }
  ctx.restore();
  const spacing = m > 1 ? (x1 - x0) / (m - 1) : x1 - x0;
  const boxW = Math.min(250, spacing * 1.72);
  const r = 13;
  const room = areaH / 2 - amp - r - 12; // vertical room for a label block above / below
  shown.forEach((st, j) => {
    const { x, y } = pts[j];
    if ("gap" in st) {
      ctx.fillStyle = GILT;
      ctx.beginPath();
      ctx.arc(x, y, 3, 0, Math.PI * 2);
      ctx.fill();
      setFace(ctx, ENI, 14);
      ctx.fillStyle = TEXT3;
      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      ctx.fillText(`… ${st.gap} more …`, x, y + 12);
      return;
    }
    node(ctx, x, y, r, st.i + 1, stepKind(st.i, n, st.kind));
    const above = j % 2 === 0;
    const bx = Math.max(fr.left, Math.min(fr.right - boxW, x - boxW / 2));
    const cx = bx + boxW / 2;
    let ls = 17;
    const locS = 11.5;
    let lines = wrap(ctx, LABEL, ls, st.label, boxW);
    const fits = () => lines.length * ls * 1.22 + (st.locus ? locS * 1.6 : 0) <= room;
    while ((!fits() || lines.length > 3) && ls > 11) { ls -= 0.5; lines = wrap(ctx, LABEL, ls, st.label, boxW); }
    while (!fits() && lines.length > 1) {
      lines = lines.slice(0, -1);
      lines[lines.length - 1] = ellipsize(ctx, LABEL, ls, lines[lines.length - 1], boxW);
    }
    const blockH = lines.length * ls * 1.22 + (st.locus ? locS * 1.6 : 0);
    let ty = above ? y - r - 12 - blockH : y + r + 12;
    setFace(ctx, LABEL, ls);
    ctx.fillStyle = TEXT;
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    for (const line of lines) { ctx.fillText(line, cx, ty); ty += ls * 1.22; }
    if (st.locus) {
      setFace(ctx, LOC, locS);
      ctx.fillStyle = MECH.has(st.kind) ? VERMILION : GILT;
      ctx.fillText(st.locus, cx, ty + locS * 0.3);
    }
  });
}

// ---------------------------------------------------------------- Sūtra Path & Concept cards
const BRIDGE_WORD: Record<string, string> = {
  "shared-hub": "shared hub", "verse-parallel": "verse parallel", "doctrinal-resonance": "doctrinal resonance",
  causal: "causal", doctrinal: "doctrinal", structural: "structural",
};
const LABELF: Face = { fam: "serif", weight: 400 };
const LOCF: Face = { fam: "mono", weight: 500 };
const TEXTF: Face = { fam: "sans", weight: 600, spacing: 0.14, upper: true };

/** a path node: numbered disc, ringed in its Sacred Text's accent (the start solid gilt, the end double-ringed) */
function pnode(ctx: Ctx, x: number, y: number, r: number, n: number, kind: "origin" | "end" | "step", accent: string): void {
  node(ctx, x, y, r, n, kind);
  if (kind === "origin") return;
  ctx.save();
  ctx.strokeStyle = accent;
  ctx.globalAlpha = 0.9;
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.arc(x, y, r - 2.2, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

/** one line of small caps (Sacred Text in its accent, then the tie that reached the node and its verse) */
function metaLine(ctx: Ctx, x: number, y: number, maxW: number, size: number, align: "left" | "center",
  parts: { text: string; face: Face; color: string; dot?: string }[]): void {
  const gap = size * 0.9;
  const widths = parts.map((pt) => measure(ctx, pt.face, size, pt.face.upper ? pt.text.toUpperCase() : pt.text) + (pt.dot ? size * 1.25 : 0));
  // drop trailing parts that do not fit; ellipsize the first if it alone is too wide
  let n = parts.length;
  while (n > 1 && widths.slice(0, n).reduce((a, b) => a + b, 0) + gap * (n - 1) > maxW) n--;
  let total = widths.slice(0, n).reduce((a, b) => a + b, 0) + gap * (n - 1);
  let cx = align === "center" ? x - Math.min(total, maxW) / 2 : x;
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  for (let i = 0; i < n; i++) {
    const pt = parts[i];
    let t = pt.face.upper ? pt.text.toUpperCase() : pt.text;
    if (pt.dot) {
      ctx.fillStyle = pt.dot;
      ctx.beginPath();
      ctx.arc(cx + size * 0.3, y, size * 0.3, 0, Math.PI * 2);
      ctx.fill();
      cx += size * 1.25;
    }
    const room = maxW - (cx - (align === "center" ? x - Math.min(total, maxW) / 2 : x));
    if (measure(ctx, pt.face, size, t) > room) t = ellipsize(ctx, pt.face, size, t, room);
    setFace(ctx, pt.face, size);
    ctx.fillStyle = pt.color;
    ctx.fillText(t, cx, y);
    cx += measure(ctx, pt.face, size, t) + gap;
    total = 0;
  }
}

interface PNode { label: string; text?: string; accent: string; bridge?: string; locus?: string | null; review?: boolean; i: number }
function pathNodes(s: PathCard): PNode[] {
  return [
    { label: s.from.label, text: s.from.text, accent: s.from.accent ?? s.accent ?? GILT, i: 0 },
    ...s.hops.map((h, j) => ({ label: h.label, text: h.text, accent: h.accent ?? GILT, bridge: h.bridge, locus: h.locus, review: h.review, i: j + 1 })),
  ];
}
/** all nodes, or head and tail around a "… N more …" marker */
function pickNodes(ns: PNode[], max: number): (PNode | { gap: number })[] {
  if (ns.length <= max) return ns;
  const head = Math.ceil((max - 1) / 2), tail = max - 1 - head;
  return [...ns.slice(0, head), { gap: ns.length - head - tail }, ...ns.slice(ns.length - tail)];
}

function drawPath(ctx: Ctx, fr: Frame, s: PathCard, top: number, bottom: number): void {
  const story = fr.story;
  const k = story ? 1 : 0.62;
  const nodes = pathNodes(s);
  const n = nodes.length;
  const head: Block[] = [
    { t: "text", face: TITLE, size: 64 * k, min: 22, color: TEXT, text: `${s.from.label} → ${s.to.label}`, lh: 1.1, gap: 0, maxLines: 2, keep: 3 },
    { t: "text", face: SMALL, size: 14.5 * k, min: 8.5, color: GILT, lh: 1.3, gap: 16 * k, maxLines: 1, keep: 1,
      text: `${s.hops.length} ${s.hops.length === 1 ? "hop" : "hops"} · ${s.texts.length} ${s.texts.length === 1 ? "Sacred Text" : "Sacred Texts"} · every hop cites a verse` },
  ];
  if (s.texts.length > 1) {
    head.push({ t: "text", face: ENI, size: 27 * k, min: 11, color: TEXT2, text: s.texts.join("  ·  "), lh: 1.35, gap: 12 * k, maxLines: story ? 2 : 1, keep: 0 });
  }
  const maxW = fr.right - fr.left;
  const headLaid = fit(ctx, head, maxW, story ? 300 : 132);
  const y1 = drawStack(ctx, headLaid, fr.W / 2, top, maxW) + (story ? 40 : 20);
  const areaH = bottom - y1;
  const thread = (dashed: boolean) => {
    ctx.strokeStyle = dashed ? "rgba(201,164,92,0.6)" : "rgba(201,164,92,0.8)";
    ctx.setLineDash(dashed ? [4, 5] : []);
  };
  if (story) {
    const rowsFit = Math.max(3, Math.floor(areaH / 84));
    const shown = pickNodes(nodes, Math.min(11, rowsFit));
    const rowH = Math.min(132, areaH / shown.length);
    const x0 = fr.left + 26, tx = fr.left + 80, tw = fr.right - tx;
    const ys = shown.map((_, j) => y1 + rowH * (j + 0.5));
    ctx.save();
    ctx.lineWidth = 1.6;
    for (let j = 0; j + 1 < shown.length; j++) {
      const nx = shown[j + 1];
      thread("gap" in shown[j] || "gap" in nx || !!(nx as PNode).review);
      ctx.beginPath();
      ctx.moveTo(x0, ys[j]);
      ctx.bezierCurveTo(x0 + 10, ys[j] + rowH * 0.35, x0 - 10, ys[j + 1] - rowH * 0.35, x0, ys[j + 1]);
      ctx.stroke();
    }
    ctx.restore();
    const r = Math.min(19, rowH * 0.22);
    shown.forEach((st, j) => {
      const y = ys[j];
      if ("gap" in st) {
        setFace(ctx, ENI, Math.min(24, rowH * 0.3));
        ctx.fillStyle = TEXT3;
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        ctx.fillText(`… ${st.gap} more ${st.gap === 1 ? "hop" : "hops"} …`, tx, y);
        ctx.fillStyle = GILT;
        ctx.beginPath();
        ctx.arc(x0, y, 3, 0, Math.PI * 2);
        ctx.fill();
        return;
      }
      pnode(ctx, x0, y, r, st.i + 1, st.i === 0 ? "origin" : st.i === n - 1 ? "end" : "step", st.accent);
      const ms = Math.min(13.5, rowH * 0.13);
      let ls = Math.min(30, rowH * 0.27);
      let lines = wrap(ctx, LABELF, ls, st.label, tw);
      while (lines.length > 1 && ls > 16) { ls -= 1; lines = wrap(ctx, LABELF, ls, st.label, tw); }
      if (lines.length > 2) lines = [lines[0], ellipsize(ctx, LABELF, ls, lines[1], tw)];
      const metaRows = (st.text ? 1 : 0) + (st.bridge ? 1 : 0);
      const blockH = lines.length * ls * 1.2 + metaRows * ms * 1.75;
      let ty = y - blockH / 2;
      setFace(ctx, LABELF, ls);
      ctx.fillStyle = TEXT;
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      for (const line of lines) { ctx.fillText(line, tx, ty); ty += ls * 1.2; }
      if (st.text) {
        metaLine(ctx, tx, ty + ms * 0.85, tw, ms, "left", [{ text: st.text, face: TEXTF, color: TEXT2, dot: st.accent }]);
        ty += ms * 1.75;
      }
      if (st.bridge) {
        metaLine(ctx, tx, ty + ms * 0.85, tw, ms, "left", [
          { text: `↳ ${BRIDGE_WORD[st.bridge] ?? st.bridge}`, face: SMALL, color: st.bridge === "causal" ? VERMILION : GILT },
          ...(st.locus ? [{ text: st.locus, face: LOCF, color: GILT2 }] : []),
        ]);
      }
    });
    return;
  }
  // landscape: the thread arches across the plate, labels alternating above and below
  const shown = pickNodes(nodes, 7);
  const m = shown.length;
  const x0 = fr.left + 64, x1 = fr.right - 64;
  const yMid = y1 + areaH / 2;
  const amp = Math.min(24, areaH * 0.09);
  const pts = shown.map((_, j) => {
    const t = m === 1 ? 0.5 : j / (m - 1);
    return { x: x0 + (x1 - x0) * t, y: yMid - amp * Math.sin(Math.PI * t) };
  });
  ctx.save();
  ctx.lineWidth = 1.4;
  for (let j = 0; j + 1 < m; j++) {
    const nx = shown[j + 1];
    thread("gap" in shown[j] || "gap" in nx || !!(nx as PNode).review);
    const a = pts[j], b = pts[j + 1];
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.quadraticCurveTo((a.x + b.x) / 2, (a.y + b.y) / 2 - amp * 0.35, b.x, b.y);
    ctx.stroke();
  }
  ctx.restore();
  const spacing = m > 1 ? (x1 - x0) / (m - 1) : x1 - x0;
  const boxW = Math.min(240, spacing * 1.7);
  const r = 13;
  const room = areaH / 2 - amp - r - 10;
  shown.forEach((st, j) => {
    const { x, y } = pts[j];
    if ("gap" in st) {
      ctx.fillStyle = GILT;
      ctx.beginPath();
      ctx.arc(x, y, 3, 0, Math.PI * 2);
      ctx.fill();
      setFace(ctx, ENI, 14);
      ctx.fillStyle = TEXT3;
      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      ctx.fillText(`… ${st.gap} more …`, x, y + 12);
      return;
    }
    pnode(ctx, x, y, r, st.i + 1, st.i === 0 ? "origin" : st.i === n - 1 ? "end" : "step", st.accent);
    const above = j % 2 === 0;
    const bx = Math.max(fr.left, Math.min(fr.right - boxW, x - boxW / 2));
    const cx = bx + boxW / 2;
    const ms = 9.5;
    const metaH = (st.text ? ms * 1.7 : 0) + (st.bridge ? ms * 1.7 : 0);
    let ls = 17;
    let lines = wrap(ctx, LABELF, ls, st.label, boxW);
    const fits = () => lines.length * ls * 1.2 + metaH <= room;
    while ((!fits() || lines.length > 2) && ls > 11) { ls -= 0.5; lines = wrap(ctx, LABELF, ls, st.label, boxW); }
    while (!fits() && lines.length > 1) {
      lines = lines.slice(0, -1);
      lines[lines.length - 1] = ellipsize(ctx, LABELF, ls, lines[lines.length - 1], boxW);
    }
    const blockH = lines.length * ls * 1.2 + metaH;
    let ty = above ? y - r - 10 - blockH : y + r + 10;
    setFace(ctx, LABELF, ls);
    ctx.fillStyle = TEXT;
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    for (const line of lines) { ctx.fillText(line, cx, ty); ty += ls * 1.2; }
    if (st.text) {
      metaLine(ctx, cx, ty + ms * 0.8, boxW, ms, "center", [{ text: st.text, face: TEXTF, color: TEXT2, dot: st.accent }]);
      ty += ms * 1.7;
    }
    if (st.bridge) {
      metaLine(ctx, cx, ty + ms * 0.8, boxW, ms, "center", [
        { text: BRIDGE_WORD[st.bridge] ?? st.bridge, face: SMALL, color: st.bridge === "causal" ? VERMILION : GILT },
        ...(st.locus ? [{ text: st.locus, face: LOCF, color: GILT2 }] : []),
      ]);
    }
  });
}

function drawConcept(ctx: Ctx, fr: Frame, s: ConceptCard, top: number, bottom: number): void {
  const story = fr.story;
  const k = story ? 1 : 0.6;
  const maxW = fr.right - fr.left;
  const head: Block[] = [
    { t: "text", face: TITLE, size: 128 * k, min: 36, color: TEXT, text: s.label, lh: 1.04, gap: 0, maxLines: 2, keep: 3 },
  ];
  if (s.dev) head.push({ t: "text", face: DEV, size: 48 * k, min: 18, color: TEXT2, text: s.dev, lh: 1.4, gap: 10 * k, maxLines: 1, keep: 2 });
  head.push({ t: "text", face: SMALL, size: 14.5 * k, min: 8.5, color: GILT, lh: 1.3, gap: 18 * k, maxLines: 1, keep: 1,
    text: `${s.kind} · across ${s.texts.length} ${s.texts.length === 1 ? "Sacred Text" : "Sacred Texts"} · each anchored to its verse` });
  head.push({ t: "rule", h: 16, gap: 24 * k, w: story ? 300 : 220 });
  const noteBlock: Block[] = s.note
    ? [{ t: "text", face: ENI, size: 24 * k, min: 10, color: TEXT3, text: s.note, lh: 1.42, gap: 0, maxLines: story ? 3 : 1, keep: 0 }]
    : [];
  const headLaid = fit(ctx, head, maxW, story ? 330 : 150);
  const y1 = drawStack(ctx, headLaid, fr.W / 2, top, maxW) + (story ? 30 : 14);
  // the note sits at the bottom of the plate when it fits
  let yEnd = bottom;
  if (noteBlock.length) {
    const nl = fit(ctx, noteBlock, maxW * 0.9, story ? 120 : 30);
    const nh = stackH(nl);
    if (bottom - y1 - nh > (story ? 380 : 120)) {
      drawStack(ctx, nl, fr.W / 2, bottom - nh, maxW * 0.9);
      yEnd = bottom - nh - (story ? 26 : 10);
    }
  }
  const rows = s.texts;
  const cols = !story && rows.length > 4 ? 2 : 1;
  const perCol = Math.ceil(rows.length / cols);
  const areaH = yEnd - y1;
  const rowH = Math.max(story ? 40 : 24, Math.min(story ? 86 : 44, areaH / Math.max(1, perCol)));
  const shownPerCol = Math.max(1, Math.floor(areaH / rowH));
  const colGap = 44;
  const colW = cols === 2 ? (maxW - colGap) / 2 : Math.min(maxW, story ? maxW : maxW * 0.78);
  const x0 = cols === 2 ? fr.left : fr.W / 2 - colW / 2;
  const ts = Math.min(story ? 32 : 19, rowH * 0.42);
  const ls = Math.min(story ? 18 : 12.5, rowH * 0.28);
  const usedH = Math.min(perCol, shownPerCol) * rowH;
  const yStart = y1 + Math.max(0, (areaH - usedH) / 2);
  let hidden = 0;
  rows.forEach((row, i) => {
    const c = Math.floor(i / perCol), j = i % perCol;
    if (j >= shownPerCol) { hidden++; return; }
    const x = x0 + c * (colW + colGap), y = yStart + rowH * (j + 0.5);
    // hairline under each row
    ctx.save();
    ctx.strokeStyle = "rgba(201,164,92,0.18)";
    ctx.lineWidth = 0.75;
    ctx.beginPath();
    ctx.moveTo(x, y + rowH / 2 - 1);
    ctx.lineTo(x + colW, y + rowH / 2 - 1);
    ctx.stroke();
    ctx.restore();
    // ordinal, accent dot, text title, locus pill at the right
    const ORD: Face = { fam: "sans", weight: 600, spacing: 0.04 };
    setFace(ctx, ORD, ts * 0.52);
    ctx.fillStyle = GILT;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    const ord = String(i + 1).padStart(2, "0");
    ctx.fillText(ord, x, y + 1);
    const ow = measure(ctx, ORD, ts * 0.52, "00") + ts * 0.62;
    ctx.fillStyle = row.accent ?? GILT;
    ctx.beginPath();
    ctx.arc(x + ow + ts * 0.18, y, ts * 0.2, 0, Math.PI * 2);
    ctx.fill();
    const lw = row.locus ? measure(ctx, LOCF, ls, row.locus) + 6 : 0;
    const tx = x + ow + ts * 0.75;
    const room = colW - (tx - x) - lw - 14;
    let t = row.title;
    if (measure(ctx, LABELF, ts, t) > room) t = ellipsize(ctx, LABELF, ts, t, room);
    setFace(ctx, LABELF, ts);
    ctx.fillStyle = TEXT;
    ctx.fillText(t, tx, y + 1);
    if (row.locus) {
      setFace(ctx, LOCF, ls);
      ctx.fillStyle = GILT2;
      ctx.textAlign = "right";
      ctx.fillText(row.locus, x + colW, y + 1);
    }
  });
  if (hidden) {
    setFace(ctx, ENI, story ? 20 : 13);
    ctx.fillStyle = TEXT3;
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    ctx.fillText(`… and ${hidden} more`, fr.W / 2, yStart + usedH + 6);
  }
}

function facesOf(spec: BookplateSpec): [Face, string][] {
  if (spec.type === "path") {
    const labels = [spec.from.label, ...spec.hops.map((h) => h.label)].join(" ");
    const base0: [Face, string][] = [[EYEBROW, "SŪTRA PATH · HOPS"], [PILL, "0123456789 hops"], [COLO, "VIŚVARŪPA"], [HOSTF, HOST]];
    return [...base0, [TITLE, `${spec.from.label} → ${spec.to.label}`], [SMALL, "HOPS SACRED TEXTS SHARED HUB VERSE PARALLEL DOCTRINAL RESONANCE CAUSAL STRUCTURAL ↳"],
      [ENI, `${spec.texts.join(" ")}… more …`], [LABELF, labels], [TEXTF, spec.texts.join(" ").toUpperCase()],
      [LOCF, spec.hops.map((h) => h.locus ?? "").join(" ") || "a"], [{ fam: "sans", weight: 600 }, "0123456789"],
      [{ fam: "display", weight: 600 }, "0123456789"]];
  }
  if (spec.type === "concept") {
    const base0: [Face, string][] = [[EYEBROW, `${spec.kind} SACRED TEXTS`.toUpperCase()], [PILL, "0123456789 texts"], [COLO, "VIŚVARŪPA"], [HOSTF, HOST]];
    return [...base0, [TITLE, `${spec.label}`], ...(spec.dev ? [[DEV, spec.dev] as [Face, string]] : []), [SMALL, "ACROSS SACRED TEXTS EACH ANCHORED TO ITS VERSE"],
      [LABELF, spec.texts.map((t) => t.title).join(" ")], [LOCF, spec.texts.map((t) => t.locus ?? "").join(" ") || "a"],
      [{ fam: "sans", weight: 600, spacing: 0.04 }, "0123456789"], [ENI, `${spec.note ?? ""} … and more`]];
  }
  const base: [Face, string][] = [[EYEBROW, spec.packTitle.toUpperCase()], [PILL, "bg:2.19"], [COLO, "VIŚVARŪPA"], [HOSTF, HOST]];
  if (spec.type === "verse") {
    return [...base, [SPEAK, `${spec.speaker ?? ""}${spec.addressee ?? ""}`.toUpperCase() || "A"], [DEV, spec.dev ?? "अ"],
      [IAST, spec.iast ?? "ā"], [EN, `${spec.en ?? ""}${(spec.linked ?? []).join(" ")}` || "a"], [ENI, `${spec.unitLabel ?? ""}${spec.note ?? ""}` || "a"],
      [SMALL, `${spec.enBy ?? ""}LINKED`.toUpperCase()], [MONO, spec.bridges?.join(" ") || "a"], [ARROW, "↔"], [TITLE5, spec.packTitle]];
  }
  if (spec.type === "chain") {
    return [...base, [TITLE, `${spec.title}${spec.steps.map((s) => s.label).join(" ")}`], [SMALL, "HOPS"], [{ fam: "serif", weight: 400 }, spec.steps.map((s) => s.label).join(" ")],
      [ENI, "… more …"], [{ fam: "mono", weight: 500 }, spec.steps.map((s) => s.locus ?? "").join(" ")], [{ fam: "sans", weight: 600 }, "0123456789"]];
  }
  return [...base, [TITLE, `${spec.label}0123456789`], [MONO, spec.id], [SMALL, "CITED CONNECTIONS"], [ENI, (spec.texts ?? []).join(" ")], [EN, spec.note ?? "a"]];
}

/**
 * Draw a card. `canvas` null → a fresh canvas. `scale` is the pixel density (2 for export; a fraction for previews):
 * the layout is identical at every scale, so the popover preview is an exact miniature of the PNG.
 */
export async function renderBookplate(canvas: HTMLCanvasElement | null, spec0: BookplateSpec, format: CardFormat,
  scale = EXPORT_SCALE): Promise<HTMLCanvasElement> {
  const spec = spec0;
  const { w: W, h: H } = FORMATS[format];
  const story = format === "story";
  const [logo] = await Promise.all([emblem(), loadFonts(facesOf(spec))]);
  const c = canvas ?? document.createElement("canvas");
  c.width = Math.round(W * scale);
  c.height = Math.round(H * scale);
  const ctx = c.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D is not available");
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.imageSmoothingQuality = "high";
  const accent = spec.accent || GILT;
  const faint = spec.type === "chain" || spec.type === "path"; // a drawn thread wants a quieter watermark
  const roomy = spec.type === "entity" || spec.type === "concept";
  const mark = story
    ? { cx: W / 2, cy: H * (roomy ? 0.44 : 0.47), d: W * (roomy ? 0.86 : 0.8), alpha: faint ? 0.04 : 0.065 }
    : roomy
      ? { cx: W / 2, cy: H * 0.5, d: H * 0.92, alpha: 0.075 }
      : { cx: W / 2, cy: H * 0.52, d: H * 0.86, alpha: faint ? 0.04 : 0.06 };
  const fr = chrome(ctx, W, H, scale, story, logo, mark);
  const colTop = colophon(ctx, fr);
  const maxW = fr.right - fr.left;

  if (spec.type === "verse") {
    const top = header(ctx, fr, [spec.packTitle, spec.unitLabel && (spec.dev || spec.iast) ? spec.unitLabel.split(" · ")[0] : null].filter(Boolean).join(" · "), spec.locus, accent);
    const avail = colTop - top - (story ? 30 : 14);
    const laid = fit(ctx, verseBlocks(spec, story), maxW, avail, story ? 0.72 : 0.8);
    const h = stackH(laid);
    drawStack(ctx, laid, W / 2, top + Math.max(0, (avail - h) * 0.46), maxW);
  } else if (spec.type === "entity") {
    const top = header(ctx, fr, `${spec.kind} · ${spec.packTitle}`, spec.first ?? null, accent, spec.first ? "first cited" : undefined);
    const avail = colTop - top - (story ? 30 : 14);
    const laid = fit(ctx, entityBlocks(spec, story), maxW, avail, story ? 0.66 : 0.8);
    const h = stackH(laid);
    drawStack(ctx, laid, W / 2, top + Math.max(0, (avail - h) * 0.44), maxW);
  } else if (spec.type === "path") {
    const top = header(ctx, fr, `Sūtra Path · ${spec.packTitle}`, `${spec.hops.length} ${spec.hops.length === 1 ? "hop" : "hops"}`, accent);
    drawPath(ctx, fr, spec, top + (story ? 14 : 4), colTop - (story ? 26 : 10));
  } else if (spec.type === "concept") {
    const top = header(ctx, fr, `Concept evolution · ${spec.packTitle}`, `${spec.texts.length} texts`, accent);
    drawConcept(ctx, fr, spec, top + (story ? 26 : 8), colTop - (story ? 26 : 10));
  } else {
    const top = header(ctx, fr, `Karma chain · ${spec.packTitle}`, spec.id, accent);
    drawChain(ctx, fr, spec, top + (story ? 14 : 4), colTop - (story ? 26 : 10));
  }
  return c;
}

export async function bookplateBlob(spec: BookplateSpec, format: CardFormat): Promise<Blob> {
  const c = await renderBookplate(null, spec, format, EXPORT_SCALE);
  return new Promise<Blob>((resolve, reject) =>
    c.toBlob((b) => (b ? resolve(b) : reject(new Error("PNG encoding failed"))), "image/png"));
}

export function bookplateFilename(spec: BookplateSpec, format: CardFormat): string {
  const key = spec.type === "verse" ? spec.locus : spec.type === "chain" ? `${spec.slug ?? ""}-${spec.id}`
    : spec.type === "path" ? `path-${spec.from.label}-${spec.to.label}` : spec.type === "concept" ? `concept-${spec.hubId.split("/").pop()}` : spec.id;
  const safe = key.normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-zA-Z0-9.]+/g, "-").replace(/^-+|-+$/g, "");
  return `visvarupa-${safe || spec.type}-${format}.png`;
}

export async function downloadBookplate(spec: BookplateSpec, format: CardFormat, filename = bookplateFilename(spec, format)): Promise<Blob> {
  const blob = await bookplateBlob(spec, format);
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  return blob;
}
