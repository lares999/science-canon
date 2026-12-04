// Level 2 – a book (parvan / kāṇḍa / maṇḍala / text / chapter): its top entities, the chapter grid
// (grouped by upaparvan where the spine has them), the named sections it intersects and a mini map of where its cast
// sits in the whole pack graph. Books of secondary corpora have n = "<corpus>:<book>" (Vedas av:1, Rāmāyaṇa vr-ce:2)
// and are named with that corpus' own levels.
import { useMemo, useState } from "react";
import { EntityChip, Loading, Pill, SectionHead } from "../../components/Bits";
import { entityTable, loadBooks, loadCoverage, packBySlug, readRoute, unitOf, type EntityTable } from "../../lib/data";
import { fmt } from "../../lib/format";
import { Reveal } from "../../lib/motion";
import { href } from "../../lib/router";
import NotFound from "../../pages/NotFound";
import type { EpicCoverage, PackIndexEntry, SpineSection } from "../../lib/types";
import {
  bookCorpus, bookNo, cleanSection, cmpUnit, corpusLevels, corpusTitle, ExBar, Failure, firstSeg, levelName, rangeLabel,
  unitInRange, unitLevelName, unitRoute, useHighlight, useLoad, verseLevelName, type BookInfo, type Books, type Highlight,
} from "./common";
import { PlateBand } from "./Band";
import { dedupeSections, Shelf } from "./Shelf";
import { MiniGraph } from "./Studio";

export default function BookView({ slug, book }: { slug: string; book: string }) {
  const d = useLoad(`book|${slug}`, () => Promise.all([packBySlug(slug), loadBooks(slug), entityTable(slug)]));
  const cov = useLoad("coverage", loadCoverage);
  const hl = useHighlight();
  if (d.error) return <div className="page ex"><Failure what={`the pack “${slug}”`} error={d.error} /></div>;
  if (!d.data) return <div className="page ex"><Loading h={140} /><div style={{ height: 24 }} /><Loading h={320} /></div>;
  const [pack, books, table] = d.data;
  const bi = books.books.findIndex((b) => b.n === book);
  if (bi < 0) {
    const bs = books.books, first = bs[0], last = bs[bs.length - 1];
    return (
      <NotFound path={location.pathname} eyebrow="404 · Not found" docTitle="Book not found"
        title={<>There is no book “{book}” here.</>}
        lede={<>The {(pack.title.en ?? "").replace(/^The\s+/, "")} has {bs.length} {bs.length === 1 ? "book" : "books"}, and none is numbered <code className="nf-path">{book}</code>. Perhaps one of these:</>}
        suggestions={[
          ...(first ? [{ label: first.name, href: href({ view: "explore", slug, book: first.n }), meta: `first · ${first.n}` }] : []),
          ...(last && last !== first ? [{ label: last.name, href: href({ view: "explore", slug, book: last.n }), meta: `last · ${last.n}` }] : []),
          { label: pack.title.en ?? slug, href: href({ view: "explore", slug }), meta: "Sacred Text" },
        ]} />
    );
  }
  const epic = cov.data?.epics[slug];
  return <BookBody pack={pack} books={books} bi={bi} table={table} hl={hl} epic={epic} />;
}

