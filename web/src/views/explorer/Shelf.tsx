// "Books & Shelf" tab of the pack workspace: the shelf of books (width ∝ verses, extraction overlay for the epics),
// grouped under corpus headings in multi-corpus packs (Vedas: Ṛg · Atharva · Yajur; Rāmāyaṇa: vulgate · Baroda CE),
// named sections & embedded texts, entities by kind, and the constellation – overview entities in tidy community
// columns (never a hairball). Shelf / dedupeSections are shared with the Book and Reader views.
import { useMemo, useState } from "react";
import { Icon, iconFor } from "../../components/Asset";
import { EntityChip, Loading, SectionHead } from "../../components/Bits";
import { entityTable, loadBooks, loadCoverage, loadOverview, readRoute, type EntityTable } from "../../lib/data";
import { fmt, kindGlyph, kindNoun, kindVar } from "../../lib/format";
import { Reveal } from "../../lib/motion";
import { href } from "../../lib/router";
import type { EpicCoverage, Metrics, Overview, PackIndexEntry, SpineSection } from "../../lib/types";
import {
  bookCorpus, bookNo, cleanSection, corpusGroups, Failure, levelName, rangeLabel, useHighlight, useLoad, verseLevelName,
  type BookInfo, type Books, type Highlight,
} from "./common";

export default function ShelfTab({ pack, metrics }: { pack: PackIndexEntry; metrics?: Metrics }) {
  const slug = pack.slug;
  const shelf = useLoad(`pack-books|${slug}`, () => loadBooks(slug));
  const cov = useLoad("coverage", loadCoverage);
  const con = useLoad(`pack-con|${slug}`, () => Promise.all([loadOverview(slug), entityTable(slug)]));
  const hl = useHighlight();
  const epic = cov.data?.epics[slug];
  const hasSections = !!shelf.data?.sections.length;
  const groups = shelf.data ? corpusGroups(pack, shelf.data) : [];
  const multi = groups.length > 1;

  return (
    <div className="page ex ex-shelfpage">
      <section className="ex-section first">
        <SectionHead eyebrow="The shelf · pick a book" title={!shelf.data ? "Books" : multi ? "Books, by length" : `${levelName(groups[0]?.levels[0] ?? shelf.data.levels[0], true)}, by length`}>
          {shelf.data ? <ShelfLegend books={shelf.data} epic={epic} pack={pack} groups={groups.length} /> : null}
        </SectionHead>
        {shelf.error ? <Failure what="the books" error={shelf.error} /> : null}
        {shelf.data && multi ? (
          <div className="ex-corpora">
            {groups.map((g) => {
              const verses = g.books.reduce((s, b) => s + b.verses, 0);
              return (
                <section key={g.corpus} className="ex-corpus" aria-label={g.title}>
                  <header className="ex-corpus-hd">
                    <span className="mono gilt">{g.corpus}</span>
                    <h3 className="ex-corpus-t">{g.title}</h3>
                    <span className="small muted">
                      {g.books.length > 1 ? `${fmt(g.books.length)} ${levelName(g.levels[0], true).toLowerCase()} · ` : ""}
                      {fmt(verses)} {verseLevelName(g.levels, verses !== 1).toLowerCase()}
                    </span>
                  </header>
                  <Shelf slug={slug} books={shelf.data!} list={g.books} levels={g.levels} corpus={g.corpus} epic={epic} hl={hl} grouped />
                </section>
              );
            })}
          </div>
        ) : shelf.data ? <Shelf slug={slug} books={shelf.data} epic={epic} hl={hl} /> : shelf.loading ? <Loading h={220} /> : null}
      </section>

      <div className={`ex-shelfgrid${hasSections ? "" : " single"}`}>
        {hasSections ? (
          <section className="ex-section">
            <SectionHead eyebrow="Named parts" title="Sections &amp; texts within the text" />
            <Sections slug={slug} sections={shelf.data!.sections} />
          </section>
        ) : null}
        {metrics ? (
          <section className="ex-section">
            <SectionHead eyebrow="Who and what" title="People, places &amp; ideas, by kind" />
            <KindLedger metrics={metrics} />
          </section>
        ) : null}
      </div>

      <section className="ex-section">
        <SectionHead eyebrow="Constellation" title="Groups that belong together">
          <p className="ex-note">The {con.data ? con.data[0].nodes.length : "most-connected"} most-connected people, places and ideas, grouped by
            how closely the verses tie them together. Each column is named after its best-connected member.</p>
        </SectionHead>
        {con.error ? <Failure what="the overview" error={con.error} /> : null}
        {con.data ? <Constellation slug={slug} overview={con.data[0]} table={con.data[1]} hl={hl} /> : con.loading ? <Loading h={260} /> : null}
      </section>
    </div>
  );
}

