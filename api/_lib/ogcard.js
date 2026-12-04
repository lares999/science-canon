// Open Graph share cards (1200×630 PNG) for /api/og: a data-agnostic card spec → SVG → PNG.
//
// Text is shaped by HarfBuzz (harfbuzzjs – the shaper Chrome uses) and drawn as glyph outlines, so Devanāgarī
// conjuncts, reph and mātrās come out exactly as in the browser; resvg (wasm) only rasterises paths. resvg's own text
// layout is not used: in resvg-wasm 2.6.2 it drops the advances of Devanāgarī clusters (spaces and the ā-mātrā
// collapse). No system fonts: the site's typefaces are vendored as small OFL subsets in api/_og/fonts/
// (pipeline/scripts/make_og_fonts.py), and every line is measured from its shaped advances, wrapped and fitted before
// it is drawn – nothing overflows the plate.
//
// The caller (api/og.js) owns the data: it resolves a verse / entity / hub / chain / pack into an OgCard. This module
// only composes the obsidian-and-gold plate: radial vignette, faint paper mottling, double antique-gold hairline frame
// with architectural corner ticks, the emblem watermark and the colophon.
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { initWasm, Resvg } from "@resvg/resvg-wasm";
import * as hb from "harfbuzzjs";

/** @typedef {{
 *  type: "home"|"verse"|"entity"|"hub"|"chain"|"pack"|"page",
 *  eyebrow?: string,
 *  title: string,
 *  subtitle?: string,
 *  dev?: string,
 *  iast?: string,
 *  en?: string, enBy?: string,
 *  locus?: string,
 *  bridges?: string[],
 *  stats?: {value: string, label: string}[],
 *  steps?: {label: string, locus?: string}[],
 *  accent?: string,
 *  footer?: string
 * }} OgCard */

export const OG_WIDTH = 1200;
export const OG_HEIGHT = 630;
const W = OG_WIDTH, H = OG_HEIGHT;

// ── palette (web/src/styles.css, dark tokens) ────────────────────────────────────────────────────────────────────
const C = {
  bg: "#0b0a08", text: "#ece4d1", text2: "#c3b9a4", text3: "#8f8775", text4: "#5f594d",
  gilt: "#c9a45c", gilt2: "#e3c584",
};

// ── files: Vercel sees includeFiles under cwd (= project root); local runs fall back to this module's location ──
const ROOT_FROM_MODULE = fileURLToPath(new URL("../../", import.meta.url));
function resolveFile(rel) {
  for (const base of [process.cwd(), ROOT_FROM_MODULE]) {
    const p = path.join(base, rel);
    if (existsSync(p)) return p;
  }
  throw new Error(`ogcard: missing ${rel}`);
}
function resolveWasm() {
  const direct = path.join(process.cwd(), "node_modules/@resvg/resvg-wasm/index_bg.wasm");
  if (existsSync(direct)) return direct;
  return createRequire(import.meta.url).resolve("@resvg/resvg-wasm/index_bg.wasm");
}

// ── faces: shaped with HarfBuzz; a code point a face lacks falls back along `fallback` ───────────────────────────
const FACE_FILES = {
  display: "api/_og/fonts/cormorant-500.ttf", // Cormorant Garamond 500: titles, stats
  italic: "api/_og/fonts/cormorant-italic-500.ttf", // Cormorant Garamond italic: IAST, subtitles
  serif: "api/_og/fonts/source-serif-4-400.ttf", // Source Serif 4: English
  mono: "api/_og/fonts/ibm-plex-mono-500.ttf", // IBM Plex Mono: loci, small caps, colophon
  deva: "api/_og/fonts/tiro-devanagari-sanskrit.ttf", // Tiro Devanagari Sanskrit
};
const FALLBACK = {
  display: ["serif", "deva", "mono"], italic: ["display", "serif", "deva", "mono"], serif: ["display", "deva", "mono"],
  mono: ["serif", "display", "deva"], deva: ["display", "serif", "mono"],
};
const FEATURES = { display: ["lnum"], italic: ["lnum"] };

let faceState = null;
function faces() {
  if (!faceState) {
    faceState = {};
    for (const [key, rel] of Object.entries(FACE_FILES)) {
      const face = new hb.Face(new hb.Blob(readFileSync(resolveFile(rel))));
      const font = new hb.Font(face);
      const upem = face.upem;
      const ext = font.hExtents();
      faceState[key] = {
        key, font, upem, asc: ext.ascender / upem, desc: -ext.descender / upem,
        cps: new Set(face.collectUnicodes()),
        features: (FEATURES[key] ?? []).map((t) => new hb.Feature(t, 1)),
        shaped: new Map(), paths: new Map(),
      };
    }
  }
  return faceState;
}

