// Karma Chains – data + pure helpers shared by the embeddable lens (ChainsLens) and the #/chains page.
// Every number shown is derived here from chains.json / coverage.json / index.json at runtime (never hard-coded).
import { useEffect, useMemo, useState } from "react";
import { FIGURES, figureFor, type FigureName } from "../../components/Asset";
import { loadChains, loadCoverage, packBySlug } from "../../lib/data";
import type { Chain, ChainStep } from "../../lib/types";

export const EPICS = [
  { slug: "mahabharata", label: "Mahābhārata", unit: "Parvan" },
  { slug: "ramayana", label: "Rāmāyaṇa", unit: "Kāṇḍa" },
] as const;
export const epicOf = (slug: string) => EPICS.find((e) => e.slug === slug);

export const MECH = ["curse", "boon", "vow", "conflict", "prophecy"] as const;
export type Mech = (typeof MECH)[number];
export const RATIOS = [0, 0.5, 0.75, 1] as const;

export const isMech = (k: string): k is Mech => (MECH as readonly string[]).includes(k);
export const kindOfId = (id: string) => id.split(":")[1]?.split("/")[0] ?? "other";
export const pct = (r: number) => `${Math.round(r * 100)}%`;
export const pad2 = (n: number) => String(n).padStart(2, "0");
export const hops = (n: number) => `${n} ${n === 1 ? "step" : "steps"}`;

export function mechsOf(c: Chain): Mech[] {
  const s = new Set<string>(c.steps.map((x) => x.kind));
  return MECH.filter((m) => s.has(m));
}

/** does the chain pass through this entity – as a step, in a step's cast, or as a link endpoint? */
export function touches(c: Chain, id: string): boolean {
  return c.steps.some((s) => s.id === id || s.cast.some((x) => x.id === id)) || c.links.some((l) => l.from === id || l.to === id);
}
/** the entity's label as the chains themselves spell it (steps or casts), else null */
export function labelIn(chains: Chain[], id: string): string | null {
  for (const c of chains) {
    for (const s of c.steps) {
      if (s.id === id) return s.label;
      const x = s.cast.find((y) => y.id === id);
      if (x?.label) return x.label;
    }
  }
  return null;
}

export interface Fig { id: string; name: FigureName; label: string }
const FIG_LABEL = new Map<string, string>(FIGURES.map((f) => [f.name, f.label]));
/** the figure medallions present in some steps (own id or cast), in order of appearance, de-duplicated */
export function figuresOf(steps: ChainStep[]): Fig[] {
  const out: Fig[] = [];
  for (const s of steps) {
    for (const x of [{ id: s.id, label: s.label }, ...s.cast]) {
      const name = figureFor(x.id);
      if (name && !out.some((o) => o.name === name)) out.push({ id: x.id, name, label: x.label || FIG_LABEL.get(name) || name });
    }
  }
  return out;
}

/** Deterministic "featured" pick: long chains rich in mechanics, a bonus for the canonical stories
 *  (Kaikeyī's boons, the curses on Rāvaṇa, Bhīṣma), then greedy diversity (new mechanics, little step overlap). */
export function pickFeatured(chains: Chain[], n = 4): Chain[] {
  const base = (c: Chain) => {
    const ms = mechsOf(c);
    const ids = [...c.steps.map((s) => s.id), ...c.steps.flatMap((s) => s.cast.map((x) => x.id))].join(" ");
    let bonus = 0;
    if (ids.includes("kaikeyi")) bonus += 6;
    if (ids.includes("ravana") && ms.includes("curse")) bonus += 6;
    if (ids.includes("bhishma")) bonus += 6;
    return c.length * 2 + ms.length * 4 + c.explicit_ratio * 3 + bonus;
  };
  let pool = chains.filter((c) => mechsOf(c).length > 0);
  if (!pool.length) pool = [...chains];
  const out: Chain[] = [];
  const seen = new Set<string>();
  const covered = new Set<Mech>();
  while (out.length < n && pool.length) {
    let best: Chain | null = null;
    let bestScore = -Infinity;
    for (const c of pool) {
      const ids = new Set(c.steps.map((s) => s.id));
      let shared = 0;
      ids.forEach((i) => { if (seen.has(i)) shared++; });
      const overlap = shared / Math.max(1, ids.size);
      if (overlap > 0.5) continue;
      const s = base(c) + 5 * mechsOf(c).filter((m) => !covered.has(m)).length - 10 * overlap;
      if (s > bestScore || (s === bestScore && best && c.id < best.id)) { best = c; bestScore = s; }
    }
    if (!best) break;
    out.push(best);
    best.steps.forEach((s) => seen.add(s.id));
    mechsOf(best).forEach((m) => covered.add(m));
    pool = pool.filter((c) => c !== best);
  }
  return out;
}

