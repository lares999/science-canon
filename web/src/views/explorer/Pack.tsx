// Level 1 – a pack: an illustrated header (copperplate blended into the right, ledger from data) above a full-bleed
// Interactive Study Workspace with its tabs – the 2D graph of every entity (default), the pack inside the 3D
// Observatory, the books & shelf, and (Mahābhārata / Rāmāyaṇa) the Karma Chains lens. Tabs, selection and the open
// chain live in the URL (?tab=…&sel=…&chain=…, replace – no Back spam).
import { lazy, Suspense, useEffect, useRef, type ReactNode } from "react";
import { Loading } from "../../components/Bits";
import { entityTable, loadBooks, loadChains, loadIndex, loadMetrics, packBySlug } from "../../lib/data";
import { fmt, layerVar, plainLayer } from "../../lib/format";
import { DrawRule, Reveal } from "../../lib/motion";
import { href, navigate, type PackTab } from "../../lib/router";
import type { Metrics, PackIndexEntry } from "../../lib/types";
import { spell } from "../home/words";
import { CountUp, PlateBand } from "./Band";
import { ExBar, Failure, prefersReducedMotion, traditionLabel, unitRoute, useLoad, type ExploreRoute } from "./common";
import ShelfTab from "./Shelf";
import Studio from "./Studio";

// the 3D Cosmos chunk (three.js) loads only when this tab opens
const ObservatoryEmbed = lazy(() => import("../observatory/Embed"));
// the Karma Chains lens (its own builder's chunk) loads only when its tab opens
const ChainsLens = lazy(() => import("../chains/ChainsLens"));

const TABS: { key: PackTab; long: string; short: string; icon: ReactNode }[] = [
  { key: "graph", long: "Map of people & ideas", short: "Map", icon: <TabGlyph d="M4 15 L9 6 L15 12 L20 5 M4 15 L15 12" dots={[[4, 15], [9, 6], [15, 12], [20, 5]]} /> },
  { key: "3d", long: "3D view", short: "3D", icon: <TabGlyph d="M12 3 L20 7.5 L20 16.5 L12 21 L4 16.5 L4 7.5 Z M4 7.5 L12 12 L20 7.5 M12 12 L12 21" /> },
  { key: "shelf", long: "Books & chapters", short: "Chapters", icon: <TabGlyph d="M4 20 H20 M6 19 V6 M9.5 19 V4 M13 19 V8 M16.5 19 V5.5" /> },
  { key: "chains", long: "Karma Chains", short: "Chains", icon: <TabGlyph d="M3 12 H7 M10 12 H14 M17 12 H21 M7 9.5 L10 12 L7 14.5 M14 9.5 L17 12 L14 14.5" dots={[[3, 12], [21, 12]]} /> },
];
/** the Karma Chains tab exists only where the compiled pack has chains (the two epics) */
const hasChains = (p?: PackIndexEntry) => !!p && p.counts.karma_chains > 0;