let wasmReady = null;
function ready() {
  return (wasmReady ??= initWasm(readFileSync(resolveWasm())).catch((e) => {
    // a second initWasm in the same isolate (hot reload) is harmless; anything else is a real failure
    if (!/already initialized/i.test(String(e?.message ?? e))) {
      wasmReady = null;
      throw e;
    }
  }));
}

let emblemUri = null;
function emblem() {
  if (emblemUri === null) {
    try {
      emblemUri = `data:image/png;base64,${readFileSync(resolveFile("api/_og/emblem.png")).toString("base64")}`;
    } catch {
      emblemUri = "";
    }
  }
  return emblemUri;
}

// ── shaping ─────────────────────────────────────────────────────────────────────────────────────────────────────
const MARK = /\p{M}|[‌‍]/u;

/** split `text` into runs of one face each: a mark stays with its base; a missing letter tries its NFD form in the
 *  same face (Plex Mono has R + U+0323 but no precomposed Ṛ), then the fallback chain */
function segment(text, key) {
  const F = faces();
  const out = [];
  let cur = null;
  const push = (k, s) => {
    if (cur && cur.key === k) cur.text += s;
    else out.push((cur = { key: k, text: s }));
  };
  for (const ch of text) {
    const cp = ch.codePointAt(0);
    if (cur && MARK.test(ch) && F[cur.key].cps.has(cp)) {
      cur.text += ch;
      continue;
    }
    if (F[key].cps.has(cp) || ch === " ") {
      push(key, ch);
      continue;
    }
    const nfd = ch.normalize("NFD");
    if (nfd !== ch && [...nfd].every((c) => F[key].cps.has(c.codePointAt(0)))) {
      push(key, nfd);
      continue;
    }
    push(FALLBACK[key].find((k) => F[k].cps.has(cp)) ?? key, ch);
  }
  return out;
}

/** HarfBuzz-shape one run in one face (cached): glyph ids, advances, offsets in font units, cluster ids */
function shapeRun(key, text) {
  const f = faces()[key];
  let r = f.shaped.get(text);
  if (!r) {
    const buf = new hb.Buffer();
    buf.addText(text);
    buf.guessSegmentProperties();
    hb.shape(f.font, buf, f.features);
    const infos = buf.getGlyphInfos(), pos = buf.getGlyphPositions();
    r = infos.map((g, i) => ({ g: g.codepoint, cl: g.cluster, ax: pos[i].xAdvance, dx: pos[i].xOffset, dy: pos[i].yOffset }));
    buf.destroy?.();
    if (f.shaped.size > 4000) f.shaped.clear();
    f.shaped.set(text, r);
  }
  return r;
}

/** lay out a string: glyphs with pen positions in px (relative to the start) and the total advance */
function layout(text, key, size, ls = 0) {
  const F = faces();
  const glyphs = [];
  let x = 0, clusters = 0;
  for (const seg of segment(text, key)) {
    const f = F[seg.key];
    const k = size / f.upem;
    let lastCl = -1;
    for (const g of shapeRun(seg.key, seg.text)) {
      if (g.cl !== lastCl) {
        if (clusters++ > 0) x += ls;
        lastCl = g.cl;
      }
      glyphs.push({ key: seg.key, g: g.g, x: x + g.dx * k, y: -g.dy * k, k });
      x += g.ax * k;
    }
  }
  return { glyphs, width: x };
}

const measure = (s, key, size, ls = 0) => layout(s, key, size, ls).width;

// glyph outlines used by the card being drawn → <defs>; `<use>` places them (a glyph repeated costs one path)
let used = null;
function glyphRef(key, g) {
  const f = faces()[key];
  const id = `${key[0]}${key[1]}${g}`;
  if (!used.has(id)) {
    let d = f.paths.get(g);
    if (d === undefined) {
      d = f.font.glyphToPath(g) || "";
      f.paths.set(g, d);
    }
    used.set(id, d);
  }
  return used.get(id) ? id : null;
}

/** one line of shaped text as SVG: `x` / `y` = anchor point on the baseline */
function textSvg(s, { x, y, key, size, fill, anchor = "start", ls = 0, opacity }) {
  if (!s) return "";
  const { glyphs, width } = layout(s, key, size, ls);
  const x0 = anchor === "middle" ? x - width / 2 : anchor === "end" ? x - width : x;
  const parts = [];
  for (const gl of glyphs) {
    const id = glyphRef(gl.key, gl.g);
    if (!id) continue;
    parts.push(`<use href="#${id}" transform="translate(${r2(x0 + gl.x)} ${r2(y + gl.y)}) scale(${r4(gl.k)} ${r4(-gl.k)})"/>`);
  }
  return `<g fill="${fill}"${opacity != null ? ` fill-opacity="${opacity}"` : ""}>${parts.join("")}</g>`;
}

