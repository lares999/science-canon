// Karma Chains lens – the chain tracer as one component, used in two places:
//   • default export ChainsLens: embedded in the Mahābhārata / Rāmāyaṇa study workspace ("Karma Chains" tab,
//     #/explore/<slug>?tab=chains[&chain=<id>]) – no banner, compact filter rail, `chain`/`onChain` controlled,
//     `entity` narrows the list to chains whose steps, cast or links include that id.
//   • named export ChainsTracer variant="page": the #/chains/<slug>[/<chain>] page body (under its banner).
// Every count is read from chains.json at runtime.
import { useEffect, useMemo, useRef, useState } from "react";
import { Loading, SectionHead } from "../../components/Bits";
import { prettyId } from "../../lib/data";
import { fmt } from "../../lib/format";
import { href } from "../../lib/router";
import { ChainDiagram } from "./Diagram";
import {
  labelIn, NO_FILTERS, pct, pickFeatured, statsOf, touches, useChainData, type Filters,
} from "./model";
import { ChainList, FeaturedCard } from "./parts";
import "../chains.css";

// CONTRACT – keep this signature stable: the study workspace lazy-imports the default export for its "Karma Chains" tab.
export interface ChainsLensProps {
  /** "mahabharata" | "ramayana" */
  slug: string;
  /** chain id to open (e.g. "chain-001"); undefined = featured / first */
  chain?: string;
  /** called when the user opens another chain (the workspace mirrors it into ?chain=) */
  onChain?: (id: string) => void;
  /** restrict the list to chains whose steps or cast include this entity id */
  entity?: string;
}

export default function ChainsLens(props: ChainsLensProps) {
  return <ChainsTracer {...props} variant="embed" />;
}

const THREADS = ["No threads", "One thread", "Two threads", "Three threads", "Four threads"];

