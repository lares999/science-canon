// The 404 page: any path the app does not know (/notfound route), a Sacred Text that does not exist
// (/explore/<unknown>), a concept no hub carries (/concepts/<unknown>). An obsidian stage like the opening: the seal
// on its orbit, what was asked for, the nearest real pages ("perhaps you meant"), the ways back – and Bhagavad Gītā
// 2.7, read verbatim from the compiled Gītā shard (never typed here): when the way was unclear, Arjuna asked.
// The page is marked noindex while it is open.
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Emblem } from "../components/Asset";
import { englishBy, type EnglishBy } from "../lib/attribution";
import { loadIndex, loadManifest, loadText, readRoute } from "../lib/data";
import { fold, halfLines } from "../lib/format";
import { href } from "../lib/router";
import { useUI } from "../lib/store";
import { titled, useTitle } from "../lib/title";
import type { Passage, PackIndexEntry } from "../lib/types";
import "./notfound.css";

export interface Suggestion { label: string; href: string; meta?: string }

const GITA = "bhagavad-gita", VERSE = "bg:2.7";

/** the site's own pages, with the words a visitor might type for them */
const PAGES: { keys: string[]; label: string; href: string; meta: string }[] = [
  { keys: ["home", "index", "atlas", "map", "visvarupa"], label: "Home", href: "/", meta: "start here" },
  { keys: ["cosmos", "observatory", "universe", "galaxy", "3d"], label: "3D Cosmos", href: "/cosmos", meta: "page" },
  { keys: ["explore", "texts", "sacredtexts", "canon", "library", "books", "shelf"], label: "Sacred Texts", href: "/explore", meta: "page" },
  { keys: ["paths", "path", "sutrapath", "sutra", "thread"], label: "Find Connections", href: "/paths", meta: "page" },
  { keys: ["concepts", "concept", "evolution"], label: "Ideas across the texts", href: "/concepts", meta: "page" },
  { keys: ["renaissance", "openrenaissance", "contribute"], label: "Contribute", href: "/renaissance", meta: "page" },
  { keys: ["about", "maker", "colophon", "author"], label: "About", href: "/about", meta: "page" },
  { keys: ["compare", "comparator"], label: "Comparing the two epics", href: "/compare", meta: "page" },
  { keys: ["chains", "karma", "karmachains"], label: "Karma Chains", href: "/chains", meta: "page" },
];

const norm = (s: string) => fold(s).replace(/[^a-z0-9]/g, "");
function lev(a: string, b: string): number {
  if (a === b) return 0;
  const row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cur = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
  }
  return row[b.length];
}

/** the nearest real pages and Sacred Texts to what was typed (each path segment, typo-tolerant) */
export function nearest(path: string, packs: readonly PackIndexEntry[], limit = 3): Suggestion[] {
  const segs = path.split("/").map((s) => { try { return decodeURIComponent(s); } catch { return s; } })
    .map(norm).filter((s) => s.length >= 2);
  const cands = [
    ...PAGES.map((p) => ({ keys: p.keys, s: { label: p.label, href: p.href, meta: p.meta } })),
    ...packs.map((p) => ({
      keys: [p.slug, p.title.en ?? "", p.title.iast ?? "", p.id].map(norm).filter(Boolean),
      s: { label: p.title.en ?? p.slug, href: href({ view: "explore", slug: p.slug }), meta: "Sacred Text" },
    })),
  ];
  const best = new Map<string, { s: Suggestion; d: number }>();
  for (const seg of segs) {
    for (const c of cands) {
      for (const k of c.keys) {
        let d = lev(seg, k);
        if (seg.length >= 4 && (k.startsWith(seg) || seg.startsWith(k))) d = Math.min(d, 1);
        if (d > Math.max(1, Math.floor(Math.max(seg.length, k.length) / 4))) continue;
        const was = best.get(c.s.href);
        if (!was || d < was.d) best.set(c.s.href, { s: c.s, d });
      }
    }
  }
  return [...best.values()].sort((a, b) => a.d - b.d).slice(0, limit).map((x) => x.s);
}

/** the nearest of `items` to one typed name (each item matched on its label, or its own keys: ids, slugs) */
export function nearestIn(q: string, items: readonly (Suggestion & { keys?: string[] })[], limit = 3): Suggestion[] {
  const nq = norm(q);
  if (nq.length < 2) return [];
  const hits: { s: Suggestion; d: number }[] = [];
  for (const it of items) {
    let d = Infinity;
    for (const k of (it.keys ?? [it.label]).map(norm)) {
      if (!k) continue;
      let x = lev(nq, k);
      if (nq.length >= 4 && (k.startsWith(nq) || nq.startsWith(k))) x = Math.min(x, 1);
      d = Math.min(d, x);
    }
    if (d <= Math.max(1, Math.floor(nq.length / 3))) hits.push({ s: { label: it.label, href: it.href, meta: it.meta }, d });
  }
  return hits.sort((a, b) => a.d - b.d).slice(0, limit).map((x) => x.s);
}