const r2 = (n) => Math.round(n * 100) / 100;
const r4 = (n) => Math.round(n * 10000) / 10000;
const round = (n) => Math.round(n * 10) / 10;

// ── text helpers: clean, wrap, ellipsize, fit, draw blocks ──────────────────────────────────────────────────────
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const clean = (s) => String(s ?? "").normalize("NFC").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").replace(/[ \t]+/g, " ").trim();
const upper = (s) => clean(s).toLocaleUpperCase("en");

/** greedy word wrap on shaped widths; a word wider than the box breaks by grapheme */
function wrap(text, key, size, width, ls = 0) {
  const out = [];
  for (const para of String(text).split("\n")) {
    const words = para.split(" ").filter(Boolean);
    let line = "";
    for (const w of words) {
      const cand = line ? `${line} ${w}` : w;
      if (measure(cand, key, size, ls) <= width) {
        line = cand;
        continue;
      }
      if (line) out.push(line);
      if (measure(w, key, size, ls) <= width) line = w;
      else {
        let part = "";
        for (const g of graphemes(w)) {
          if (part && measure(part + g, key, size, ls) > width) {
            out.push(part);
            part = g;
          } else part += g;
        }
        line = part;
      }
    }
    if (line) out.push(line);
  }
  return out;
}

const SEG = typeof Intl !== "undefined" && Intl.Segmenter ? new Intl.Segmenter("en", { granularity: "grapheme" }) : null;
const graphemes = (s) => (SEG ? [...SEG.segment(s)].map((x) => x.segment) : [...s]);

/** cut `s` to fit `width`, ending in an ellipsis */
function ellipsize(s, key, size, width, ls = 0) {
  if (measure(s, key, size, ls) <= width) return s;
  const gs = graphemes(s);
  const cut = (k) => `${gs.slice(0, k).join("").trimEnd().replace(/[\s,;:·–—|।-]+$/u, "")}…`;
  let lo = 0, hi = gs.length; // binary search the longest prefix that fits with its ellipsis
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (measure(cut(mid), key, size, ls) <= width) lo = mid;
    else hi = mid - 1;
  }
  return cut(lo);
}

/** shrink from `max` to `min` until the text wraps into `maxLines`; at `min` the last line is ellipsized */
function fit(text, { key, max, min, width, maxLines, ls = 0 }) {
  for (let size = max; ; size = Math.max(min, Math.floor(size * 0.94 * 10) / 10)) {
    const lines = wrap(text, key, size, width, ls);
    if (lines.length <= maxLines) return { key, size, lines, ls };
    if (size <= min) {
      const kept = lines.slice(0, maxLines);
      kept[maxLines - 1] = ellipsize(`${kept[maxLines - 1]} ${lines.slice(maxLines).join(" ")}`, key, size, width, ls);
      return { key, size, lines: kept, ls };
    }
  }
}

/** draw a fitted block; `y` is the top of the block. Returns [svg, blockHeight]. */
function block(b, { x, y, lh, fill, anchor = "start", opacity }) {
  const f = faces()[b.key];
  const base = y + f.asc * b.size * 0.9;
  const step = lh * b.size;
  const svg = b.lines.map((t, i) => textSvg(t, { x, y: base + i * step, key: b.key, size: b.size, fill, anchor, ls: b.ls, opacity })).join("");
  const height = b.lines.length ? (b.lines.length - 1) * step + (f.asc * 0.9 + f.desc * 0.8) * b.size : 0;
  return [svg, height];
}

// ── plate: background, vignette, paper, frame, emblem, colophon ─────────────────────────────────────────────────
function plate(card, emblemAt) {
  const em = emblem();
  const e = emblemAt;
  return [
    `<defs>`,
    `<radialGradient id="glow" cx="50%" cy="40%" r="62%"><stop offset="0" stop-color="${C.gilt}" stop-opacity="0.085"/><stop offset="0.55" stop-color="${C.gilt}" stop-opacity="0.022"/><stop offset="1" stop-color="${C.gilt}" stop-opacity="0"/></radialGradient>`,
    `<radialGradient id="vig" cx="50%" cy="48%" r="74%"><stop offset="0.56" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="0.6"/></radialGradient>`,
    `</defs>`,
    // No full-plate paper grain here (the browser bookplate cards carry it): any per-pixel texture doubles the PNG
    // (~185 KB → 300–360 KB, past WhatsApp's ~300 KB preview limit) and quadruples render time.
    `<rect width="${W}" height="${H}" fill="${C.bg}"/>`,
    `<rect width="${W}" height="${H}" fill="url(#glow)"/>`,
    em && e ? `<image href="${em}" x="${e.x}" y="${e.y}" width="${e.size}" height="${e.size}" opacity="${e.opacity ?? 0.07}" preserveAspectRatio="xMidYMid meet"/>` : "",
    `<rect width="${W}" height="${H}" fill="url(#vig)"/>`,
    frame(),
    colophon(card.footer),
  ].join("");
}