export default function PackView({ route }: { route: ExploreRoute }) {
  const slug = route.slug!;
  const head = useLoad(`pack-head|${slug}`, () => Promise.all([packBySlug(slug), loadMetrics(slug).catch(() => undefined)]));
  const nTexts = useLoad("index", loadIndex).data?.packs.length ?? 0;
  const pack0 = head.data?.[0];
  const tab: PackTab = route.tab === "chains" && pack0 && !hasChains(pack0) ? "graph" : route.tab ?? "graph";
  const ws = useRef<HTMLElement>(null);

  // a deep link into the workspace (?tab=…, ?sel=…) lands on it, not on the header
  const deep = useRef(!!(route.tab || route.sel));
  useEffect(() => {
    if (!deep.current || !head.data || !ws.current) return;
    deep.current = false;
    const el = ws.current;
    requestAnimationFrame(() => el.scrollIntoView({ block: "start" }));
  }, [head.data]);

  if (head.error) return <div className="page ex"><Failure what={`the pack “${slug}”`} error={head.error} /></div>;
  const pack = head.data?.[0];
  const metrics = head.data?.[1];
  const setTab = (t: PackTab) => navigate({ ...route, tab: t === "graph" ? undefined : t }, { replace: true });
  const tabs = TABS.filter((t) => t.key !== "chains" || hasChains(pack));
  const openTab = (t: PackTab) => {
    setTab(t);
    requestAnimationFrame(() => ws.current?.scrollIntoView({ block: "start", behavior: prefersReducedMotion() ? "auto" : "smooth" }));
  };

  return (
    <div className="ex ex-packpage">
      {pack ? <PackHeader pack={pack} metrics={metrics} onTab={openTab} /> : (
        <div className="page ex"><div className="skeleton" style={{ height: 18, width: 260, marginBottom: 40 }} /><Loading h={300} /></div>
      )}

      <section className="ex-workspace" ref={ws} aria-label="Interactive study workspace">
        <div className="ex-tabs">
          <div className="ex-tabs-inner">
            <span className="eyebrow ex-tabs-eyebrow">Explore this text</span>
            <div className="ex-tablist" role="tablist" aria-label="Workspace views">
              {tabs.map((t) => (
                <button key={t.key} role="tab" id={`ex-tab-${t.key}`} aria-selected={tab === t.key} aria-controls="ex-tabpanel"
                  className={`ex-tab${tab === t.key ? " on" : ""}`} onClick={() => setTab(t.key)}>
                  {t.icon}<span className="long">{t.long}</span><span className="short">{t.short}</span>
                </button>
              ))}
            </div>
            <span className="spacer" />
            {pack ? <span className="ex-tabs-note">{tabNote(tab, pack, nTexts)}</span> : null}
          </div>
        </div>
        <div id="ex-tabpanel" role="tabpanel" aria-labelledby={`ex-tab-${tab}`}>
          {!pack ? <div className="studio ex-studio"><div className="studio-canvas" /></div> : null}
          {pack && tab === "graph" ? <Studio pack={pack} route={route} /> : null}
          {pack && tab === "3d" ? (
            <div className="ex-3d">
              <Suspense fallback={<div className="ex-3d-wait obsidian"><span className="eyebrow">Opening the 3D Cosmos…</span></div>}>
                <ObservatoryEmbed slug={slug} focus={route.sel} height="calc(100dvh - var(--nav-h) - 60px)"
                  onSelect={(id, s) => {
                    if (id && s === slug && id !== route.sel) navigate({ ...route, sel: id }, { replace: true });
                  }} />
              </Suspense>
            </div>
          ) : null}
          {pack && tab === "shelf" ? <ShelfTab pack={pack} metrics={metrics} /> : null}
          {pack && tab === "chains" ? <ChainsTab pack={pack} route={route} /> : null}
        </div>
      </section>
    </div>
  );
}

function tabNote(tab: PackTab, pack: PackIndexEntry, nTexts: number): string {
  if (tab === "graph") return "Every person, place and idea in this text · click a dot to see its verses";
  if (tab === "3d") return `${pack.title.en ?? pack.slug} among ${nTexts ? `the ${spell(nTexts)}` : "all the"} Sacred Texts`;
  if (tab === "chains") return `${fmt(pack.counts.karma_chains)} chains of curses, boons, vows and conflicts · every link cites a verse`;
  return "Every book and chapter, and who appears in each";
}

/** The Karma Chains tab: the lens (lazy) with ?chain= mirrored into the URL. A selection carried over from the graph
 *  (?sel=) narrows the lens to the chains through that entity, with a way back to all of them. */
function ChainsTab({ pack, route }: { pack: PackIndexEntry; route: ExploreRoute }) {
  const slug = pack.slug;
  const sel = route.sel;
  const through = useLoad(sel ? `chains-through|${slug}|${sel}` : null, async () => {
    const [cs, t] = await Promise.all([loadChains(slug).catch(() => null), entityTable(slug)]);
    const n = cs ? cs.chains.filter((c) => c.steps.some((s) => s.id === sel || s.cast.some((x) => x.id === sel))).length : 0;
    return { n, label: t.label(sel!) };
  });
  const entity = sel && through.data?.n ? sel : undefined;
  return (
    <div className="ex-chains">
      {entity ? (
        <div className="ex-chains-filter">
          <span className="small">Showing the {fmt(through.data!.n)} {through.data!.n === 1 ? "chain" : "chains"} through <b className="serif">{through.data!.label}</b></span>
          <button className="ex-linkbtn" onClick={() => navigate({ ...route, sel: undefined }, { replace: true })}>Show all {fmt(pack.counts.karma_chains)} chains</button>
        </div>
      ) : null}
      <Suspense fallback={<div className="page ex"><Loading h={420} label="Opening the karma chains…" /></div>}>
        <ChainsLens slug={slug} chain={route.chain} entity={entity}
          onChain={(id) => navigate({ ...route, tab: "chains", chain: id }, { replace: true })} />
      </Suspense>
    </div>
  );
}