export interface Filters { mech: Mech[]; minLen: number; minRatio: number; book: string }
export const NO_FILTERS: Filters = { mech: [], minLen: 1, minRatio: 0, book: "" };
export const isDirty = (f: Filters) => f.mech.length > 0 || f.minLen > 1 || f.minRatio > 0 || !!f.book;

export function applyFilters(chains: Chain[], f: Filters): Chain[] {
  return chains
    .filter((c) => {
      if (c.length < f.minLen) return false;
      if (c.explicit_ratio + 1e-9 < f.minRatio) return false;
      if (f.book && !c.books.includes(f.book)) return false;
      if (f.mech.length) {
        const ms = mechsOf(c);
        if (!f.mech.some((m) => ms.includes(m))) return false;
      }
      return true;
    })
    .sort((a, b) => b.length - a.length || b.explicit_ratio - a.explicit_ratio || a.id.localeCompare(b.id));
}

export interface ChainStats { chains: number; mech: number; ratio: number }
export function statsOf(chains: Chain[]): ChainStats {
  const mech = new Set<string>();
  let links = 0, explicit = 0;
  for (const c of chains) {
    c.steps.forEach((s) => { if (isMech(s.kind)) mech.add(s.id); });
    links += c.links.length;
    explicit += c.links.filter((l) => l.causal === "explicit").length;
  }
  return { chains: chains.length, mech: mech.size, ratio: links ? explicit / links : 0 };
}

export interface ChainData {
  chains: Chain[] | null; // null while loading
  err: string | null;
  title: string; // the Sacred Text's display name (index title, else the epic label, else the slug)
  unit: string; // "Parvan" | "Kāṇḍa" | "Book"
  bookName: (b: string) => string;
}

/** chains.json + book names (coverage.json) for one pack. A pack whose index entry has no karma chains is never
 *  fetched (it has no chains.json); it simply reports an empty list. */
export function useChainData(slug: string): ChainData {
  const [st, setSt] = useState<{ slug: string; chains: Chain[] | null; err: string | null; title: string | null }>(
    { slug, chains: null, err: null, title: null });
  const [books, setBooks] = useState<{ slug: string; names: Record<string, string> }>({ slug, names: {} });
  useEffect(() => {
    let live = true;
    setSt({ slug, chains: null, err: null, title: null });
    packBySlug(slug)
      .then(async (p) => {
        const title = p.title.en ?? null;
        if (!p.counts.karma_chains && !epicOf(slug)) return { chains: [] as Chain[], title };
        try {
          return { chains: (await loadChains(slug)).chains, title };
        } catch (e) {
          if (!p.counts.karma_chains) return { chains: [] as Chain[], title }; // an epic with nothing promoted yet
          throw e;
        }
      })
      .then((r) => { if (live) setSt({ slug, chains: r.chains, err: null, title: r.title }); })
      .catch((e: unknown) => { if (live) setSt({ slug, chains: null, err: String(e), title: null }); });
    loadCoverage()
      .then((c) => {
        if (live) setBooks({ slug, names: Object.fromEntries((c.epics[slug]?.books ?? []).map((b) => [String(b.n), b.name])) });
      })
      .catch(() => {});
    return () => { live = false; };
  }, [slug]);
  const bookName = useMemo(() => {
    const names = books.slug === slug ? books.names : {};
    return (b: string) => names[b] ?? `Book ${b}`;
  }, [books, slug]);
  const epic = epicOf(slug);
  const mine = st.slug === slug;
  return {
    chains: mine ? st.chains : null,
    err: mine ? st.err : null,
    title: epic?.label ?? (mine ? st.title : null) ?? slug,
    unit: epic?.unit ?? "Book",
    bookName,
  };
}