function frame() {
  const o = 22, i = 30, t = 26;
  const ticks = [[o, o, 1, 1], [W - o, o, -1, 1], [o, H - o, 1, -1], [W - o, H - o, -1, -1]]
    .map(([x, y, sx, sy]) => `<path d="M${x} ${y + sy * t}V${y}H${x + sx * t}" fill="none" stroke="${C.gilt}" stroke-width="2"/>`
      + `<rect x="${x + sx * 7 - 2.5}" y="${y + sy * 7 - 2.5}" width="5" height="5" fill="${C.gilt}" fill-opacity="0.85" transform="rotate(45 ${x + sx * 7} ${y + sy * 7})"/>`)
    .join("");
  return `<rect x="${o + 0.5}" y="${o + 0.5}" width="${W - 2 * o - 1}" height="${H - 2 * o - 1}" fill="none" stroke="${C.gilt}" stroke-opacity="0.46"/>`
    + `<rect x="${i + 0.5}" y="${i + 0.5}" width="${W - 2 * i - 1}" height="${H - 2 * i - 1}" fill="none" stroke="${C.gilt}" stroke-opacity="0.16"/>`
    + ticks;
}

function colophon(footer) {
  const size = 12.5, ls = 3.6, max = 760;
  const text = ellipsize(upper(footer || "Viśvarūpa · visvarupa.vercel.app"), "mono", size, max, ls);
  const w = measure(text, "mono", size, ls);
  const y = H - 52, rule = 70;
  return textSvg(text, { x: W / 2, y, key: "mono", size, ls, fill: C.text3, anchor: "middle" })
    + `<path d="M${round(W / 2 - w / 2 - 22 - rule)} ${y - 4.5}h${rule}M${round(W / 2 + w / 2 + 22)} ${y - 4.5}h${rule}" stroke="${C.gilt}" stroke-opacity="0.5"/>`;
}

// ── shared pieces ───────────────────────────────────────────────────────────────────────────────────────────────
function eyebrow(text, { x, y, width, anchor = "start", fill = C.gilt, size = 14 }) {
  const ls = 0.2 * size;
  return textSvg(ellipsize(upper(text), "mono", size, width, ls), { x, y, key: "mono", size, ls, fill, anchor });
}

/** locus pill (mono, gilt hairline, a small accent lozenge); returns [svg, width] */
function pill(text, { x, y, accent, size = 18, label }) {
  const t = clean(text);
  const lab = label ? upper(label) : "";
  const labW = lab ? measure(lab, "mono", 11, 2) + 12 : 0;
  const w = Math.round(measure(t, "mono", size) + 50 + labW);
  const h = Math.round(size * 2);
  const cy = y + h / 2;
  return [
    `<rect x="${x + 0.5}" y="${y + 0.5}" width="${w}" height="${h}" rx="${h / 2}" fill="${C.gilt}" fill-opacity="0.07" stroke="${C.gilt}" stroke-opacity="0.6"/>`
    + `<rect x="${x + 17}" y="${cy - 3.5}" width="7" height="7" fill="${accent}" transform="rotate(45 ${x + 20.5} ${cy})"/>`
    + (lab ? textSvg(lab, { x: x + 34, y: cy + 4, key: "mono", size: 11, ls: 2, fill: C.text3 }) : "")
    + textSvg(t, { x: x + 34 + labW, y: cy + size * 0.36, key: "mono", size, fill: C.gilt2 }),
    w,
  ];
}