function BookBody({ pack, books, bi, table, hl, epic }: {
  pack: PackIndexEntry; books: Books; bi: number; table: EntityTable; hl: Highlight;
  epic?: EpicCoverage;
}) {
  const b = books.books[bi];
  const slug = pack.slug;
  const corpus = bookCorpus(b, books);
  const no = bookNo(b);
  const levels = corpusLevels(pack, books, corpus);
  const multi = pack.corpora.length > 1;
  const lvl0 = levelName(levels[0]);
  const unitLvl = unitLevelName(b.units[0]?.[0] ?? "", corpus, levels, books.sections);
  const lvl1 = unitLevelName(b.units[0]?.[0] ?? "", corpus, levels, books.sections, true);
  // prev / next and "n of N" stay inside this book's corpus
  const peers = books.books.filter((x) => bookCorpus(x, books) === corpus);
  const pi = peers.indexOf(b);
  const prev = peers[pi - 1];
  const next = peers[pi + 1];
  const cov = corpus === books.corpus ? epic?.books.find((x) => String(x.n) === no) : undefined;
  const sections = useMemo(() => dedupeSections(books.sections).filter((s) => intersects(s, corpus, no))
    .sort((x, y) => Number(x.kind === "upaparvan") - Number(y.kind === "upaparvan")), [books, corpus, no]);
  const single = b.units.length === 1;
  const cTitle = corpusTitle(pack, corpus);
  const named = (x: BookInfo) => (multi && corpus !== books.corpus ? `${x.name} · ${corpus}` : x.name);
  const eyebrow = peers.length > 1
    ? `${multi ? `${cTitle} · ` : ""}${lvl0} ${/^\d+$/.test(no) ? no : pi + 1} of ${peers.length} · ${pack.title.en}`
    : `${cTitle !== b.name ? `${cTitle} · ` : ""}${pack.title.en}`;

  return (
    <div className="ex ex-bookpage">
      <PlateBand slug={slug} title={pack.title} compact>
        <ExBar crumbs={[
          { label: "All texts", to: { view: "explore" } },
          { label: pack.title.en ?? slug, to: { view: "explore", slug } },
          { label: named(b) },
        ]} level="Book" />

        <div className="ex-bookhead">
          <div className="stack" style={{ gap: 12 }}>
            <Reveal className="eyebrow">{eyebrow}</Reveal>
            <Reveal delay={1}><h1 className="display-1">{b.name}</h1></Reveal>
            <Reveal delay={2} className="row">
              {single ? (
                <a className="btn gilt" href={href(unitRoute(slug, books, corpus, b.units[0][0]))}>Read {b.units[0][2] ?? b.name} →</a>
              ) : null}
              {prev ? <a className="btn" href={href({ view: "explore", slug, book: prev.n })}>← {prev.name}</a> : null}
              {next ? <a className="btn" href={href({ view: "explore", slug, book: next.n })}>{next.name} →</a> : null}
            </Reveal>
          </div>
          <dl className="ex-ledger">
            <div><dt>{lvl1}</dt><dd className="num">{fmt(b.chapters)}</dd></div>
            <div><dt>{verseLevelName(levels, true)}</dt><dd className="num">{fmt(b.verses)}</dd></div>
            {cov ? <>
              <div><dt title="How much of this book has been read in depth for cause and effect">Read in depth</dt><dd className="num">{fmt(cov.pct, 1)}%</dd><dd className="small muted">{cov.done} of {cov.batches} batches</dd></div>
              <div className="ex-ledger-layer"><dt title="Curses, boons, vows and other causes traced verse by verse"><span className="ex-ledger-sw" style={{ borderTopColor: "var(--causal)" }} aria-hidden />Cause &amp; effect links</dt><dd className="num">{fmt(cov.causal_edges)}</dd></div>
              <div><dt title="Low-confidence links still being checked">Under review</dt><dd className="num">{fmt(cov.review_edges)}</dd></div>
            </> : null}
          </dl>
        </div>

        {peers.length > 1 ? <Shelf slug={slug} books={books} list={peers} levels={levels} corpus={corpus} epic={epic} hl={hl} current={b.n} compact /> : null}
      </PlateBand>

      <div className="page ex ex-bookbody">
      <div className="ex-split">
        <section className="ex-section" style={{ marginTop: 0 }}>
          <SectionHead eyebrow={single ? "The chapter" : `${fmt(b.units.length)} ${lvl1.toLowerCase()}`} title="Pick a chapter">
            <p className="ex-note">Each bar’s length shows how many {verseLevelName(levels, true).toLowerCase()} it has. Pick {/^[aeiouāīūṛ]/i.test(unitLvl) ? "an" : "a"} {unitLvl.toLowerCase()} to read it.</p>
          </SectionHead>
          <ChapterGrid slug={slug} books={books} corpus={corpus} b={b} sections={books.sections} hl={hl} />
        </section>
        <aside className="ex-aside">
          {b.top.length ? (
            <section>
              <div className="eyebrow ex-aside-hd">Who appears most in this {lvl0.toLowerCase()}</div>
              <MiniGraph slug={slug} focus={b.top.slice(0, 40)} height={300}
                caption={`The ${Math.min(40, b.top.length)} people, places and ideas most present in this ${lvl0.toLowerCase()} are in colour, on the map of the whole ${(pack.title.en ?? "text").replace(/^The\s+/, "")}; everything else is grey. Click one to open it.`} />
            </section>
          ) : null}
          <section>
            <div className="eyebrow ex-aside-hd">Most present in this {lvl0.toLowerCase()}</div>
            <TopEntities slug={slug} b={b} table={table} hl={hl} />
          </section>
          {sections.length ? (
            <section>
              <div className="eyebrow ex-aside-hd">Named parts in this book</div>
              <ul className="ex-isect">
                {sections.map((s) => (
                  <li key={s.name + s.from} className={s.kind === "upaparvan" ? "compact" : ""}>
                    <a href={href(readRoute(slug, s.from))} title={s.note ?? s.name}>
                      <span className="serif">{cleanSection(s.name)}</span>
                      {s.kind === "embedded-text" ? <Pill kind="bridge">embedded</Pill> : null}
                      <span className="mono muted">{rangeLabel(s.from, s.to)}</span>
                    </a>
                    {s.note && s.kind !== "upaparvan" ? <p className="small muted">{s.note}</p> : null}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </aside>
      </div>
      </div>
    </div>
  );
}

function intersects(s: SpineSection, corpus: string, no: string): boolean {
  if (!s.from.startsWith(`${corpus}:`)) return false;
  const a = firstSeg(s.from), z = firstSeg(s.to);
  if (a === no || z === no) return true;
  const n = Number(no), na = Number(a), nz = Number(z);
  return Number.isFinite(n) && Number.isFinite(na) && Number.isFinite(nz) && na <= n && n <= nz;
}

// ---------------------------------------------------------------- top entities
function TopEntities({ slug, b, table, hl }: { slug: string; b: BookInfo; table: EntityTable; hl: Highlight }) {
  const [all, setAll] = useState(false);
  const top = b.top.filter(([i]) => table.rows[i]);
  const shown = all ? top.slice(0, 40) : top.slice(0, 15);
  const max = Math.max(1, ...top.map(([, n]) => n));
  if (!top.length) return <p className="empty small">No people or ideas are recorded for this book yet.</p>;
  return (
    <>
      <ol className="ex-top">
        {shown.map(([i, n], k) => {
          const r = table.rows[i];
          return (
            <li key={i} className={hl.has(r[0]) ? "hl" : ""}>
              <span className="mono muted ex-top-rank">{String(k + 1).padStart(2, "0")}</span>
              <EntityChip slug={slug} id={r[0]} label={r[1]} kind={r[2]} />
              <span className="ex-top-bar" aria-hidden><span style={{ width: `${(n / max) * 100}%` }} /></span>
              <span className="mono muted">{fmt(n)}</span>
            </li>
          );
        })}
      </ol>
      {top.length > 15 ? (
        <button className="ex-more" onClick={() => setAll(!all)} aria-expanded={all}>
          {all ? "Show fewer" : `Show all (${Math.min(40, top.length)})`}
        </button>
      ) : null}
    </>
  );
}

// ---------------------------------------------------------------- chapter grid
interface UnitGroup {
  title: string | null;
  range: string | null;
  units: BookInfo["units"];
}

function ChapterGrid({ slug, books, corpus, b, sections, hl }: {
  slug: string; books: Books; corpus: string; b: BookInfo; sections: SpineSection[]; hl: Highlight;
}) {
  const no = bookNo(b);
  const named = b.units.some((u) => u[2]) && b.units.length <= 60;
  const max = Math.max(1, ...b.units.map((u) => u[1]));
  const embedded = useMemo(() => dedupeSections(sections).filter((s) => s.kind === "embedded-text"), [sections]);
  const groups = useMemo<UnitGroup[]>(() => {
    const ups = dedupeSections(sections)
      .filter((s) => s.kind === "upaparvan" && s.from.startsWith(`${corpus}:`) && firstSeg(s.from) === no)
      .map((s) => ({ s, from: unitOf(s.from), to: unitOf(s.to) }))
      .sort((x, y) => cmpUnit(x.from, y.from));
    if (!ups.length) return [{ title: null, range: null, units: b.units }];
    const out: UnitGroup[] = [];
    for (const u of b.units) {
      const g = ups.find((x) => unitInRange(u[0], x.from, x.to));
      const title = g ? cleanSection(g.s.name) : null;
      const last = out[out.length - 1];
      if (last && last.title === title) last.units.push(u);
      else out.push({ title, range: g ? rangeLabel(g.s.from, g.s.to) : null, units: [u] });
    }
    return out;
  }, [sections, b, corpus, no]);
  const inEmbedded = (u: string) => embedded.find((s) => s.from.startsWith(`${corpus}:`) && unitInRange(u, unitOf(s.from), unitOf(s.to)));

  return (
    <div className="stack" style={{ gap: 26 }}>
      {groups.map((g, gi) => (
        <div key={gi} className="ex-ugroup">
          {g.title ? (
            <div className="ex-ugroup-hd">
              <span className="serif">{g.title}</span>
              <span className="mono muted">{g.range}</span>
            </div>
          ) : null}
          <ol className={named ? "ex-units named" : "ex-units"}>
            {g.units.map(([path, verses, name]) => {
              const emb = inEmbedded(path);
              const lit = hl.unit(corpus, path);
              const gloss = b.gloss[path]?.length;
              const tip = `${corpus}:${path}${name ? ` · ${name}` : ""} · ${verses} verses${gloss ? " · public-domain gloss" : ""}${emb ? ` · ${emb.name}` : ""}`;
              return (
                <li key={path}>
                  <a href={href(unitRoute(slug, books, corpus, path))} title={tip} aria-label={tip}
                    className={`ex-unit${emb ? " emb" : ""}${lit ? " hl" : ""}`}>
                    <span className="ex-unit-path mono">{named ? path : path.split(".").slice(1).join(".") || path}</span>
                    {named && name ? <span className="ex-unit-name serif">{name}</span> : null}
                    <span className="ex-unit-v mono">{verses}</span>
                    <span className="ex-unit-bar" aria-hidden><span style={{ width: `${(verses / max) * 100}%` }} /></span>
                  </a>
                </li>
              );
            })}
          </ol>
        </div>
      ))}
      {embedded.some((s) => b.units.some((u) => unitInRange(u[0], unitOf(s.from), unitOf(s.to)))) ? (
        <p className="ex-note"><span className="ex-legend-emb" aria-hidden /> Gilt-ruled cells belong to an embedded text
          ({embedded.filter((s) => b.units.some((u) => unitInRange(u[0], unitOf(s.from), unitOf(s.to)))).map((s) => cleanSection(s.name)).join("; ")}).</p>
      ) : null}
    </div>
  );
}
