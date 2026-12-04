// Shared helpers for the Explorer views: async loading, breadcrumbs, the zoom ladder, highlight lookup,
// unit / locus arithmetic and small text utilities. Everything here is local to the Explorer.
import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { cmp, unitOf } from "../../lib/data";
import { packColor } from "../../lib/format";
import { href, type Route } from "../../lib/router";
import { useUI } from "../../lib/store";
import type { BookInfo as BookInfo0, Books as Books0, FullGraph, PackIndexEntry, PackManifest, SpineSection } from "../../lib/types";

// ---------------------------------------------------------------- compiled-data additions (may land mid-recompile)
// The lead's compile adds these fields; lib/types.ts does not declare them yet, so they are widened here (optional,
// old shards keep working).
/** books[].corpus – books of secondary corpora have n = "<corpus>:<book>" and units relative to that corpus */
export type BookInfo = BookInfo0 & { corpus?: string };
export type Books = Omit<Books0, "books"> & { books: BookInfo[] };
export interface SourceRef { id: string; title: string; url: string | null; licence?: string; redistribute?: boolean; role?: string; corpora?: string[]; author?: string }
export type ManifestX = PackManifest & { sources?: SourceRef[] };
/** fullgraph stats: entity_edges (cited records between two entities), mention_edges (verse → entity records) */
export type FullGraphStats = FullGraph["stats"] & { entity_edges?: number; mention_edges?: number; edges_represented?: number };
/** fullgraph edge tuple: optional 6th item n = cited edge records standing behind the drawn pair */
export const pairN = (e: readonly number[]): number | undefined => (e.length > 5 && typeof e[5] === "number" ? e[5] : undefined);

export type ExploreRoute = Extract<Route, { view: "explore" }>;

/** Small piece of view state remembered for this tab (sessionStorage; router query keys are not ours to add). */
export function useSessionState<T extends string>(key: string, initial: T, allowed: readonly T[]): [T, (v: T) => void] {
  const [v, setV] = useState<T>(() => {
    try {
      const s = sessionStorage.getItem(key) as T | null;
      if (s && allowed.includes(s)) return s;
    } catch { /* private mode */ }
    return initial;
  });
  const set = (n: T) => {
    setV(n);
    try { sessionStorage.setItem(key, n); } catch { /* ignore */ }
  };
  return [v, set];
}

/** Scroll smoothly unless the reader prefers reduced motion. */
export function scrollToEl(el: Element | null, block: ScrollLogicalPosition = "start") {
  el?.scrollIntoView({ block, behavior: prefersReducedMotion() ? "auto" : "smooth" });
}

// ---------------------------------------------------------------- async
export interface Loaded<T> {
  data?: T;
  error?: unknown;
  loading: boolean;
}