/** a row of up to 4 stat cells (value in Cormorant lining figures, label in mono caps) */
function statsRow(stats, { y, x0, x1, align = "center" }) {
  const cells = (stats ?? []).filter((s) => s && clean(s.value)).slice(0, 4);
  if (!cells.length) return "";
  const cw = (x1 - x0) / cells.length;
  return cells.map((s, i) => {
    const centre = align === "center";
    const cx = centre ? x0 + cw * (i + 0.5) : x0 + cw * i + (i ? 22 : 0);
    const room = cw - (centre ? 24 : 34);
    const anchor = centre ? "middle" : "start";
    const val = fit(clean(s.value), { key: "display", max: 48, min: 24, width: room, maxLines: 1 });
    const lab = ellipsize(upper(s.label), "mono", 11.5, room, 2.4);
    const divider = i > 0 ? `<path d="M${round(x0 + cw * i)} ${y - 4}v62" stroke="${C.gilt}" stroke-opacity="0.24"/>` : "";
    return divider
      + textSvg(val.lines[0], { x: cx, y: y + 36, key: "display", size: val.size, fill: C.gilt2, anchor })
      + textSvg(lab, { x: cx, y: y + 60, key: "mono", size: 11.5, ls: 2.4, fill: C.text3, anchor });
  }).join("");
}

function bridgeLine(bridges, { x, y, width, anchor = "start" }) {
  const list = (bridges ?? []).map(clean).filter(Boolean);
  if (!list.length) return "";
  const size = 15, ls = 0.4, icon = 26;
  const text = ellipsize(list.join("  ·  "), "mono", size, width - icon - 12, ls);
  const tw = measure(text, "mono", size, ls) + icon + 12;
  const x0 = anchor === "middle" ? x - tw / 2 : anchor === "end" ? x - tw : x;
  const cy = y - size * 0.34;
  // ↔ drawn as a gilt double arrow (the mono face has none, and a fallback glyph sits too small)
  const arrow = `<path d="M${round(x0 + 1)} ${round(cy)}h${icon - 2}M${round(x0 + 6)} ${round(cy - 4.5)}l-5 4.5 5 4.5M${round(x0 + icon - 6)} ${round(cy - 4.5)}l5 4.5-5 4.5" fill="none" stroke="${C.gilt}" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>`;
  return arrow + textSvg(text, { x: x0 + icon + 12, y, key: "mono", size, ls, fill: C.gilt });
}

/** half-verses: the caller's line breaks, else a break after each daṇḍa / "|" that is followed by more text */
function verseLines(s, dandaRe) {
  const t = String(s ?? "").normalize("NFC").trim();
  if (!t) return "";
  const raw = t.includes("\n") ? t.split("\n") : t.replace(dandaRe, "$1\n").split("\n");
  return raw.map(clean).filter(Boolean).join("\n");
}

// ── layouts ─────────────────────────────────────────────────────────────────────────────────────────────────────
const MX = 84; // inner margin
const TOP = 82;
const BOTTOM = H - 92; // above the colophon

function layoutHome(card) {
  const accent = card.accent || C.gilt;
  const parts = [eyebrow(card.eyebrow || "The cosmic form of Indian knowledge", { x: W / 2, y: 128, width: 900, anchor: "middle" }),
    `<path d="M${W / 2 - 34} 146h68" stroke="${accent}" stroke-opacity="0.85"/>`];
  const t = fit(clean(card.title), { key: "display", max: 150, min: 64, width: 960, maxLines: 1 });
  const [ts, th] = block(t, { x: W / 2, y: 166, lh: 1, fill: C.text, anchor: "middle" });
  parts.push(ts);
  let y = 166 + th + 14;
  if (card.subtitle) {
    const s = fit(clean(card.subtitle), { key: "italic", max: 34, min: 22, width: 980, maxLines: 2 });
    const [ss, sh] = block(s, { x: W / 2, y, lh: 1.2, fill: C.text2, anchor: "middle" });
    parts.push(ss);
    y += sh + 30;
  }
  if (card.stats?.length) parts.push(statsRow(card.stats, { y: Math.max(y + 6, 410), x0: 150, x1: W - 150 }));
  return plate(card, { x: W / 2 - 250, y: 58, size: 500, opacity: 0.07 }) + parts.join("");
}