// ---------------------------------------------------------------- kinds
function KindLedger({ metrics }: { metrics: Metrics }) {
  const kinds = Object.entries(metrics.by_kind).sort((a, b) => b[1] - a[1]);
  const total = kinds.reduce((s, [, n]) => s + n, 0) || 1;
  const max = Math.max(1, ...kinds.map(([, n]) => n));
  return (
    <div className="stack" style={{ gap: 22 }}>
      <div className="ex-kinds-bar" aria-hidden>
        {kinds.map(([k, n]) => <span key={k} style={{ flexGrow: n, background: kindVar(k) }} title={`${kindNoun(k)}: ${fmt(n)}`} />)}
      </div>
      <ol className="ex-kindlist">
        {kinds.map(([k, n], i) => {
          const ic = iconFor(k);
          return (
            <Reveal as="li" key={k} delay={Math.min(i, 10)}>
              <span className="ex-kindlist-ico">{ic ? <Icon name={ic} size={22} /> : <span style={{ color: kindVar(k) }}>{kindGlyph(k)}</span>}</span>
              <span className="ex-kindlist-k">{k}</span>
              <span className="ex-kindlist-bar" aria-hidden><span style={{ width: `${(n / max) * 100}%`, background: kindVar(k) }} /></span>
              <span className="num ex-kindlist-n">{fmt(n)}</span>
              <span className="mono muted ex-kindlist-p">{Math.round((n / total) * 100)}%</span>
            </Reveal>
          );
        })}
      </ol>
    </div>
  );
}

// ---------------------------------------------------------------- shelf
function ShelfLegend({ books, epic, pack, groups }: { books: Books; epic?: EpicCoverage; pack?: PackIndexEntry; groups: number }) {
  const total = books.books.reduce((s, b) => s + b.verses, 0);
  const shown = books.corpus;
  // older shards shelve only the spine corpus; the others are then cited by address only
  const others = groups > 1 ? [] : pack?.corpora.filter((c) => c.id !== shown) ?? [];
  return (
    <div className="ex-note">
      Each book’s width shows how many verses it has · {fmt(total)} in all{groups > 1 ? `, across ${groups} collections` : ""}.
      {epic ? <> <span className="ex-legend-cov" aria-hidden /> read in depth for cause and effect{groups > 1 && shown ? <> (<span className="mono">{shown}</span>)</> : null}:{" "}
        {fmt(epic.totals.pct, 1)}% of {fmt(epic.totals.batches)} batches · {fmt(epic.totals.causal_edges)} cause-and-effect links.</> : null}
      {others.length && shown ? <> The shelf shows <span className="mono">{shown}</span>; {others.map((c) => c.title).join(", ")} is cited by reference only.</> : null}
    </div>
  );
}

