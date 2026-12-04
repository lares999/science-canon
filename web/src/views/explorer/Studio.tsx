// Interactive 2D study graph: 100% of a pack's entities on their precomputed layout (ForceAtlas2 at compile time – no
// simulation in the browser), drawn by the shared Canvas2D GraphCanvas, with a floating HUD (kind filters with icons,
// edge layers, colour switch, search, zoom, live count) and the docked Study Inspector (a bottom sheet on phones).
// Selection lives in the URL (?sel=<entity id>, replace) so a selection can be shared and survives tab switches.
import { useEffect, useMemo, useRef, useState } from "react";
import { Icon, iconFor } from "../../components/Asset";
import { EntityChip, Pill } from "../../components/Bits";
import { GraphCanvas, type GEdge, type GNode, type GraphCanvasHandle } from "../../components/GraphCanvas";
import { StudyInspector } from "../../components/StudyInspector";
import { entityTable, loadChains, loadEgo, loadFullGraph, loadSearch, readRoute, type EntityTable } from "../../lib/data";
import { fmt, fold, humanPred, kindGlyph, kindNoun, kindVar, layerVar, MECHANIC_P, plainLayer } from "../../lib/format";
import { href, navigate } from "../../lib/router";
import { useUI, type DrawerState } from "../../lib/store";
import type { FullGraph, PackIndexEntry, SearchIndex } from "../../lib/types";
import { Failure, pairN, useLoad, type ExploreRoute, type FullGraphStats } from "./common";

const EMPTY: ReadonlySet<number> = new Set();
const PALETTE = 12;
/** Community ink: the 12 largest communities get their own colour, the long tail shares a neutral (explorer.css). */
export const communityVar = (c: number) => (c >= 0 && c < PALETTE ? `var(--exc-${c})` : "var(--exc-rest)");
/** Edge ink per layer key; the fullgraph-only co-cited layer gets its own quiet colour. */
export const edgeVar = (key: string) => (key === "co-cited" ? "var(--ex-cocited)" : layerVar(key));
const nodeR = (rank: number) => 2 + rank / 220;
/** the phone / tablet studio (< 1024 px): one top bar, bottom-sheet inspector, Graph | List */
const narrow = () => matchMedia("(max-width: 1023.98px)").matches;

export default function Studio({ pack, route }: { pack: PackIndexEntry; route: ExploreRoute }) {
  const slug = pack.slug;
  const d = useLoad(`studio|${slug}`, () => Promise.all([loadFullGraph(slug), entityTable(slug)]));
  if (d.error) {
    return <div className="studio ex-studio"><div className="studio-canvas ex-studio-msg"><Failure what="the pack graph" error={d.error} /></div></div>;
  }
  if (!d.data) {
    return (
      <div className="studio ex-studio">
        <div className="studio-canvas ex-studio-msg"><span className="eyebrow">Drawing {fmt(pack.counts.entities)} people, places &amp; ideas…</span></div>
      </div>
    );
  }
  return <StudioBody pack={pack} route={route} fg={d.data[0]} table={d.data[1]} />;
}

/** Edges for the canvas: coloured by layer, review dashed, alpha in three weight tiers (fewer, batched paths).
 *  `ns[i]` = cited edge records behind drawn connection i (fullgraph's optional 6th item; null on older shards). */
function useEdges(fg: FullGraph, layerOff: ReadonlySet<number>): { edges: GEdge[]; ns: number[] | null } {
  const tiers = useMemo(() => {
    const ws = fg.edges.map((e) => e[3]).sort((a, b) => a - b);
    return [ws[Math.floor(ws.length * 0.5)] ?? 0, ws[Math.floor(ws.length * 0.9)] ?? 0] as const;
  }, [fg]);
  return useMemo(() => {
    // dense packs (thousands of connections) draw fainter so the strongest ties still read
    const k = fg.edges.length > 8000 ? 0.55 : fg.edges.length > 3000 ? 0.7 : 1;
    const out: GEdge[] = [];
    const ns: number[] = [];
    let anyN = false;
    for (const e of fg.edges) {
      const [a, b, l, w, rv] = e;
      if (layerOff.has(l)) continue;
      const t = w >= tiers[1] && tiers[1] > tiers[0] ? 0.5 : w > tiers[0] ? 0.3 : 0.17;
      out.push({ a, b, color: edgeVar(fg.layers[l]), alpha: Math.round(t * k * 100) / 100, dashed: rv === 1 });
      const n = pairN(e);
      if (n !== undefined) anyN = true;
      ns.push(n ?? 0);
    }
    return { edges: out, ns: anyN ? ns : null };
  }, [fg, layerOff, tiers]);
}