function layoutVerse(card) {
  const accent = card.accent || C.gilt;
  const parts = [];
  const width = W - 2 * MX;
  let x = MX;
  if (card.locus) {
    const [ps, pw] = pill(card.locus, { x, y: TOP - 4, accent });
    parts.push(ps);
    x += pw + 22;
  }
  const title = fit(clean(card.title), { key: "display", max: 34, min: 22, width: W - MX - x, maxLines: 1 });
  parts.push(block(title, { x, y: TOP - 1, lh: 1, fill: C.text })[0]);
  if (card.eyebrow) parts.push(eyebrow(card.eyebrow, { x: MX, y: TOP + 68, width, size: 13, fill: C.text3 }));

  // body: Devanāgarī · IAST · English, shrunk together until the whole block fits between header and badge line
  const top = TOP + 96;
  const bottom = (card.bridges?.length ? BOTTOM - 44 : BOTTOM) - 4;
  const dev = verseLines(card.dev, /([।॥]+[\s०-९\d.]*[।॥]*)\s+(?=\S)/gu);
  const iast = verseLines(card.iast, /(\|\|?[\s\d.]*\|*)\s+(?=\S)/g);
  const en = clean(card.en);
  const fallback = !dev && !iast && !en ? clean(card.subtitle) : "";
  const by = card.enBy && en ? 30 : 0;
  // the largest scale (up to 1.3×) at which the whole body fits, then centred in the space it has
  const compose = (k) => {
    const blocks = [];
    if (dev) blocks.push([fit(dev, { key: "deva", max: 44 * k, min: 20, width, maxLines: 4 }), 1.5, C.text, 14 * k]);
    if (iast) blocks.push([fit(iast, { key: "italic", max: 30 * k, min: 17, width, maxLines: 4 }), 1.2, C.text2, 22 * k]);
    if (en) blocks.push([fit(`“${en}”`, { key: "serif", max: 24 * k, min: 15, width, maxLines: dev || iast ? 3 : 6 }), 1.4, C.text2, 12 * k]);
    if (fallback) blocks.push([fit(fallback, { key: "italic", max: 38 * k, min: 20, width, maxLines: 4 }), 1.22, C.text2, 0]);
    const heights = blocks.map(([b, lh]) => block(b, { x: 0, y: 0, lh, fill: "" })[1]);
    const total = heights.reduce((a, h, i) => a + h + (i < blocks.length - 1 ? blocks[i][3] : 0), 0) + by;
    return { blocks, heights, total };
  };
  let comp = null;
  for (let k = 1.3; k >= 0.5; k -= 0.05) {
    comp = compose(k);
    if (comp.total <= bottom - top) break;
  }
  let y = top + Math.max(0, (bottom - top - comp.total) * 0.42);
  comp.blocks.forEach(([b, lh, fill, gap], i) => {
    parts.push(block(b, { x: MX, y, lh, fill })[0]);
    y += comp.heights[i] + gap;
  });
  if (by) parts.push(eyebrow(`— ${card.enBy}`, { x: MX, y: Math.min(y + 18, bottom), width, size: 12, fill: C.text3 }));
  if (card.bridges?.length) parts.push(bridgeLine(card.bridges, { x: MX, y: BOTTOM - 12, width }));
  return plate(card, { x: W - 430, y: 120, size: 380, opacity: 0.06 }) + parts.join("");
}

function layoutFigure(card) {
  // entity · hub · pack · page: eyebrow, a grand title, a subtitle, a stats row, optional locus pill + bridges
  const accent = card.accent || C.gilt;
  const parts = [];
  const width = W - 2 * MX;
  const dflt = { pack: "Sacred Text", hub: "Across the Sacred Texts", entity: "Entity", page: "Viśvarūpa" }[card.type] ?? "";
  parts.push(eyebrow(card.eyebrow || dflt, { x: MX, y: TOP + 34, width }));
  parts.push(`<path d="M${MX} ${TOP + 52}h56" stroke="${accent}" stroke-width="1.5"/>`);
  const t = fit(clean(card.title), { key: "display", max: card.type === "page" ? 96 : 112, min: 44, width, maxLines: 2 });
  const [ts, th] = block(t, { x: MX - 4, y: TOP + 72, lh: 1.02, fill: C.text });
  parts.push(ts);
  let y = TOP + 72 + th + 20;
  if (card.dev) {
    // the name in Devanāgarī (concept cards), as the data carries it
    const d = fit(clean(card.dev), { key: "deva", max: 40, min: 24, width: width - 40, maxLines: 1 });
    const [ds, dh] = block(d, { x: MX, y, lh: 1.3, fill: C.gilt2 });
    parts.push(ds);
    y += dh + 14;
  }
  const statsY = 400;
  const hasFoot = !!(card.locus || card.bridges?.length);
  if (card.subtitle) {
    const limit = card.stats?.length ? statsY - 30 : BOTTOM - (hasFoot ? 64 : 10);
    const room = Math.max(1, Math.min(3, Math.floor((limit - y) / 37)));
    const s = fit(clean(card.subtitle), { key: "italic", max: 31, min: 19, width: width - 40, maxLines: room });
    const [ss, sh] = block(s, { x: MX, y, lh: 1.22, fill: C.text2 });
    parts.push(ss);
    y += sh + 22;
  }
  if (card.stats?.length) {
    const sy = Math.max(statsY, y + 24);
    parts.push(`<path d="M${MX} ${sy - 22}H${W - MX}" stroke="${C.gilt}" stroke-opacity="0.18"/>`);
    parts.push(statsRow(card.stats, { y: sy, x0: MX, x1: W - MX, align: "start" }));
  }
  let fx = MX;
  const fy = BOTTOM - 40;
  if (card.locus) {
    const [ps, pw] = pill(card.locus, { x: fx, y: fy, accent, size: 15, label: card.type === "entity" ? "first cited" : undefined });
    parts.push(ps);
    fx += pw + 22;
  }
  if (card.bridges?.length) parts.push(bridgeLine(card.bridges, { x: fx, y: fy + 20.5, width: W - MX - fx }));
  return plate(card, { x: W - 470, y: 70, size: 420, opacity: 0.065 }) + parts.join("");
}