/** The shelf of one corpus: `list` / `levels` / `corpus` pick a corpus group (default: every book, spine levels). */
export function Shelf({ slug, books, list, levels, corpus: corpusIn, epic, hl, current, compact, grouped }: {
  slug: string; books: Books; list?: BookInfo[]; levels?: string[]; corpus?: string; epic?: EpicCoverage; hl: Highlight;
  current?: string; compact?: boolean; grouped?: boolean;
}) {
  const items = list ?? books.books;
  const lv = levels ?? books.levels;
  const lvl = levelName(lv[0]);
  const spine = books.corpus;
  return (
    <div className={`ex-shelf-wrap${compact ? " compact" : ""}${grouped ? " grouped" : ""}`}>
      <nav className="ex-shelf" style={{ minWidth: items.length * (compact ? 18 : 26) }} aria-label={`${lvl} shelf`}>
        {items.map((b) => {
          const corpus = corpusIn ?? bookCorpus(b, books);
          const no = bookNo(b);
          // extraction coverage is per spine book (the epics' workqueues follow the spine corpus)
          const c = corpus === spine ? epic?.books.find((x) => String(x.n) === no) : undefined;
          const lit = hl.book(corpus, no);
          const tip = `${/^\d+$/.test(no) && !b.name.startsWith(lvl) ? `${lvl} ${no} · ` : ""}${b.name} · ${fmt(b.chapters)} ${levelName(lv[1], b.chapters !== 1).toLowerCase()} · ${fmt(b.verses)} verses`
            + (c ? ` · read in depth: ${c.done} of ${c.batches} batches (${fmt(c.pct, 1)}%) · ${fmt(c.causal_edges)} cause-and-effect links, ${fmt(c.review_edges)} under review` : "");
          return (
            <a key={b.n} href={href({ view: "explore", slug, book: b.n })} title={tip} aria-label={tip}
              className={`ex-spine${current === b.n ? " on" : ""}${lit ? " hl" : ""}`} style={{ flexGrow: b.verses }}>
              {no.length <= 3 && /^\d+$/.test(no) ? <span className="ex-spine-n">{no}</span> : null}
              {compact ? null : <span className="ex-spine-name">{b.name}</span>}
              {c ? <span className="ex-spine-cov" style={{ height: `${Math.max(c.done ? 1.5 : 0, c.pct)}%` }} /> : null}
            </a>
          );
        })}
      </nav>
    </div>
  );
}