export function ChainsTracer({ slug, chain, onChain, entity, variant, link }: ChainsLensProps & {
  variant: "page" | "embed";
  /** href for a chain; default: the workspace route (embed) or #/chains/<slug>/<id> (page) */
  link?: (id: string) => string;
}) {
  const embed = variant === "embed";
  const { chains: all, err, title, unit, bookName } = useChainData(slug);
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [picked, setPicked] = useState<string | undefined>(chain);
  useEffect(() => { setPicked(chain); }, [chain]);
  useEffect(() => { setFilters(NO_FILTERS); }, [slug, entity]);

  const scoped = useMemo(() => (all && entity ? all.filter((c) => touches(c, entity)) : all), [all, entity]);
  const featured = useMemo(() => (scoped ? pickFeatured(scoped) : []), [scoped]);
  const found = all?.find((c) => c.id === picked) ?? null;
  const selected = found ?? featured[0] ?? scoped?.[0] ?? null;
  const stats = useMemo(() => (scoped ? statsOf(scoped) : null), [scoped]);
  const entityLabel = entity ? (all && labelIn(all, entity)) ?? prettyId(entity) : null;

  const linkFor = link ?? (embed
    ? (id: string) => href({ view: "explore", slug, tab: "chains", chain: id })
    : (id: string) => href({ view: "chains", slug, chain: id }));
  const pick = (id: string) => {
    // the page is route-driven: its new hash path scrolls the window to the top first, then the chain prop changes
    // and the diagram is scrolled back into view. The workspace only changes ?chain=, so pick locally at once.
    if (embed || !onChain) setPicked(id);
    onChain?.(id);
  };

  // When a chain is picked (or deep-linked on the page), bring its diagram into view once it renders: the router
  // scrolls to the top on every path change, and in the workspace the sticky rail can sit far below the diagram top.
  const diagRef = useRef<HTMLDivElement>(null);
  const prevSel = useRef<string | undefined>(selected?.id);
  const scrollPending = useRef(!embed && !!chain);
  useEffect(() => {
    const id = selected?.id;
    if (prevSel.current !== undefined && prevSel.current !== id) scrollPending.current = true;
    prevSel.current = id;
    if (!scrollPending.current || !found || !diagRef.current) return;
    scrollPending.current = false;
    const el = diagRef.current;
    const top = el.getBoundingClientRect().top;
    const stickTop = parseFloat(getComputedStyle(el).scrollMarginTop) || 0;
    if (top < stickTop - 4 || top > window.innerHeight * 0.55) el.scrollIntoView({ block: "start" });
  }, [selected?.id, found]);

  const showFeatured = featured.length > 0 && (!embed || (scoped?.length ?? 0) > 6);

  return (
    <div className={`kc-lens ${embed ? "is-embed" : "is-page"}`}>
      {embed ? (
        <header className="kc-lens-hd">
          <div className="kc-lens-id">
            <span className="eyebrow">Karma chains · cause and effect · {title}</span>
            <span className="kc-lens-sub">Curses, boons, vows and dilemmas, traced step by step from cause to consequence. Every step names its verse.</span>
          </div>
          {stats ? (
            <dl className="kc-stats compact">
              <div><dt>chains</dt><dd className="num">{fmt(stats.chains)}</dd></div>
              <div><dt>curses, boons &amp; vows</dt><dd className="num">{fmt(stats.mech)}</dd></div>
              <div><dt>stated in the text</dt><dd className="num">{pct(stats.ratio)}</dd></div>
            </dl>
          ) : null}
          <a className="btn kc-lens-full" href={href({ view: "chains", slug, chain: selected?.id })}>Full page <span aria-hidden>↗</span></a>
        </header>
      ) : null}

      {/* the host says which entity the list is narrowed to (and clears it); the lens only reports an empty scope */}
      {err ? <div className="empty">Could not load the karma chains ({err}).</div> : null}
      {!all && !err ? <Loading h={embed ? 260 : 180} label="Loading karma chains…" /> : null}

      {all && all.length === 0 ? (
        <div className="empty kc-none">No karma chains have been promoted for the {title} yet.</div>
      ) : null}
      {all && all.length > 0 && scoped && scoped.length === 0 ? (
        <div className="empty kc-none">No karma chain passes through {entityLabel} yet.</div>
      ) : null}

      {scoped && scoped.length > 0 ? (
        <>
          {showFeatured ? (
            embed ? (
              <section className="kc-section compact" aria-label="Featured chains">
                <div className="kc-feat-hd">
                  <span className="eyebrow">Featured</span>
                  <span className="small muted kc-hint">The longest and richest chains · <span className="kbd">←</span> <span className="kbd">→</span> step through a chain</span>
                </div>
                <div className="kc-featured compact">
                  {featured.map((c) => (
                    <FeaturedCard key={c.id} chain={c} on={selected?.id === c.id} bookName={bookName} compact
                      link={linkFor(c.id)} onPick={() => pick(c.id)} />
                  ))}
                </div>
              </section>
            ) : (
              <section className="kc-section">
                <SectionHead eyebrow="Featured" title={`${THREADS[featured.length] ?? "Threads"} of consequence`}>
                  <span className="small muted kc-hint">The longest and richest chains · <span className="kbd">←</span> <span className="kbd">→</span> step through a chain</span>
                </SectionHead>
                <div className="kc-featured">
                  {featured.map((c) => (
                    <FeaturedCard key={c.id} chain={c} on={selected?.id === c.id} bookName={bookName}
                      link={linkFor(c.id)} onPick={() => pick(c.id)} />
                  ))}
                </div>
              </section>
            )
          ) : null}

          <div className="kc-layout">
            <aside className="kc-side" aria-label="All chains">
              <ChainList chains={scoped} selectedId={selected?.id} filters={filters} setFilters={setFilters}
                bookName={bookName} unit={unit} compact={embed} link={linkFor} onPick={pick} />
            </aside>
            <div className="kc-main" ref={diagRef}>
              {picked && !found ? (
                <div className="empty small" style={{ marginBottom: 14 }}>Chain “{picked}” is not in the {title}; showing a featured chain.</div>
              ) : null}
              {selected ? (
                <ChainDiagram key={`${slug}/${selected.id}`} chain={selected} slug={slug} bookName={bookName} entity={entity} compact={embed} />
              ) : null}
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}