function layoutChain(card) {
  const parts = [];
  const width = W - 2 * MX;
  parts.push(eyebrow(card.eyebrow || "Karma chain", { x: MX, y: TOP + 30, width }));
  // the stats sit top-right (x ≥ W − MX − 380): the title and subtitle keep clear of them
  const tw = card.stats?.length ? width - 410 : width;
  const t = fit(clean(card.title), { key: "display", max: 48, min: 24, width: tw, maxLines: 2 });
  const [ts, th] = block(t, { x: MX - 2, y: TOP + 50, lh: 1.08, fill: C.text });
  parts.push(ts);
  if (card.subtitle) {
    const s = fit(clean(card.subtitle), { key: "italic", max: 22, min: 16, width: tw, maxLines: 1 });
    parts.push(block(s, { x: MX, y: TOP + 62 + th, lh: 1.2, fill: C.text2 })[0]);
  }

  // the hop arc: a gilded thread rising over the plate, one numbered node per step, labels alternating above / below
  let steps = (card.steps ?? []).map((s) => ({ label: clean(s.label), locus: clean(s.locus) })).filter((s) => s.label);
  let elided = 0;
  if (steps.length > 12) {
    elided = steps.length - 11;
    steps = [...steps.slice(0, 10), { label: `${elided} more hops`, locus: "", gap: true }, steps[steps.length - 1]];
  }
  const n = steps.length;
  if (n) {
    const x0 = MX + 56, x1 = W - MX - 56, yBase = 436, lift = 58;
    const pt = (i) => {
      const u = n === 1 ? 0.5 : i / (n - 1);
      return [x0 + (x1 - x0) * u, yBase - lift * Math.sin(Math.PI * u)];
    };
    if (n > 1) {
      const d = Array.from({ length: 49 }, (_, j) => {
        const u = j / 48;
        return `${j ? "L" : "M"}${round(x0 + (x1 - x0) * u)} ${round(yBase - lift * Math.sin(Math.PI * u))}`;
      }).join("");
      parts.push(`<path d="${d}" fill="none" stroke="${C.gilt}" stroke-opacity="0.14" stroke-width="8" stroke-linecap="round"/>`);
      parts.push(`<path d="${d}" fill="none" stroke="${C.gilt}" stroke-opacity="0.92" stroke-width="1.6"/>`);
    }
    const spacing = n > 1 ? (x1 - x0) / (n - 1) : 400;
    const alternate = n > 4;
    const labW = alternate ? Math.min(240, Math.max(110, 2 * spacing - 18)) : Math.min(300, spacing - 24);
    const labSize = n > 8 ? 15.5 : n > 5 ? 17 : 20;
    const r = n > 9 ? 13 : 15;
    const disp = faces().display;
    steps.forEach((s, i) => {
      const [x, y] = pt(i);
      const ends = i === 0 || i === n - 1;
      const num = s.gap ? "…" : String(elided && i === n - 1 ? i + elided : i + 1);
      parts.push(`<circle cx="${round(x)}" cy="${round(y)}" r="${r + 5}" fill="${C.bg}"/>`);
      parts.push(`<circle cx="${round(x)}" cy="${round(y)}" r="${r}" fill="${ends ? C.gilt : C.bg}" stroke="${s.gap ? C.text4 : C.gilt}" stroke-width="1.4"/>`);
      parts.push(textSvg(num, { x, y: y + 4.6, key: "mono", size: r > 13 ? 13 : 12, fill: ends ? C.bg : C.gilt2, anchor: "middle" }));
      // both ends sit below (with their loci); with an even count the pair before the last shares the upper side,
      // so those two labels are narrowed to one spacing and can never touch
      const evenFix = alternate && n % 2 === 0;
      const above = i === n - 1 ? false : evenFix && i === n - 2 ? true : alternate && i % 2 === 1;
      const squeeze = evenFix && (i === n - 2 || i === n - 3);
      const lw = ends ? Math.min(250, alternate ? 2.2 * spacing : labW) : squeeze ? spacing - 12 : labW;
      const lb = fit(s.label, { key: "display", max: labSize, min: 12, width: lw, maxLines: 3 });
      const blockH = (lb.lines.length - 1) * 1.08 * lb.size + disp.asc * 0.9 * lb.size;
      const ty = above ? y - r - 16 - blockH : y + r + 16;
      const anchor = i === 0 ? "start" : i === n - 1 ? "end" : "middle";
      const tx = i === 0 ? x - r : i === n - 1 ? x + r : x;
      parts.push(block(lb, { x: tx, y: ty, lh: 1.08, fill: s.gap ? C.text3 : ends ? C.text : C.text2, anchor })[0]);
      if (ends && s.locus && !above) {
        parts.push(textSvg(s.locus, { x: tx, y: ty + blockH + 24, key: "mono", size: 12.5, fill: C.gilt, anchor }));
      }
    });
  }
  if (card.stats?.length) parts.push(statsRow(card.stats.slice(0, 3), { y: 168, x0: W - MX - 380, x1: W - MX }));
  return plate(card, { x: W - 400, y: 40, size: 340, opacity: 0.055 }) + parts.join("");
}