// ---------------------------------------------------------------- sections
export function dedupeSections(sections: SpineSection[]): SpineSection[] {
  const seen = new Set<string>();
  return sections.filter((s) => {
    const k = `${s.name}|${s.from}|${s.to}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

function Sections({ slug, sections }: { slug: string; sections: SpineSection[] }) {
  const [all, setAll] = useState(false);
  const list = dedupeSections(sections);
  const featured = list.filter((s) => s.kind === "embedded-text");
  const rest = list.filter((s) => s.kind !== "embedded-text");
  const LIMIT = 30;
  const shown = all ? rest : rest.slice(0, LIMIT);
  return (
    <div className="stack" style={{ gap: 22 }}>
      {featured.length ? (
        <div className="ex-featured">
          {featured.map((s) => (
            <a key={s.name + s.from} className="ex-featured-item sheen" href={href(readRoute(slug, s.from))}>
              <span className="eyebrow">{s.kind === "embedded-text" ? "a text within the text" : s.kind === "upaparvan" ? "part (upaparvan)" : s.kind.replace(/-/g, " ")}</span>
              <span className="display-3">{s.name.replace(/\s*\((embedded[^)]*)\)\s*$/i, "")}</span>
              <span className="mono gilt">{rangeLabel(s.from, s.to)}</span>
              {s.note ? <span className="small muted">{s.note}</span> : null}
            </a>
          ))}
        </div>
      ) : null}
      {rest.length ? (
        <ol className="ex-sections">
          {shown.map((s) => (
            <li key={s.name + s.from}>
              <a href={href(readRoute(slug, s.from))} title={s.note ?? s.name}>
                <span className="ex-sections-name">{cleanSection(s.name)}</span>
                <span className="mono muted">{rangeLabel(s.from, s.to)}</span>
              </a>
            </li>
          ))}
        </ol>
      ) : null}
      {rest.length > LIMIT ? (
        <button className="btn" style={{ alignSelf: "flex-start" }} onClick={() => setAll(!all)} aria-expanded={all}>
          {all ? "Show fewer" : `Show all ${rest.length} ${rest[0].kind}s`}
        </button>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------- constellation
interface Community {
  c: number;
  members: number[]; // entity idx, ranked by degree
}

function Constellation({ slug, overview, table, hl }: { slug: string; overview: Overview; table: EntityTable; hl: Highlight }) {
  const { main, rest, max } = useMemo(() => {
    const deg = (i: number) => table.rows[i]?.[4] ?? 0;
    const by = new Map<number, number[]>();
    for (const n of overview.nodes) {
      const c = n[3];
      if (!by.has(c)) by.set(c, []);
      by.get(c)!.push(n[0]);
    }
    const groups: Community[] = [...by.entries()].map(([c, ms]) => ({ c, members: ms.sort((a, b) => deg(b) - deg(a)) }));
    groups.sort((a, b) => b.members.length - a.members.length || deg(b.members[0]) - deg(a.members[0]));
    const main = groups.filter((g) => g.c >= 0 && g.members.length >= 2).slice(0, 10);
    const keep = new Set(main);
    const rest = groups.filter((g) => !keep.has(g)).flatMap((g) => g.members).sort((a, b) => deg(b) - deg(a));
    return { main, rest, max: Math.max(1, ...main.map((g) => g.members.length)) };
  }, [overview, table]);
  const kinds = useMemo(() => new Map(overview.nodes.map((n) => [n[0], overview.kinds[n[5]]] as const)), [overview]);
  return (
    <div className="ex-cols">
      {main.map((g, i) => (
        <Column key={g.c} slug={slug} table={table} kinds={kinds} hl={hl} members={g.members}
          eyebrow={`Group ${String(i + 1).padStart(2, "0")} · ${g.members.length}`}
          title={table.label(g.members[0])} meter={g.members.length / max} />
      ))}
      {rest.length ? (
        <Column slug={slug} table={table} kinds={kinds} hl={hl} members={rest} eyebrow={`Smaller circles · ${rest.length}`}
          title="Also prominent" meter={0} />
      ) : null}
    </div>
  );
}

function Column({ slug, table, kinds, hl, members, eyebrow, title, meter }: {
  slug: string; table: EntityTable; kinds: Map<number, string>; hl: Highlight; members: number[];
  eyebrow: string; title: string; meter: number;
}) {
  const [open, setOpen] = useState(false);
  const TOP = 6;
  const shown = open ? members : members.slice(0, TOP);
  const lit = members.some((i) => hl.has(table.rows[i]?.[0]));
  return (
    <section className={`ex-col${lit ? " hl" : ""}`}>
      <header>
        <div className="eyebrow">{eyebrow}</div>
        <h3 className="ex-col-title">{title}</h3>
        <div className="ex-col-meter" aria-hidden><span style={{ width: `${Math.round(meter * 100)}%` }} /></div>
      </header>
      <ol>
        {shown.map((i) => {
          const r = table.rows[i];
          if (!r) return null;
          return (
            <li key={i} className={hl.has(r[0]) ? "hl" : ""}>
              <EntityChip slug={slug} id={r[0]} label={r[1]} kind={kinds.get(i) ?? r[2]} />
              <span className="mono muted" title="verse-cited links">{fmt(r[4])}</span>
            </li>
          );
        })}
      </ol>
      {members.length > TOP ? (
        <button className="ex-more" onClick={() => setOpen(!open)} aria-expanded={open}>
          {open ? "Fewer" : `+ ${members.length - TOP} more`}
        </button>
      ) : null}
    </section>
  );
}