function shortPath(p: string): string {
  let s = p;
  try { s = decodeURI(p); } catch { /* keep as typed */ }
  return s.length > 64 ? `${s.slice(0, 61)}…` : s;
}

export default function NotFound({ path, eyebrow, title, lede, suggestions, docTitle, children }: {
  path: string;
  eyebrow?: string;
  title?: ReactNode;
  lede?: ReactNode;
  /** given by the caller (concept hubs, entities); otherwise the nearest pages / Sacred Texts to `path` */
  suggestions?: Suggestion[];
  docTitle?: string;
  children?: ReactNode;
}) {
  const { setPaletteOpen } = useUI();
  const [packs, setPacks] = useState<PackIndexEntry[]>([]);
  const [verse, setVerse] = useState<{ p: Passage; by: EnglishBy | null } | null>(null);
  useTitle(titled(docTitle ?? "Page not found"));
  const own = !!suggestions;

  useEffect(() => {
    let live = true;
    if (!own) loadIndex().then((i) => live && setPacks(i.packs)).catch(() => {});
    Promise.all([loadText(GITA, "bg", "2"), loadManifest(GITA)]).then(([t, m]) => {
      const p = t[VERSE];
      if (live && p?.dev) setVerse({ p, by: p.en ? englishBy(p.gloss, m.sources) : null });
    }).catch(() => {}); // the verse is a grace note: the page stands without it
    // a 404 is never a page to index
    const robots = document.createElement("meta");
    robots.name = "robots";
    robots.content = "noindex";
    document.head.appendChild(robots);
    return () => {
      live = false;
      robots.remove();
    };
  }, [own]);

  const near = useMemo(() => suggestions ?? nearest(path, packs), [suggestions, path, packs]);

  return (
    <div className="nf obsidian" data-theme="dark">
      <div className="nf-dust" aria-hidden />
      <div className="nf-in">
        <div className="nf-seal" aria-hidden>
          <svg className="nf-orbit" viewBox="-64 -64 128 128">
            <circle r="61" />
            <circle r="50" className="nf-o2" />
            {[0, 90, 180, 270].map((d) => <path key={d} d="M0,-65 L3.5,-61 L0,-57 L-3.5,-61 Z" transform={`rotate(${d})`} className="nf-orn" />)}
          </svg>
          <Emblem size={64} className="on-obsidian nf-emblem" />
        </div>
        <div className="eyebrow nf-eyebrow">{eyebrow ?? "Error 404 · Page not found"}</div>
        <h1 className="display-1 nf-title">{title ?? "This page doesn’t exist."}</h1>
        <p className="lede nf-lede">
          {lede ?? <>There is nothing at <code className="nf-path">{shortPath(path)}</code>. The link may be old or mistyped. Try one
            of these, or search for what you were looking for.</>}
        </p>

        {near.length ? (
          <nav className="nf-sugg" aria-label="Nearest pages">
            <span className="eyebrow">Perhaps you meant</span>
            <div className="nf-sugg-list">
              {near.map((s) => (
                <a key={s.href} className="nf-chip" href={s.href}>
                  {s.label}{s.meta ? <span className="nf-chip-m">{s.meta}</span> : null}<i aria-hidden>→</i>
                </a>
              ))}
            </div>
          </nav>
        ) : null}
        {children}

        <div className="nf-actions">
          <a className="btn solid nf-home" href="/">Go to the home page</a>
          <button className="btn gilt" onClick={() => setPaletteOpen(true)}>Search <span className="kbd">⌘K</span></button>
          <a className="btn" href="/explore">Sacred Texts</a>
          <a className="btn" href="/cosmos">3D Cosmos</a>
        </div>

        <div className="nf-div" aria-hidden><span /><svg viewBox="-8 -8 16 16" width="14" height="14"><path d="M0,-6 L6,0 L0,6 L-6,0 Z" /></svg><span /></div>

        {verse ? (
          <figure className="nf-verse">
            <figcaption className="eyebrow nf-verse-k">When the way was unclear, Arjuna asked</figcaption>
            <blockquote className="nf-verse-q">
              <p className="nf-dev" lang="sa">{halfLines(verse.p.dev ?? "", "dev").map((l, i) => <span key={i} className="nf-line">{l}</span>)}</p>
              {verse.p.sa ? <p className="nf-iast" lang="sa-Latn">{halfLines(verse.p.sa, "iast").map((l, i) => <span key={i} className="nf-line">{l}</span>)}</p> : null}
              {verse.p.en ? <p className="nf-en">{verse.p.en}</p> : null}
            </blockquote>
            <div className="nf-verse-ft">
              {verse.by ? <span className="nf-by" title={verse.by.title}>{verse.by.label}</span> : null}
              <a className="locus" href={href(readRoute(GITA, VERSE))}>{VERSE} · read it in the Gītā →</a>
            </div>
          </figure>
        ) : <div className="nf-verse-sk" aria-hidden />}
      </div>
    </div>
  );
}