function StudioBody({ pack, route, fg, table }: { pack: PackIndexEntry; route: ExploreRoute; fg: FullGraph; table: EntityTable }) {
  const slug = pack.slug;
  const ref = useRef<GraphCanvasHandle>(null);
  const root = useRef<HTMLDivElement>(null);
  const [colorBy, setColorBy] = useState<"kind" | "community">("kind");
  const [kindOff, setKindOff] = useState<ReadonlySet<number>>(EMPTY);
  const [layerOff, setLayerOff] = useState<ReadonlySet<number>>(EMPTY);
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState<SearchIndex | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [away, setAway] = useState(false);
  // below 1024 px: Graph | List, one-tap full screen, and a gesture hint that fades on the first touch
  const [mode, setMode] = useState<"graph" | "list">("graph");
  const [full, setFull] = useState(false);
  const [touched, setTouched] = useState(false);

  // full screen: the stage covers the page chrome edge to edge; the page under it stays put
  useEffect(() => {
    if (!full) return;
    const html = document.documentElement;
    const prev = html.style.overflow;
    html.style.overflow = "hidden";
    return () => { html.style.overflow = prev; };
  }, [full]);

  const nodes = useMemo<GNode[]>(() => fg.nodes.map(([x, y, , k, rank], i) => ({
    x, y, r: nodeR(rank), color: kindVar(fg.kinds[k]), label: fg.labels[i], rank,
  })), [fg]);
  // Re-ink in place: GraphCanvas refits whenever the nodes array changes, and a colour switch must keep the view.
  const paint = useMemo(() => {
    fg.nodes.forEach((n, i) => { nodes[i].color = colorBy === "kind" ? kindVar(fg.kinds[n[3]]) : communityVar(n[2]); });
    return colorBy;
  }, [fg, nodes, colorBy]);
  const { edges, ns } = useEdges(fg, layerOff);
  const hidden = useMemo(() => {
    if (!kindOff.size) return null;
    const h = new Set<number>();
    fg.nodes.forEach((n, i) => { if (kindOff.has(n[3])) h.add(i); });
    return h;
  }, [fg, kindOff]);

  // search: labels (IAST-folded) + the pack's alias index, ranked exact → prefix → rank
  const folded = useMemo(() => fg.labels.map(fold), [fg]);
  const matches = useMemo(() => {
    const q = fold(query.trim());
    if (q.length < 2) return [] as number[];
    const hit = new Set<number>();
    folded.forEach((l, i) => { if (l.includes(q)) hit.add(i); });
    if (search) for (const [k, ids] of search.keys) if (k.includes(q)) for (const i of ids) hit.add(i);
    const score = (i: number) => (folded[i] === q ? 3 : folded[i].startsWith(q) ? 2 : folded[i].includes(q) ? 1 : 0);
    return [...hit].filter((i) => i < fg.nodes.length && !hidden?.has(i))
      .sort((a, b) => score(b) - score(a) || fg.nodes[b][4] - fg.nodes[a][4]);
  }, [query, folded, search, hidden, fg]);
  // entities a Scholar answer sent here ("Show in the … map"): gold-ringed alongside search hits, in answer order
  const { highlight: asked, setHighlight, setScholarOpen } = useUI();
  const askedIdx = useMemo(() => asked.map((id) => table.byId.get(id)).filter((i): i is number => i !== undefined && i < fg.nodes.length),
    [asked, table, fg]);
  // a fresh Set after every re-ink makes GraphCanvas redraw without refitting
  const highlight = useMemo(() => {
    void paint;
    return new Set([...matches, ...askedIdx]);
  }, [matches, askedIdx, paint]);

  const selId = route.sel ?? null;
  const selIdx = selId !== null ? table.byId.get(selId) ?? null : null;
  const row = selIdx !== null ? table.rows[selIdx] : null;

  /** fly to node i; below 1024 px it lands in the band the inspector sheet (≤ 58 dvh) leaves free above it */
  const flyTo = (i: number, zoom: number) => {
    let y = 0;
    const cv = root.current?.querySelector<HTMLElement>(".gcanvas");
    if (cv && narrow()) {
      const r = cv.getBoundingClientRect();
      const top = Math.max(r.top, 0) + 62; // under the floating top bar
      const bottom = Math.min(r.bottom, innerHeight * 0.42);
      if (bottom - top >= 60) y = (top + bottom) / 2 - (r.top + r.height / 2);
    }
    ref.current?.focus(i, zoom, { y });
  };
  const select = (i: number | null, fly = false) => {
    if (i === null) {
      if (route.sel) navigate({ ...route, sel: undefined }, { replace: true });
      return;
    }
    const id = table.rows[i]?.[0];
    if (!id) return;
    navigate({ ...route, sel: id }, { replace: true });
    if (fly) flyTo(i, 3.5);
    else if (narrow()) flyTo(i, 0); // a tapped node slides clear of the rising sheet, at the current zoom
  };

  // Esc clears the selection, then leaves full screen
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (route.sel) navigate({ ...route, sel: undefined }, { replace: true });
      else if (full) setFull(false);
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [route, full]);

  // the List view is a phone / tablet alternative: widening past 1024 px hands the stage back to the graph
  useEffect(() => {
    const mq = matchMedia("(min-width: 1024px)");
    const on = () => { if (mq.matches) setMode("graph"); };
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);

  // the first touch on the stage retires the gesture hint and folds an open filter sheet away
  useEffect(() => {
    const el = root.current?.querySelector<HTMLElement>(".gcanvas");
    if (!el) return;
    const on = () => {
      setTouched(true);
      if (narrow()) setFiltersOpen(false);
    };
    el.addEventListener("pointerdown", on, { capture: true });
    return () => el.removeEventListener("pointerdown", on, { capture: true });
  }, []);

  /** fly once GraphCanvas has measured itself (its ResizeObserver sets the canvas' CSS size); returns a cancel */
  const flyWhenReady = (i: number, zoom: number) => {
    let t = 0;
    const fly = (n: number) => {
      const cv = root.current?.querySelector("canvas");
      if (cv && parseFloat(cv.style.width) > 0) t = window.setTimeout(() => flyTo(i, zoom), 120);
      else if (n < 50) t = window.setTimeout(() => fly(n + 1), 80);
    };
    fly(0);
    return () => clearTimeout(t);
  };
  // a shared link with ?sel= flies to the entity once
  const initialSel = useRef(selIdx);
  useEffect(() => {
    const i = initialSel.current;
    return i === null ? undefined : flyWhenReady(i, 3);
  }, []);
  // a new Scholar highlight arriving while this map is already open flies to its first entity (on arrival ?sel= does)
  const askedKey = askedIdx.join(",");
  const firstAsk = useRef(true);
  useEffect(() => {
    const skip = firstAsk.current && initialSel.current !== null;
    firstAsk.current = false;
    return skip || !askedIdx.length ? undefined : flyWhenReady(askedIdx[0], 2.6);
  }, [askedKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // phones: the inspector bottom sheet only peeks while the studio is on screen
  useEffect(() => {
    const el = root.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(([e]) => setAway(!e.isIntersecting), { threshold: 0.2 });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  const kindCounts = useMemo(() => {
    const c = fg.kinds.map(() => 0);
    for (const n of fg.nodes) c[n[3]]++;
    return c;
  }, [fg]);
  const kindOrder = useMemo(() => fg.kinds.map((_, i) => i).sort((a, b) => kindCounts[b] - kindCounts[a]), [fg, kindCounts]);
  const layerCounts = useMemo(() => {
    const c = fg.layers.map(() => 0);
    for (const e of fg.edges) c[e[2]]++;
    return c;
  }, [fg]);
  const reviewCount = useMemo(() => fg.edges.reduce((s, e) => s + e[4], 0), [fg]);
  const visN = fg.nodes.length - (hidden?.size ?? 0);
  // connections drawn (entity pairs) and the cited edge records they stand on (when the shard carries n)
  const vis = useMemo(() => {
    let e = 0, cited = 0;
    edges.forEach((x, i) => {
      if (hidden && (hidden.has(x.a) || hidden.has(x.b))) return;
      e++;
      cited += ns?.[i] ?? 0;
    });
    return { e, cited: ns ? cited : null };
  }, [edges, ns, hidden]);
  // the selected entity: its drawn connections and the cited edges behind them
  const selPairs = useMemo(() => {
    if (selIdx === null) return null;
    let c = 0, n = 0, anyN = false;
    for (const e of fg.edges) {
      if (e[0] !== selIdx && e[1] !== selIdx) continue;
      c++;
      const k = pairN(e);
      if (k !== undefined) { anyN = true; n += k; }
    }
    return { c, n: anyN ? n : null };
  }, [fg, selIdx]);
  const offCount = kindOff.size + layerOff.size;

  const toggleKind = (k: number, solo: boolean) => setKindOff((prev) => {
    if (solo) {
      const isSolo = prev.size === fg.kinds.length - 1 && !prev.has(k);
      return isSolo ? EMPTY : new Set(fg.kinds.map((_, j) => j).filter((j) => j !== k));
    }
    const n = new Set(prev);
    if (n.has(k)) n.delete(k);
    else n.add(k);
    return n.size >= fg.kinds.length ? prev : n; // never hide everything
  });
  const toggleLayer = (l: number) => setLayerOff((prev) => {
    const n = new Set(prev);
    if (n.has(l)) n.delete(l);
    else n.add(l);
    return n;
  });

  const state = useMemo<DrawerState | null>(
    () => (selId && selIdx !== null ? { type: "node", slug, id: selId } : null), [slug, selId, selIdx]);
  const first = row?.[6] ?? null;
  const header = row ? (
    <div className="ex-insp-actions">
      <a className="btn gilt" href={href({ view: "explore", slug, focus: row[0] })}>See all links</a>
      {first ? <a className="btn" href={href(readRoute(slug, first))}>Read where first named</a> : null}
      <button className="btn" onClick={() => navigate({ ...route, tab: "3d", sel: row[0] }, { replace: true })}>Show in 3D</button>
      {selPairs ? (
        <p className="ex-insp-pairs">
          <b className="num">{fmt(selPairs.c)}</b> {selPairs.c === 1 ? "line" : "lines"} drawn
          {selPairs.n ? <> · stand on <b className="num">{fmt(selPairs.n)}</b> cited {selPairs.n === 1 ? "edge" : "edges"}</> : null}
        </p>
      ) : null}
    </div>
  ) : null;
  const footer = row && pack.counts.karma_chains > 0 ? <EpicStudy pack={pack} id={row[0]} label={row[1]} table={table} /> : null;
  const stats = fg.stats as FullGraphStats;

  return (
    <div ref={root} className={`studio ex-studio${away ? " is-away" : ""}${full ? " is-full" : ""}${mode === "list" ? " is-list" : ""}`}>
      <div className="studio-canvas">
        <GraphCanvas ref={ref} nodes={nodes} edges={edges} selected={selIdx} highlight={highlight} hidden={hidden}
          onSelect={(i) => select(i)} onHover={setHover} fitPadding={0.08}
          ariaLabel={`${pack.title.en} map: ${fmt(visN)} people, places and ideas, ${fmt(vis.e)} lines. Drag to move, scroll or +/- to zoom, 0 to see everything, click a dot to learn more.`} />

        <div className="hud ex-hud-search">
          <label className="ex-search">
            <span className="ex-search-ico" aria-hidden>⌕</span>
            <input type="search" value={query} placeholder={`Search ${fmt(fg.nodes.length)} people, places & ideas`} aria-label="Search this text"
              onFocus={() => { if (!search) loadSearch(slug).then(setSearch).catch(() => {}); }}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && matches.length) {
                  if (mode === "list") {
                    (e.target as HTMLInputElement).blur(); // the list below already shows the hits
                    return;
                  }
                  select(matches[0]);
                  flyTo(matches[0], 4);
                } else if (e.key === "Escape" && query) {
                  setQuery("");
                  e.stopPropagation();
                }
              }} />
            {query.trim().length >= 2 ? <span className="ex-search-n" aria-live="polite">{matches.length ? `${fmt(matches.length)} · ↵` : "none"}</span> : null}
          </label>
          {mode === "graph" ? (
            <>
              <button className={`btn ex-filters-btn${filtersOpen ? " on" : ""}`} aria-expanded={filtersOpen} aria-controls="ex-hud-filters"
                onClick={() => setFiltersOpen(!filtersOpen)} aria-label={`Filters${offCount ? ` (${offCount} off)` : ""}`}>
                <svg className="ex-hud-ico" viewBox="0 0 16 16" width="15" height="15" aria-hidden><path d="M2 4h12M4.5 8h7M7 12h2" /></svg>
                <span className="ex-filters-t">Filters</span>{offCount ? <span className="ex-filters-n">{offCount}</span> : null}
              </button>
              <button className="btn icon ex-hud-fit" onClick={() => ref.current?.fit()} aria-label="See the whole map" title="See everything (0)">
                <svg className="ex-hud-ico" viewBox="0 0 16 16" width="14" height="14" aria-hidden><path d="M2 6V2h4M10 2h4v4M14 10v4h-4M6 14H2v-4" /></svg>
              </button>
            </>
          ) : null}
          <button className={`btn ex-hud-full${full ? " is-on" : " icon"}`} onClick={() => setFull(!full)} aria-pressed={full}
            aria-label={full ? "Exit full screen" : "Show the map full screen"} title={full ? "Exit full screen (Esc)" : "Full screen"}>
            {full ? <><span aria-hidden>✕</span> Exit</> : (
              <svg className="ex-hud-ico" viewBox="0 0 16 16" width="14" height="14" aria-hidden><path d="M6 2H2v4M10 2h4v4M14 10v4h-4M2 10v4h4M2 2l4 4M14 2l-4 4M14 14l-4-4M2 14l4-4" /></svg>
            )}
          </button>
        </div>

        <div id="ex-hud-filters" className={`ex-hud-filters${filtersOpen ? " is-open" : ""}`}>
          <div className="ex-fsheet-hd">
            <span className="ex-fsheet-n"><b className="num">{fmt(visN)}</b> shown · <b className="num">{fmt(vis.e)}</b> lines</span>
            <button className="btn ex-fsheet-done" onClick={() => setFiltersOpen(false)}>Done</button>
          </div>
          <div className="hud ex-hud-kinds" role="group" aria-label="Show or hide kinds">
            <div className="ex-hud-hd">
              <span className="eyebrow">Kinds</span>
              {kindOff.size ? <button className="ex-hud-link" onClick={() => setKindOff(EMPTY)}>Show all</button>
                : <span className="ex-hud-hint">shift-click: only this one</span>}
            </div>
            {kindOrder.map((k) => {
              const kind = fg.kinds[k];
              const on = !kindOff.has(k);
              const ic = iconFor(kind);
              return (
                <button key={kind} className={`ex-kpill${on ? " on" : ""}`} aria-pressed={on}
                  title={`${on ? "Hide" : "Show"} ${kindNoun(kind)} · shift-click to show only this kind`}
                  onClick={(e) => toggleKind(k, e.shiftKey || e.altKey)}>
                  <span className="ex-kpill-ico">{ic ? <Icon name={ic} size={18} /> : <span style={{ color: kindVar(kind) }}>{kindGlyph(kind)}</span>}</span>
                  <span className="ex-kpill-k">{kindNoun(kind)}</span>
                  <span className="ex-kpill-dot" style={{ background: kindVar(kind) }} aria-hidden />
                  <span className="ex-kpill-n">{fmt(kindCounts[k])}</span>
                </button>
              );
            })}
          </div>

          <div className="hud ex-hud-layers">
            <div className="ex-hud-row" role="group" aria-label="Kinds of link">
              {fg.layers.map((key, l) => {
                const on = !layerOff.has(l);
                return (
                  <button key={key} className={`ex-lpill${on ? " on" : ""}`} aria-pressed={on} onClick={() => toggleLayer(l)}
                    title={`${on ? "Hide" : "Show"} ${plainLayer(key, pack.layers).toLowerCase()} links`}>
                    <svg width="18" height="6" aria-hidden><line x1="0" y1="3" x2="18" y2="3" style={{ stroke: edgeVar(key) }} /></svg>
                    {plainLayer(key, pack.layers)}
                    <span className="ex-lpill-n">{fmt(layerCounts[l])}</span>
                  </button>
                );
              })}
              {reviewCount ? (
                <span className="ex-lpill note" title="Links that are implied or still being checked are drawn dashed">
                  <svg width="18" height="6" aria-hidden><line x1="0" y1="3" x2="18" y2="3" className="dash" /></svg>
                  review <span className="ex-lpill-n">{fmt(reviewCount)}</span>
                </span>
              ) : null}
            </div>
            <div className="ex-hud-row">
              <span className="eyebrow ex-hud-lab">Colour</span>
              <div className="seg ex-hud-seg" role="group" aria-label="Colour the dots by">
                <button className={colorBy === "kind" ? "on" : ""} aria-pressed={colorBy === "kind"} onClick={() => setColorBy("kind")}>Kind</button>
                <button className={colorBy === "community" ? "on" : ""} aria-pressed={colorBy === "community"} onClick={() => setColorBy("community")} title="Groups found automatically: people and ideas more linked to each other than to the rest">Group</button>
              </div>
            </div>
          </div>
        </div>

        <div className="hud ex-hud-zoom" role="group" aria-label="Zoom">
          <button className="btn icon" onClick={() => ref.current?.zoomBy(1.5)} aria-label="Zoom in" title="Zoom in (+)">+</button>
          <button className="btn icon" onClick={() => ref.current?.zoomBy(1 / 1.5)} aria-label="Zoom out" title="Zoom out (−)">−</button>
          <button className="btn icon" onClick={() => ref.current?.fit()} aria-label="See the whole map" title="See everything (0)">
            <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden><path d="M2 6V2h4M10 2h4v4M14 10v4h-4M6 14H2v-4" /></svg>
          </button>
        </div>

        <div className="ex-hud-count">
          <span aria-live="polite"><b className="num">{fmt(visN)}</b> people, places &amp; ideas · <b className="num">{fmt(vis.e)}</b> lines
            {vis.cited ? <span className="ex-hud-cited"> · resting on <b className="num">{fmt(vis.cited)}</b> verse-cited links</span> : null}</span>
          {hover !== null ? (
            <span className="ex-hud-hover"><span className="dot" style={{ background: kindVar(fg.kinds[fg.nodes[hover][3]]) }} />
              {fg.labels[hover]} <i>{fg.kinds[fg.nodes[hover][3]]}</i></span>
          ) : null}
        </div>

        {askedIdx.length && mode === "graph" ? (
          <div className="ex-hud-asked" role="status">
            <span className="ex-asked-hd"><span className="ex-asked-dot" aria-hidden />From your question · {askedIdx.length} in this text, ringed in gold</span>
            <span className="ex-asked-list">
              {askedIdx.slice(0, 6).map((i) => (
                <button key={i} className={`ex-asked-ent${i === selIdx ? " on" : ""}`} onClick={() => select(i, true)}>{fg.labels[i]}</button>
              ))}
              {askedIdx.length > 6 ? <span className="ex-asked-more">+{askedIdx.length - 6}</span> : null}
            </span>
            <span className="ex-asked-acts">
              <button className="btn" onClick={() => setScholarOpen(true)}>Back to the answer</button>
              <button className="btn" onClick={() => setHighlight([])}>Clear</button>
            </span>
          </div>
        ) : null}

        <div className={`ex-hint${touched || mode === "list" ? " is-gone" : ""}`} aria-hidden="true">Pinch to zoom · Tap a dot</div>

        {mode === "list" ? (
          <EntityList fg={fg} table={table} slug={slug} matches={query.trim().length >= 2 ? matches : null} selected={selIdx}
            onPick={(i) => { setMode("graph"); select(i, true); }} />
        ) : null}

        <div className="seg ex-viewseg" role="group" aria-label="Show the Sacred Text as">
          <button className={mode === "graph" ? "on" : ""} aria-pressed={mode === "graph"} onClick={() => setMode("graph")}>Graph</button>
          <button className={mode === "list" ? "on" : ""} aria-pressed={mode === "list"} onClick={() => { setMode("list"); setFiltersOpen(false); }}>List</button>
        </div>
      </div>

      <StudyInspector state={state} onClose={() => select(null)} header={header} footer={footer} label={`${pack.title.en} · study inspector`}
        empty={<StudioLegend pack={pack} fg={fg} stats={stats} kindCounts={kindCounts} layerCounts={layerCounts} reviewCount={reviewCount}
          colorBy={colorBy} onColor={() => setColorBy("community")} onPick={(i) => select(i, true)} />} />
    </div>
  );
}

// ---------------------------------------------------------------- empty inspector: legend, communities, how-to
function StudioLegend({ pack, fg, stats, kindCounts, layerCounts, reviewCount, colorBy, onColor, onPick }: {
  pack: PackIndexEntry; fg: FullGraph; stats: FullGraphStats; kindCounts: number[]; layerCounts: number[]; reviewCount: number;
  colorBy: "kind" | "community"; onColor: () => void; onPick: (i: number) => void;
}) {
  const coreIdx = (c: number, name: string) => {
    for (let i = 0; i < fg.nodes.length; i++) if (fg.nodes[i][2] === c && fg.labels[i] === name) return i;
    return fg.labels.indexOf(name);
  };
  const kinds = fg.kinds.map((k, i) => [k, kindCounts[i]] as const).sort((a, b) => b[1] - a[1]);
  // communities keep their index (= ink); tiny ones (< 5 members) are left to the canvas
  const ranked = fg.communities.map((c, ci) => ({ ...c, ci }));
  const big = ranked.filter((c) => c.size >= 5);
  const comms = (big.length >= 3 ? big : ranked).slice(0, 7);
  return (
    <div className="ex-legend">
      <div className="stack" style={{ gap: 8 }}>
        <div className="eyebrow">The whole Sacred Text, at once</div>
        <p className="ex-legend-lede">
          Every dot is one of the {fmt(fg.nodes.length)} people, places and ideas in {/^the /i.test(pack.title.en ?? "") ? pack.title.en!.replace(/^The /, "the ") : `the ${pack.title.en}`}.
          Lines join those that verses link together; stronger links are drawn darker. Click any dot to see what it is and read its
          verses here.
        </p>
      </div>

      <section>
        <div className="eyebrow ex-legend-hd">Kinds of link</div>
        <ul className="ex-legend-list">
          {fg.layers.map((key, l) => (
            <li key={key}>
              <svg width="26" height="8" aria-hidden><line x1="0" y1="4" x2="26" y2="4" style={{ stroke: edgeVar(key) }} /></svg>
              <span>{plainLayer(key, pack.layers)}</span><span className="mono muted">{fmt(layerCounts[l])}</span>
            </li>
          ))}
          {reviewCount ? (
            <li><svg width="26" height="8" aria-hidden><line x1="0" y1="4" x2="26" y2="4" className="dash" /></svg>
              <span>Under review (dashed)</span><span className="mono muted">{fmt(reviewCount)}</span></li>
          ) : null}
        </ul>
        <ConnectionsNote pack={pack} fg={fg} stats={stats} />
      </section>

      <section>
        <div className="eyebrow ex-legend-hd">What the colours mean</div>
        <ul className="ex-legend-kinds">
          {kinds.map(([k, n]) => (
            <li key={k}><span className="dot" style={{ background: kindVar(k) }} />{kindNoun(k)}<span className="mono muted">{fmt(n)}</span></li>
          ))}
        </ul>
      </section>

      <section>
        <div className="ex-legend-hd row" style={{ justifyContent: "space-between" }}>
          <span className="eyebrow" title="Groups found automatically: people and ideas more linked to each other than to the rest">Biggest groups</span>
          {colorBy !== "community" ? <button className="ex-linkbtn" onClick={onColor}>Colour by group</button> : null}
        </div>
        <ol className="ex-legend-comms">
          {comms.map(({ ci, ...c }) => (
            <li key={ci}>
              <span className="ex-legend-sw" style={{ background: communityVar(ci) }} aria-hidden />
              <span className="ex-legend-size num">{fmt(c.size)}</span>
              <span className="ex-legend-core">
                {c.core.slice(0, 3).map((name, k) => {
                  const i = coreIdx(ci, name);
                  return (
                    <span key={name}>
                      {k ? <span className="muted"> · </span> : null}
                      {i >= 0 ? <button className="ex-legend-pick" onClick={() => onPick(i)} title={`Select ${name}`}>{name}</button> : name}
                    </span>
                  );
                })}
              </span>
            </li>
          ))}
        </ol>
      </section>

      <section>
        <div className="eyebrow ex-legend-hd">How to use the map</div>
        <ul className="ex-legend-how">
          <li><b>Click</b> a dot to see what it is and read its verses; <span className="kbd">Esc</span> clears it.</li>
          <li><b>Drag</b> to move, <b>scroll</b> or <span className="kbd">+</span> <span className="kbd">−</span> to zoom, <span className="kbd">0</span> to see everything.</li>
          <li><b>Search</b> rings every match in gold; <span className="kbd">↵</span> flies to the first.</li>
          <li><b>Kinds</b> (people, ideas …) hide or show with a click; shift-click shows just that kind.</li>
          <li>A <b>line</b> joins two dots that verses link. One line can rest on several verses, which is why the counts in the
            header are larger than the number of lines.</li>
        </ul>
      </section>
    </div>
  );
}

// ---------------------------------------------------------------- List view (< 1024 px): every entity, by rank
/** kind families for the list's filter chips; a kind outside them falls under "Other" */
const LIST_GROUPS: { key: string; label: string; kinds: string[] }[] = [
  { key: "person", label: "Person", kinds: ["person", "group", "lineage"] },
  { key: "concept", label: "Concept", kinds: ["concept", "dilemma", "emotion", "practice"] },
  { key: "place", label: "Place", kinds: ["place"] },
  { key: "story", label: "Story", kinds: ["story", "event"] },
  { key: "mech", label: "Curse · Boon · Vow", kinds: ["curse", "boon", "vow", "conflict", "prophecy"] },
  { key: "text", label: "Text", kinds: ["text", "meter", "ascription"] },
  { key: "object", label: "Object", kinds: ["object"] },
  { key: "other", label: "Other", kinds: [] },
];
const PAGE = 60;

function EntityList({ fg, table, slug, matches, selected, onPick }: {
  fg: FullGraph; table: EntityTable; slug: string; matches: number[] | null; selected: number | null; onPick: (i: number) => void;
}) {
  const [group, setGroup] = useState<string | null>(null);
  const [limit, setLimit] = useState(PAGE);
  const groupOfKind = useMemo(() => fg.kinds.map((k) => LIST_GROUPS.find((g) => g.kinds.includes(k))?.key ?? "other"), [fg]);
  const byRank = useMemo(() => fg.nodes.map((_, i) => i).sort((a, b) => fg.nodes[b][4] - fg.nodes[a][4]), [fg]);
  const base = matches ?? byRank;
  const counts = useMemo(() => {
    const c = new Map<string, number>();
    for (const i of base) c.set(groupOfKind[fg.nodes[i][3]], (c.get(groupOfKind[fg.nodes[i][3]]) ?? 0) + 1);
    return c;
  }, [base, fg, groupOfKind]);
  const rows = useMemo(() => (group ? base.filter((i) => groupOfKind[fg.nodes[i][3]] === group) : base), [base, group, fg, groupOfKind]);
  useEffect(() => setLimit(PAGE), [group, matches]);
  const chips = LIST_GROUPS.filter((g) => counts.get(g.key));

  return (
    <div className="ex-list" role="region" aria-label="People, places and ideas, most connected first">
      <div className="ex-list-chips" role="group" aria-label="Filter the list by kind">
        <button className={`ex-list-chip${group === null ? " on" : ""}`} aria-pressed={group === null} onClick={() => setGroup(null)}>
          All <span className="n">{fmt(base.length)}</span>
        </button>
        {chips.map((g) => (
          <button key={g.key} className={`ex-list-chip${group === g.key ? " on" : ""}`} aria-pressed={group === g.key}
            onClick={() => setGroup(group === g.key ? null : g.key)}>
            {g.label} <span className="n">{fmt(counts.get(g.key) ?? 0)}</span>
          </button>
        ))}
      </div>
      {rows.length ? (
        <ol className="ex-list-rows">
          {rows.slice(0, limit).map((i) => {
            const r = table.rows[i];
            const kind = fg.kinds[fg.nodes[i][3]];
            const ic = iconFor(kind);
            const first = r?.[6] ?? null;
            return (
              <li key={i} className={i === selected ? "on" : ""}>
                <button className="ex-list-main" onClick={() => onPick(i)} title={`Show ${fg.labels[i]} in the graph`}>
                  <span className="ex-list-ico" aria-hidden>{ic ? <Icon name={ic} size={18} /> : <span style={{ color: kindVar(kind) }}>{kindGlyph(kind)}</span>}</span>
                  <span className="ex-list-t">
                    <span className="ex-list-l">{fg.labels[i]}</span>
                    <span className="ex-list-k"><span className="dot" style={{ background: kindVar(kind) }} />{kind}</span>
                  </span>
                </button>
                {first ? (
                  <a className="ex-list-v" href={href(readRoute(slug, first))} title={`Read where ${fg.labels[i]} is first named`}>
                    <span className="mono">{first}</span><span aria-hidden>›</span>
                  </a>
                ) : null}
              </li>
            );
          })}
        </ol>
      ) : <p className="ex-hud-empty ex-list-none">Nothing matches.</p>}
      {rows.length > limit ? (
        <button className="btn ex-list-more" onClick={() => setLimit((n) => n + PAGE * 2)}>
          Show more · {fmt(rows.length - limit)} left
        </button>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------- mini graph (book view: where a book's cast sits)
export function MiniGraph({ slug, focus, height = 300, caption }: {
  slug: string; focus: [number, number][]; height?: number; caption?: string;
}) {
  const d = useLoad(`studio|${slug}`, () => Promise.all([loadFullGraph(slug), entityTable(slug)]));
  const fg = d.data?.[0];
  const table = d.data?.[1];
  const ref = useRef<GraphCanvasHandle>(null);
  const stage = useRef<HTMLDivElement>(null);
  const nodes = useMemo<GNode[]>(() => {
    if (!fg) return [];
    const rankOf = new Map<number, number>(focus.map(([i], k) => [i, 1000 - k]));
    return fg.nodes.map(([x, y, , kind, rank], i) => {
      const on = rankOf.has(i);
      // the rest of the pack is context only: grey, small, unlabelled
      return {
        x, y, label: on ? fg.labels[i] : "", rank: on ? rankOf.get(i)! : 0,
        r: on ? 2.6 + rank / 300 : 1.1, color: on ? kindVar(fg.kinds[kind]) : "var(--ex-ghost)",
      };
    });
  }, [fg, focus]);
  const edges = useMemo<GEdge[]>(() => {
    if (!fg) return [];
    const on = new Set(focus.map(([i]) => i));
    return fg.edges.filter((e) => on.has(e[0]) && on.has(e[1])).map(([a, b, l]) => ({ a, b, color: edgeVar(fg.layers[l]), alpha: 0.35 }));
  }, [fg, focus]);
  // once sized, zoom onto the cast: centre on the member nearest its centroid, scaled to its spread
  useEffect(() => {
    if (!fg || !focus.length) return;
    const pts = focus.map(([i]) => fg.nodes[i]).filter(Boolean);
    if (!pts.length) return;
    const cx = pts.reduce((s, n) => s + n[0], 0) / pts.length, cy = pts.reduce((s, n) => s + n[1], 0) / pts.length;
    let best = focus[0][0], bd = Infinity;
    for (const [i] of focus) {
      const n = fg.nodes[i];
      if (!n) continue;
      const dd = Math.hypot(n[0] - cx, n[1] - cy);
      if (dd < bd) { bd = dd; best = i; }
    }
    const xs = fg.nodes.map((n) => n[0]), ys = fg.nodes.map((n) => n[1]);
    const spread = (a: number[]) => Math.max(1, Math.max(...a) - Math.min(...a));
    const zoom = Math.max(1, Math.min(3.5, 0.75 * Math.min(spread(xs) / spread(pts.map((n) => n[0])), spread(ys) / spread(pts.map((n) => n[1])))));
    let t = 0;
    const go = (n: number) => {
      const cv = stage.current?.querySelector("canvas");
      if (cv && parseFloat(cv.style.width) > 0) t = window.setTimeout(() => ref.current?.focus(best, zoom), 150);
      else if (n < 50) t = window.setTimeout(() => go(n + 1), 80);
    };
    go(0);
    return () => clearTimeout(t);
  }, [fg, focus]);
  return (
    <figure className="ex-mini">
      <div className="ex-mini-stage obsidian" style={{ height }} ref={stage}>
        {fg && table ? (
          <GraphCanvas ref={ref} nodes={nodes} edges={edges} labelDensity={0.75} edgeAlpha={0.3} fitPadding={0.08}
            onSelect={(i) => { if (i !== null && table.rows[i]) navigate({ view: "explore", slug, sel: table.rows[i][0] }); }}
            ariaLabel="Where the people and ideas most present in this book sit on the map of the whole text. Click one to open it." />
        ) : <div className="skeleton" style={{ position: "absolute", inset: 0 }} />}
      </div>
      {caption ? <figcaption>{caption}</figcaption> : null}
    </figure>
  );
}

// ---------------------------------------------------------------- connections vs. cited edges (data-driven)
function ConnectionsNote({ pack, fg, stats }: { pack: PackIndexEntry; fg: FullGraph; stats: FullGraphStats }) {
  const drawn = fg.edges.length;
  const pairs = stats.pairs ?? drawn;
  const withN = fg.edges.some((e) => pairN(e) !== undefined);
  const represented = stats.edges_represented ?? (withN ? fg.edges.reduce((s, e) => s + (pairN(e) ?? 0), 0) : null);
  return (
    <p className="ex-legend-note">
      <b className="num">{fmt(drawn)}</b> lines drawn{pairs > drawn ? <> (the strongest of <b className="num">{fmt(pairs)}</b>)</> : null}
      {represented ? <>, resting on <b className="num">{fmt(represented)}</b> verse-cited links between two dots</> : null}
      {stats.mention_edges ? <>{represented ? "; " : ". "}<b className="num">{fmt(stats.mention_edges)}</b> more links tie a verse to
        just one person or idea</> : null}. In all, this text has <span className="num">{fmt(pack.counts.edges)}</span> verse-cited links.
    </p>
  );
}

// ---------------------------------------------------------------- epic inspector: karma chains & mechanics through an entity
/** entity kinds of the mechanics; their links (and the mechanic predicates) are listed with verse badges */
const MECH_KINDS = new Set(["curse", "boon", "vow", "conflict", "prophecy", "dilemma"]);
const GENERIC_CAUSAL = new Set(["CAUSES", "ENABLES", "PREVENTS", "MOTIVATES"]);
interface MechItem { t: number | string; dir: ">" | "<"; locus: string | null; rv: boolean }

function EpicStudy({ pack, id, label, table }: { pack: PackIndexEntry; id: string; label: string; table: EntityTable }) {
  const slug = pack.slug;
  const { openDrawer } = useUI();
  const d = useLoad(`epic-study|${slug}|${id}`, () =>
    Promise.all([loadChains(slug).catch(() => null), loadEgo(slug, id).catch(() => null)]));
  const through = useMemo(() => {
    const cs = d.data?.[0]?.chains ?? [];
    return cs.map((c) => ({
      c,
      w: 3 * c.steps.filter((s) => s.id === id).length + c.steps.filter((s) => s.cast.some((x) => x.id === id)).length
        + c.links.filter((l) => l.from === id || l.to === id).length,
    })).filter((x) => x.w > 0).sort((a, b) => b.w - a.w || b.c.length - a.c.length || a.c.id.localeCompare(b.c.id));
  }, [d.data, id]);
  const mech = useMemo(() => {
    const ego = d.data?.[1];
    const out: { p: string; items: MechItem[]; total: number }[] = [];
    if (!ego) return out;
    for (const [p, items] of Object.entries(ego.n)) {
      const keepP = MECHANIC_P.has(p) && !GENERIC_CAUSAL.has(p);
      const kept: MechItem[] = items.filter(([t]) => keepP || (typeof t === "number" && MECH_KINDS.has(table.rows[t]?.[2] ?? "")))
        .map(([t, dir, locus, rv]) => ({ t, dir, locus, rv: rv === 1 }));
      if (kept.length) out.push({ p, items: kept, total: keepP ? ego.total[p] ?? kept.length : kept.length });
    }
    return out.sort((a, b) => b.items.length - a.items.length || a.p.localeCompare(b.p));
  }, [d.data, table]);

  if (d.loading) return <div className="skeleton" style={{ height: 90 }} />;
  const SHOW = 6;
  return (
    <div className="ex-insp-epic">
      <section className="ex-insp-sec">
        <div className="ex-insp-sec-hd">
          <span className="eyebrow">Cause-and-effect chains through {label}</span>
          {through.length ? <span className="mono muted">{fmt(through.length)}</span> : null}
        </div>
        {through.length ? (
          <ol className="ex-insp-chains">
            {through.slice(0, SHOW).map(({ c }) => (
              <li key={c.id}>
                <a href={href({ view: "explore", slug, tab: "chains", chain: c.id })} title={`Open this chain in the Karma Chains tab`}>
                  <span className="ex-insp-chain-t">{c.title}</span>
                  <span className="ex-insp-chain-m mono">{c.id} · {fmt(c.links.length)} {c.links.length === 1 ? "link" : "links"} · {Math.round(c.explicit_ratio * 100)}% explicit</span>
                </a>
              </li>
            ))}
          </ol>
        ) : <p className="ex-insp-none">No karma chain passes through {label} yet.</p>}
        {through.length > SHOW ? (
          <a className="ex-linkbtn" href={href({ view: "explore", slug, tab: "chains", sel: id })}>All {fmt(through.length)} chains through {label} →</a>
        ) : null}
      </section>

      {mech.length ? (
        <section className="ex-insp-sec">
          <div className="ex-insp-sec-hd"><span className="eyebrow">Curses · boons · vows · conflicts</span></div>
          <ul className="ex-insp-mech">
            {mech.flatMap(({ p, items, total }) => [
              ...items.map((x, k) => {
                const r = typeof x.t === "number" ? table.rows[x.t] : null;
                const tid = r?.[0] ?? String(x.t);
                const ic = r && MECH_KINDS.has(r[2]) ? iconFor(r[2]) : null;
                return (
                  <li key={`${p}|${k}`} className={`ex-mech${x.rv ? " review" : ""}`}>
                    <button className="ex-mech-p" title="See the verse behind this link" onClick={() => openDrawer({
                      type: "edge", slug, s: x.dir === ">" ? id : tid, p, t: x.dir === ">" ? tid : id,
                    })}>{x.dir === ">" ? `${humanPred(p)} →` : `← ${humanPred(p)}`}</button>
                    <span className="ex-mech-t">
                      {ic ? <Icon name={ic} size={16} /> : null}
                      {r ? <EntityChip slug={slug} id={r[0]} label={r[1]} kind={r[2]} /> : <span className="mono">{tid}</span>}
                    </span>
                    {x.locus ? <a className="locus" href={href(readRoute(slug, x.locus))} title="Read this verse">{x.locus}</a> : null}
                    {x.rv ? <Pill kind="review">under review</Pill> : null}
                  </li>
                );
              }),
              ...(total > items.length ? [<li key={`${p}|more`} className="ex-mech-more small muted">{humanPred(p)}: {items.length} of {fmt(total)} shown · “See all links” lists every one</li>] : []),
            ])}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