/** Load once per key; stale responses are dropped. `key === null` means "nothing to load". */
export function useLoad<T>(key: string | null, fn: () => Promise<T>): Loaded<T> {
  const [st, setSt] = useState<{ key: string | null; data?: T; error?: unknown }>({ key: null });
  useEffect(() => {
    if (key === null) return;
    let live = true;
    fn().then(
      (data) => { if (live) setSt({ key, data }); },
      (error) => { if (live) setSt({ key, error }); },
    );
    return () => { live = false; };
    // fn is recreated each render; the key fully describes the request.
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  if (key === null) return { loading: false };
  if (st.key !== key) return { loading: true };
  return { data: st.data, error: st.error, loading: false };
}

// ---------------------------------------------------------------- chrome
const LEVELS = ["Canon", "Pack", "Book", "Focus", "Reader"] as const;
export type ZoomLevel = (typeof LEVELS)[number];
/** what each zoom level is called on screen (the level keys stay internal) */
const LEVEL_LABEL: Record<ZoomLevel, string> = { Canon: "All texts", Pack: "Text", Book: "Book", Focus: "Figure or idea", Reader: "Verses" };

export interface Crumb {
  label: ReactNode;
  to?: Route;
}

/** Breadcrumb trail on the left, semantic-zoom ladder on the right. */
export function ExBar({ crumbs, level }: { crumbs: Crumb[]; level: ZoomLevel }) {
  return (
    <div className="ex-bar">
      <nav className="ex-crumbs" aria-label="Breadcrumb">
        <ol>
          {crumbs.map((c, i) => (
            <li key={i}>
              {c.to && i < crumbs.length - 1 ? <a href={href(c.to)}>{c.label}</a> : <span aria-current="page">{c.label}</span>}
            </li>
          ))}
        </ol>
      </nav>
      <div className="ex-ladder" aria-label={`You are at: ${LEVEL_LABEL[level]}`}>
        {LEVELS.map((l) => <span key={l} className={l === level ? "on" : ""}>{LEVEL_LABEL[l]}</span>)}
      </div>
    </div>
  );
}

export function Failure({ what, error }: { what: string; error?: unknown }) {
  return (
    <div className="ex-failure">
      <p className="empty">Could not load {what}.</p>
      {error ? <p className="mono muted">{String(error instanceof Error ? error.message : error)}</p> : null}
      <a className="btn" href={href({ view: "explore" })}>Back to the canon</a>
    </div>
  );
}

/** Style object that exposes a pack colour as --pk for CSS. */
export const pkStyle = (slug: string): CSSProperties => ({ ["--pk" as string]: packColor(slug) }) as CSSProperties;

// ---------------------------------------------------------------- highlight (from the Scholar)
export const isLocus = (s: string): boolean => !s.includes("/") && /^[\w-]+:[\w.-]*\d[a-f]?$/.test(s);
export const normLocus = (l: string): string => l.replace(/[a-f]+$/, "");

export interface Highlight {
  any: boolean;
  has: (x: string | null | undefined) => boolean;
  unit: (corpus: string, unit: string) => boolean;
  book: (corpus: string, book: string) => boolean;
  pack: (packId: string, corpora: string[]) => boolean;
}

export function useHighlight(): Highlight {
  const { highlight } = useUI();
  return useMemo(() => {
    const ids = new Set<string>();
    const units = new Set<string>();
    const books = new Set<string>();
    const corpora = new Set<string>();
    const packIds = new Set<string>();
    for (const h of highlight) {
      ids.add(h);
      if (isLocus(h)) {
        const n = normLocus(h);
        ids.add(n);
        const [c, path = ""] = n.split(":");
        units.add(`${c}:${unitOf(n)}`);
        books.add(`${c}:${path.split(".")[0]}`);
        corpora.add(c);
      } else {
        packIds.add(h.split(":")[0]);
      }
    }
    return {
      any: ids.size > 0,
      has: (x) => !!x && ids.has(x),
      unit: (c, u) => units.has(`${c}:${u}`),
      book: (c, b) => books.has(`${c}:${b}`),
      pack: (pid, cs) => packIds.has(pid) || cs.some((c) => corpora.has(c)),
    };
  }, [highlight]);
}

// ---------------------------------------------------------------- units & loci
export const unitKey = (u: string): (number | string)[] => u.split(".").map((p) => (/^\d+$/.test(p) ? Number(p) : p));
export const cmpUnit = (a: string, b: string): number => cmp(unitKey(a), unitKey(b));
export function unitInRange(u: string, from: string, to: string): boolean {
  return cmpUnit(from, u) <= 0 && cmpUnit(u, to) <= 0;
}
/** "mbh:6.24.47" → "47" */
export const verseNo = (locus: string): string => locus.split(".").pop() ?? locus;
/** "mbh:6.24.1" .. "mbh:6.24.47" → "6.24.1–47" (shared prefix collapsed) */
export function rangeLabel(from: string, to: string): string {
  const a = from.split(":")[1] ?? from;
  const b = to.split(":")[1] ?? to;
  if (a === b) return a;
  const pa = a.split("."), pb = b.split(".");
  let i = 0;
  while (i < pa.length - 1 && pa[i] === pb[i]) i++;
  return `${a}–${pb.slice(i).join(".")}`;
}
export const firstSeg = (locus: string): string => (locus.split(":")[1] ?? "").split(".")[0];

// ---------------------------------------------------------------- vocabulary
/** Spine levels in plain English (a parvan or kāṇḍa is a book, an adhyāya or sarga a chapter, a sūkta a hymn, a śloka
 *  or ṛc a verse); the Sanskrit name stays available through sanskritLevel() for a quiet second mention. */
const LEVEL_NAMES: Record<string, [string, string]> = {
  parvan: ["Book", "Books"], adhyaya: ["Chapter", "Chapters"], shloka: ["Verse", "Verses"],
  kanda: ["Book", "Books"], sarga: ["Chapter", "Chapters"], mandala: ["Book", "Books"], sukta: ["Hymn", "Hymns"],
  rc: ["Verse", "Verses"], upanishad: ["Upaniṣad", "Upaniṣads"], part: ["Part", "Parts"], section: ["Section", "Sections"],
  mantra: ["Verse", "Verses"], text: ["Text", "Texts"], verse: ["Verse", "Verses"], prakarana: ["Chapter", "Chapters"],
  pada: ["Chapter", "Chapters"], sutra: ["Sūtra", "Sūtras"],
};
const SANSKRIT_LEVEL: Record<string, [string, string]> = {
  parvan: ["parvan", "parvans"], adhyaya: ["adhyāya", "adhyāyas"], shloka: ["śloka", "ślokas"], kanda: ["kāṇḍa", "kāṇḍas"],
  sarga: ["sarga", "sargas"], mandala: ["maṇḍala", "maṇḍalas"], sukta: ["sūkta", "sūktas"], rc: ["ṛc", "ṛcas"],
  mantra: ["mantra", "mantras"], prakarana: ["prakaraṇa", "prakaraṇas"], pada: ["pāda", "pādas"],
};
/** words used in per-text level notes ("levels: adhyāya › vallī › mantra"), folded → a LEVEL_NAMES key */
const NOTE_LEVEL: Record<string, string> = {
  adhyaya: "adhyaya", mantra: "mantra", khanda: "section", valli: "section", brahmana: "section", mundaka: "part", prapathaka: "part",
};
/** the Sanskrit name of a level ("ślokas"), or null when the English name already is the word (text, section …) */
export function sanskritLevel(level: string | undefined, plural = false): string | null {
  const n = level ? SANSKRIT_LEVEL[level] : undefined;
  return n ? n[plural ? 1 : 0] : null;
}
export function levelName(level: string | undefined, plural = false): string {
  if (!level) return plural ? "Units" : "Unit";
  const n = LEVEL_NAMES[level];
  if (n) return plural ? n[1] : n[0];
  const cap = level.charAt(0).toUpperCase() + level.slice(1);
  return plural ? `${cap}s` : cap;
}

// ---------------------------------------------------------------- corpora, books and units (multi-corpus packs)
/** The corpus a book belongs to: its own `corpus` field, the "<corpus>:<book>" prefix of its n, or the spine corpus. */
export function bookCorpus(b: BookInfo, books: Books): string {
  return b.corpus ?? (b.n.includes(":") ? b.n.split(":")[0] : books.corpus ?? "");
}
/** "av:1" → "1"; "1" → "1" (the book's number within its corpus) */
export const bookNo = (b: BookInfo): string => (b.n.includes(":") ? b.n.slice(b.n.indexOf(":") + 1) : b.n);
/** Spine levels of one corpus (PackIndexEntry.corpora[].levels), falling back to books.json levels. */
export function corpusLevels(pack: PackIndexEntry, books: Books | null, corpus: string): string[] {
  return pack.corpora.find((c) => c.id === corpus)?.levels ?? books?.levels ?? [];
}
export const corpusTitle = (pack: PackIndexEntry, corpus: string): string => pack.corpora.find((c) => c.id === corpus)?.title ?? corpus;
/** Books grouped by corpus, in book order (one group for single-corpus packs). */
export function corpusGroups(pack: PackIndexEntry, books: Books): { corpus: string; title: string; levels: string[]; books: BookInfo[] }[] {
  const out: { corpus: string; title: string; levels: string[]; books: BookInfo[] }[] = [];
  for (const b of books.books) {
    const c = bookCorpus(b, books);
    let g = out.find((x) => x.corpus === c);
    if (!g) {
      g = { corpus: c, title: corpusTitle(pack, c), levels: corpusLevels(pack, books, c), books: [] };
      out.push(g);
    }
    g.books.push(b);
  }
  return out;
}
/** A reader route may carry its corpus ("av:1.1"); a plain unit ("1.1") belongs to the locus' or the spine corpus. */
export function splitRead(read: string): [string | null, string] {
  const i = read.indexOf(":");
  return i > 0 ? [read.slice(0, i), read.slice(i + 1)] : [null, read];
}
/** Route to a whole unit (no verse focus). Units of a secondary corpus carry it: read = "av:1.1". */
export function unitRoute(slug: string, books: Books | null, corpus: string, path: string): ExploreRoute {
  const primary = books?.corpus ?? null;
  return { view: "explore", slug, read: !corpus || corpus === primary ? path : `${corpus}:${path}` };
}

/** Human level name of a unit path in its corpus. Depth picks the level (mbh 1.1 → adhyāya, rv 1.2 → sūkta, yv 1 →
 *  adhyāya); a text with its own levels (Upaniṣad sections note "levels: adhyāya › vallī › mantra") uses those. */
export function unitLevelName(unit: string, corpus: string, levels: string[], sections: SpineSection[], plural = false): string {
  const segs = unit.split(".");
  if (!/^\d+$/.test(segs[0])) {
    const own = sections.find((s) => s.from.startsWith(`${corpus}:${segs[0]}.`) && /levels:/.test(s.note ?? ""));
    const m = own?.note ? /levels:\s*([^;]+)/.exec(own.note) : null;
    if (m) {
      const lv = m[1].split("›").map((x) => x.trim()).filter(Boolean);
      const depth = segs.length - 1; // segs[0] is the text itself
      if (depth === 0) return levelName(levels[0], plural);
      const w = lv[Math.min(depth - 1, Math.max(0, lv.length - 2))];
      if (w) {
        // the note's Sanskrit word in English where it has one (adhyāya → Chapter, khaṇḍa → Section, mantra → Verse)
        const en = LEVEL_NAMES[NOTE_LEVEL[w.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()] ?? ""];
        return en ? en[plural ? 1 : 0] : cap(w) + (plural ? "s" : "");
      }
    }
  }
  return levelName(levels[Math.min(segs.length - 1, Math.max(0, levels.length - 2))], plural);
}
/** Human name of the verse level of a corpus (śloka, ṛc, mantra, verse …). */
export const verseLevelName = (levels: string[], plural = false): string => levelName(levels[levels.length - 1] ?? "verse", plural);
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

const TRADITIONS: Record<string, string> = {
  itihasa: "Itihāsa · epic",
  "itihasa-embedded-text": "Itihāsa · embedded text",
  "shruti-samhita": "Śruti · Saṃhitā",
  "shruti-vedanta": "Śruti · Vedānta",
  "kashmir-shaivism": "Āgama · Trika",
  "advaita-vedanta": "Vedānta · Advaita",
  "shakta-purana": "Purāṇa · Śākta",
  "darshana-yoga": "Darśana · Yoga",
};
export const traditionLabel = (t: string): string => TRADITIONS[t] ?? t.replace(/-/g, " ");

export function kb(bytes: number): string {
  return `${(bytes / 1024).toFixed(1)} KB`;
}

const ROMAN: [number, string][] = [[10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"]];
export function roman(n: number): string {
  let out = "";
  for (const [v, s] of ROMAN) while (n >= v) { out += s; n -= v; }
  return out;
}

export const cleanSection = (name: string): string => name.replace(/\s*\((upaparvan|embedded[^)]*)\)\s*$/i, "");

/** Reflow public-domain gloss text into paragraphs (OCR line breaks are joined). */
export function paragraphs(text: string): string[] {
  const t = text.replace(/\r/g, "");
  const blocks = /\n[ \t]*\n/.test(t) ? t.split(/\n[ \t]*\n/) : t.split(/\n/);
  return blocks
    .map((b) => b.replace(/-\n(?=[a-zà-ÿā-ž])/g, "-").replace(/\s*\n\s*/g, " ").trim())
    .filter(Boolean);
}

/** Break a verse after each single daṇḍa so that pādas sit on their own lines. */
export function verseLines(s: string): string {
  return s.replace(/\s*(।|(?<!\|)\|(?!\|))\s*/g, " $1\n").trim();
}

export function prefersReducedMotion(): boolean {
  try {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
}