function TabGlyph({ d, dots }: { d: string; dots?: [number, number][] }) {
  return (
    <svg className="ex-tab-ico" viewBox="0 0 24 24" width="16" height="16" aria-hidden>
      <path d={d} />
      {dots?.map(([x, y], i) => <circle key={i} cx={x} cy={y} r="1.9" />)}
    </svg>
  );
}

// ---------------------------------------------------------------- header
function PackHeader({ pack, metrics, onTab }: { pack: PackIndexEntry; metrics?: Metrics; onTab: (t: PackTab) => void }) {
  const layers = metrics ? Object.entries(metrics.by_layer).sort((a, b) => b[1] - a[1]) : [];
  const spine = pack.counts.spine_verses ?? metrics?.spine_verses;
  const cited = pack.counts.cited_verses ?? metrics?.cited_verses;
  // "Start reading" opens the first chapter of the first book in the Reader
  const books = useLoad(`books|${pack.slug}`, () => loadBooks(pack.slug).catch(() => null)).data ?? null;
  const first = books?.books[0];
  const firstUnit = first?.units[0]?.[0];
  const start = first && firstUnit ? unitRoute(pack.slug, books, first.corpus ?? books.corpus ?? "", firstUnit) : null;
  return (
    <PlateBand slug={pack.slug} title={pack.title}>
      <ExBar crumbs={[{ label: "All texts", to: { view: "explore" } }, { label: pack.title.en ?? pack.slug }]} level="Pack" />
      <div className="ex-packhead">
        <Reveal className="eyebrow ex-packhead-eyebrow"><span className="dot" style={{ background: "var(--pk)" }} /> {traditionLabel(pack.tradition)}</Reveal>
        <Reveal delay={1}><h1 className="display-1 ex-packhead-h">{pack.title.en}</h1></Reveal>
        <Reveal delay={2} className="ex-packhead-sub">
          {pack.title.sa ? <span className="deva" lang="sa">{pack.title.sa}</span> : null}
          {pack.title.iast ? <span className="iast">{pack.title.iast}</span> : null}
        </Reveal>
        <DrawRule ornament className="ex-packhead-rule" width={100} />
        <Reveal delay={3}><p className="lede ex-packhead-thesis">{pack.thesis}</p></Reveal>
        <Reveal delay={4} className="ex-packhead-cta">
          {start ? <a className="btn solid" href={href(start)}>Start reading <span aria-hidden>→</span></a> : null}
          <button type="button" className="btn gilt" onClick={() => onTab("shelf")}>Browse the chapters</button>
          <button type="button" className="btn" onClick={() => onTab("graph")}>See the map</button>
        </Reveal>
        <Reveal delay={5} className="ex-packhead-corpora">
          {pack.corpora.map((c) => <span key={c.id}><span className="mono">{c.id}</span> {c.title}</span>)}
        </Reveal>
      </div>

      <dl className="ex-ledger ex-packledger">
        <div><dt title="People, places, ideas and more, named in this text">People &amp; ideas</dt><dd className="num"><CountUp n={pack.counts.entities} /></dd></div>
        <div><dt title="Every link in this text names the verse it comes from">Verse-cited links</dt><dd className="num"><CountUp n={pack.counts.edges} /></dd></div>
        {layers.map(([l, n]) => (
          <div key={l} className="ex-ledger-layer">
            <dt><span className="ex-ledger-sw" style={{ borderTopColor: layerVar(l) }} aria-hidden />{plainLayer(l, pack.layers)}</dt>
            <dd className="num"><CountUp n={n} /></dd>
          </div>
        ))}
        {spine ? <div><dt title="Every verse in this text">Verses</dt><dd className="num"><CountUp n={spine} /></dd></div> : null}
        {cited ? <div><dt title="Verses that at least one link points to">Verses cited</dt><dd className="num"><CountUp n={cited} /></dd></div> : null}
        {pack.counts.karma_chains ? (
          <div><dt title="Curses, boons and vows traced from cause to consequence">Karma chains</dt><dd className="num">
            <a href={href({ view: "explore", slug: pack.slug, tab: "chains" })} className="gilt"
              onClick={(e) => { e.preventDefault(); onTab("chains"); }}>{fmt(pack.counts.karma_chains)} →</a>
          </dd></div>
        ) : null}
      </dl>

    </PlateBand>
  );
}