/** bound every field (a card shows a few hundred characters at most; query strings can carry anything) */
function normalise(card) {
  const cap = (s, n = 700) => (s == null ? undefined : Array.from(String(s)).slice(0, n).join(""));
  const c = card && typeof card === "object" ? card : {};
  const TYPES = ["home", "verse", "entity", "hub", "chain", "pack", "page"];
  return {
    type: TYPES.includes(c.type) ? c.type : "page",
    title: clean(cap(c.title, 300)) || "Viśvarūpa",
    eyebrow: cap(c.eyebrow, 200), subtitle: cap(c.subtitle), dev: cap(c.dev, 900), iast: cap(c.iast, 900),
    en: cap(c.en), enBy: cap(c.enBy, 120), locus: cap(c.locus, 60), footer: cap(c.footer, 160),
    accent: /^#[0-9a-f]{3,8}$/i.test(String(c.accent ?? "")) ? c.accent : undefined,
    bridges: Array.isArray(c.bridges) ? c.bridges.slice(0, 12).map((b) => cap(b, 60)) : undefined,
    stats: Array.isArray(c.stats) ? c.stats.slice(0, 4).map((s) => ({ value: cap(s?.value, 40) ?? "", label: cap(s?.label, 60) ?? "" })) : undefined,
    // the arc draws ≤ 12 nodes (first ten · "n more hops" · last), so keep the true length and the true last step
    steps: Array.isArray(c.steps)
      ? (c.steps.length > 1000 ? [...c.steps.slice(0, 999), c.steps.at(-1)] : c.steps).map((s) => ({ label: cap(s?.label, 200) ?? "", locus: cap(s?.locus, 60) }))
      : undefined,
  };
}

/** The card as an SVG document (1200×630); text is outlined (shaped glyph paths), so it renders the same anywhere. */
export function ogSvg(/** @type {OgCard} */ card) {
  const c = normalise(card);
  used = new Map();
  try {
    const body = c.type === "home" ? layoutHome(c)
      : c.type === "verse" ? layoutVerse(c)
        : c.type === "chain" ? layoutChain(c)
          : layoutFigure(c);
    const defs = [...used].filter(([, d]) => d).map(([id, d]) => `<path id="${id}" d="${d}"/>`).join("");
    const label = esc([c.title, c.subtitle].filter(Boolean).join(" · "));
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${label}"><title>${label}</title><defs>${defs}</defs>${body}</svg>`;
  } finally {
    used = null;
  }
}

/** The card as a 1200×630 PNG. HarfBuzz, the faces and the resvg wasm load once per warm instance. */
export async function renderOgPng(/** @type {OgCard} */ card) {
  await ready();
  const r = new Resvg(ogSvg(card), {
    fitTo: { mode: "original" },
    font: { loadSystemFonts: false }, // all text is already outlined
    shapeRendering: 2,
  });
  const img = r.render();
  const png = img.asPng();
  img.free?.();
  r.free?.();
  return png;
}

/** diagnostics / tests: does `face` (or its fallbacks) cover every code point of `s`? */
export function covers(face, s, { fallback = false } = {}) {
  const F = faces();
  const keys = fallback ? [face, ...FALLBACK[face]] : [face];
  return [...s].every((ch) => /\s/.test(ch) || keys.some((k) => F[k].cps.has(ch.codePointAt(0))));
}
