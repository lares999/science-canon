// Level 3 – focus on one entity, laid out like a lineage board: the entity in the centre, incoming neighbours in
// the left column and outgoing neighbours in the right column, grouped under predicate headings. Connectors are
// deterministic S-curves whose start points are spread along the centre card in the same order as their targets,
// so they never cross. Bridge hubs (the same figure or idea in other packs) stack under the centre card.
// A second mode, "Live graph", draws the same neighbourhood on a GraphCanvas (LiveGraph.tsx). Layer toggles follow
// the compiled manifest (layers.by_predicate / labels): Structural · Causal for the epics, Doctrinal or Anukramaṇī
// for the other packs – never a hard-coded split.
import { lazy, Suspense, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { titled, useTitle } from "../../lib/title";
import NotFound, { nearestIn } from "../../pages/NotFound";
import { Loading, LocusBadge, Pill } from "../../components/Bits";
import { CrossText } from "../../components/CrossText";
import { ShareActions } from "../../components/ShareCard";
import { packAccent } from "../../lib/bookplateCard";
import {
  entityTable, loadBooks, loadEgo, loadHubs, loadManifest, packBySlug, packs, prettyId, readRoute, unitOf, type EntityTable,
} from "../../lib/data";
import { fmt, humanPred, kindGlyph, kindNoun, kindVar, layerKey, layerVar, packColor, plainLayer, plainPred } from "../../lib/format";
import { canonicalUrl, href, navigate } from "../../lib/router";
import { useUI } from "../../lib/store";
import type { Books, EgoRecord, Hub, PackIndexEntry, PackManifest } from "../../lib/types";
import {
  bookCorpus, ExBar, Failure, isLocus, pkStyle, useHighlight, useLoad, useSessionState, type BookInfo, type Highlight,
} from "./common";

const LiveGraph = lazy(() => import("./LiveGraph"));

const article = (w: string) => (/^[aeiouāīūṛ]/i.test(w) ? "an" : "a");
const capFirst = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** neighbours that make a poor "most often linked with" (books, episodes, metres, index entries) */
const NOT_PEERS = new Set(["text", "story", "verse", "meter", "ascription"]);
const MODES = ["cards", "live"] as const;
type Mode = (typeof MODES)[number];

const DEFAULT_N = 15;
const MAX_N = 40;
const NO_HUBS: never[] = [];

export interface Nb {
  key: string;
  p: string;
  dir: ">" | "<";
  tid: string; // entity id or locus
  label: string;
  kind: string;
  locus: string | null; // the edge's citation
  review: boolean;
  layer: string; // layer key from the manifest (structural / causal / semantic …)
  isLocus: boolean;
}
interface Group {
  p: string;
  layer: string;
  items: Nb[];
}
export interface HubView {
  hub: Hub;
  others: { id: string; slug: string; packTitle: string; label: string; locus: string | null; same: boolean }[];
}
export interface FocusCtx {
  slug: string;
  id: string;
  label: string;
  kind: string;
  cls: string | null;
  degree: number | null;
  first: string | null;
  table: EntityTable;
  unitName: (locus: string) => string | null;
}

export default function Focus({ slug, id }: { slug: string; id: string }) {
  const d = useLoad(`focus|${slug}|${id}`, () =>
    Promise.all([packBySlug(slug), entityTable(slug), loadEgo(slug, id), loadBooks(slug).catch(() => null),
      loadManifest(slug).catch(() => null)]));
  const hubsL = useLoad("hubs", () => loadHubs().catch(() => [] as Hub[]));
  const packsL = useLoad("packs", packs);
  const hl = useHighlight();
  const myHubs = useMemo(() => (hubsL.data ?? []).filter((h) => h.members.some((m) => m.id === id)), [hubsL.data, id]);
  const allPacks = useMemo(() => packsL.data ?? [], [packsL.data]);

  if (d.error) return <div className="page ex"><Failure what={`the neighbourhood of ${id}`} error={d.error} /></div>;
  if (!d.data) {
    return (
      <div className="page ex">
        <div className="skeleton" style={{ height: 18, width: 260, marginBottom: 40 }} />
        <Loading h={120} />
        <div style={{ height: 28 }} />
        <Loading h={420} />
      </div>
    );
  }
  const [pack, table, ego, books, manifest] = d.data;
  return <FocusBody pack={pack} table={table} ego={ego} books={books} manifest={manifest} id={id} hubs={myHubs}
    hubsReady={!hubsL.loading} allPacks={allPacks} hl={hl} />;
}

function FocusBody({ pack, table, ego, books, manifest, id, hubs, hubsReady, allPacks, hl }: {
  pack: PackIndexEntry; table: EntityTable; ego: EgoRecord | null; books: Books | null; manifest: PackManifest | null; id: string;
  hubs: Hub[]; hubsReady: boolean; allPacks: PackIndexEntry[]; hl: Highlight;
}) {
  const { openDrawer } = useUI();
  const slug = pack.slug;
  const idx = table.byId.get(id);
  const row = idx === undefined ? null : table.rows[idx];
  const ctx: FocusCtx = useMemo(() => {
    const names = new Map<string, string>();
    // unit names per corpus (books of secondary corpora carry their own corpus: av:1, vr-ce:2 …)
    if (books) {
      for (const b of books.books as BookInfo[]) {
        const c = bookCorpus(b, books);
        for (const u of b.units) names.set(`${c}:${u[0]}`, u[2] ?? b.name);
      }
    }
    return {
      slug, id, table,
      label: row?.[1] ?? prettyId(id),
      kind: row?.[2] ?? id.split(":")[1]?.split("/")[0] ?? "concept",
      cls: row?.[3] ?? null,
      degree: row?.[4] ?? null,
      first: row?.[6] ?? null,
      unitName: (l: string) => names.get(`${l.split(":")[0]}:${unitOf(l)}`) ?? null,
    };
  }, [slug, id, table, row, books]);
  useTitle(row ? titled(ctx.label, pack.title.en ?? pack.slug) : null);

  const byPred = manifest?.layers?.by_predicate;
  const labels = manifest?.layers?.labels ?? pack.layers;
  const [off, setOff] = useState<ReadonlySet<string>>(() => new Set());
  const [showReview, setShowReview] = useState(true);
  const [all, setAll] = useState(false);
  const [mode, setMode] = useSessionState<Mode>("vr-focus-mode", "cards", MODES);

  // every neighbour in the ego shard, predicates ordered: non-structural (causal / doctrinal …) first, then by total
  const { preds, everyone } = useMemo(() => {
    if (!ego) return { preds: [] as string[], everyone: [] as Nb[] };
    const prim = (p: string) => (layerKey(p, byPred) === "structural" ? 1 : 0);
    const preds = Object.keys(ego.n).sort((a, b) =>
      prim(a) - prim(b) || (ego.total[b] ?? 0) - (ego.total[a] ?? 0) || a.localeCompare(b));
    const everyone: Nb[] = [];
    for (const p of preds) {
      ego.n[p].forEach(([t, dir, locus, rv], k) => {
        const isL = typeof t === "string";
        const r = typeof t === "number" ? table.rows[t] : undefined;
        const tid = isL ? (t as string) : r?.[0] ?? String(t);
        everyone.push({
          key: `${p}|${dir}|${tid}|${k}`, p, dir, tid, locus, review: rv === 1, layer: layerKey(p, byPred),
          label: isL ? tid : r?.[1] ?? prettyId(tid), kind: isL ? "verse" : r?.[2] ?? "concept", isLocus: isL || isLocus(tid),
        });
      });
    }
    return { preds, everyone };
  }, [ego, table, byPred]);

  // the pack's own layers (manifest labels; the fullgraph-only co-cited layer is not an ego predicate)
  const layerKeys = useMemo(() => {
    const ks = new Set<string>(Object.keys(labels ?? {}).filter((k) => k !== "co-cited"));
    for (const n of everyone) ks.add(n.layer);
    return [...ks].sort((a, b) => Number(b === "structural") - Number(a === "structural") || a.localeCompare(b));
  }, [labels, everyone]);
  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const n of everyone) c[n.layer] = (c[n.layer] ?? 0) + 1;
    return { by: c, review: everyone.filter((n) => n.review).length };
  }, [everyone]);
  const toggle = (k: string) => setOff((prev) => {
    const n = new Set(prev);
    if (n.has(k)) n.delete(k);
    else n.add(k);
    return n;
  });

  const filtered = useMemo(() => everyone.filter((n) => !off.has(n.layer) && (showReview || !n.review)), [everyone, off, showReview]);
  const limit = all ? MAX_N : DEFAULT_N;
  const chosen = useMemo(() => roundRobin(filtered, preds, limit), [filtered, preds, limit]);
  const liveItems = useMemo(() => roundRobin(filtered.filter((n) => !n.isLocus), preds, MAX_N), [filtered, preds]);
  const left = useMemo(() => groupSide(chosen, preds, "<"), [chosen, preds]);
  const right = useMemo(() => groupSide(chosen, preds, ">"), [chosen, preds]);
  const totalEdges = ego ? Object.values(ego.total).reduce((s, n) => s + n, 0) : 0;

  const hubViews = useHubViews(hubs, id, allPacks);
  const showHubs = off.has("bridge") ? NO_HUBS : hubViews;
  const live = mode === "live";
  // "most often linked with": the figures and ideas that recur most across this entity's links
  const peers = useMemo(() => {
    const c = new Map<string, { n: number; label: string; kind: string }>();
    for (const nb of everyone) {
      if (nb.isLocus || nb.tid === id || NOT_PEERS.has(nb.kind)) continue;
      const x = c.get(nb.tid) ?? { n: 0, label: nb.label, kind: nb.kind };
      x.n++;
      c.set(nb.tid, x);
    }
    return [...c.entries()].sort((a, b) => b[1].n - a[1].n || a[1].label.localeCompare(b[1].label)).slice(0, 6);
  }, [everyone, id]);

  // an id the pack's graph does not hold is a 404 with the nearest entities, not an empty neighbourhood
  if (!row) {
    const q = id.split("/").pop() ?? id;
    const near = nearestIn(q, table.rows.map((r) => ({
      label: r[1], href: href({ view: "explore", slug: pack.slug, focus: r[0] }), meta: r[2], keys: [r[1], r[0].split("/").pop() ?? r[0]],
    })));
    return (
      <NotFound path={location.pathname} eyebrow="404 · Not found" docTitle="Not found"
        title={<>Nothing called “{q}” here.</>}
        lede={<>The {(pack.title.en ?? pack.slug).replace(/^The\s+/, "")} has {fmt(table.rows.length)} people, places and ideas, and none
          matches <code className="nf-path">{id}</code>. Perhaps one of these:</>}
        suggestions={[...near, { label: pack.title.en ?? pack.slug, href: href({ view: "explore", slug: pack.slug }), meta: "the whole text" }]} />
    );
  }
  return (
    <>
      <div className={`page ex${live ? " ex-page-tight" : ""}`} style={pkStyle(slug)}>
        <ExBar crumbs={[
          { label: "All texts", to: { view: "explore" } },
          { label: pack.title.en ?? slug, to: { view: "explore", slug } },
          { label: ctx.label },
        ]} level="Focus" />

        <header className="ex-focushead">
          <div className="stack" style={{ gap: 12 }}>
            <div className="eyebrow">
              <span style={{ color: kindVar(ctx.kind), marginRight: 6 }}>{kindGlyph(ctx.kind)}</span>
              {capFirst(kindNoun(ctx.kind, ctx.cls))} · {pack.title.en}
            </div>
            <h1 className={`display-1${hl.has(id) ? " ex-lit-text" : ""}`}>{ctx.label}</h1>
            <div className="row">
              {ctx.degree !== null ? <span className="ex-stat" title="Every link here names the verse it comes from"><span className="num">{fmt(ctx.degree)}</span> verse-cited links</span> : null}
              {ctx.first ? <span className="row" style={{ gap: 6 }}><span className="small muted">first named at</span><LocusBadge locus={ctx.first} /></span> : null}
            </div>
          </div>
          <div className="row ex-focus-actions">
            {ctx.first ? (
              <a className="btn gilt" href={href(readRoute(slug, ctx.first))}>Read where first named</a>
            ) : null}
            <a className="btn" href={href({ view: "explore", slug, sel: id })}>Show on the map</a>
            <button className="btn" onClick={() => openDrawer({ type: "node", slug, id })}>Details</button>
            <ShareActions what="entity" url={canonicalUrl({ view: "explore", slug, focus: id })}
              spec={() => ({
                type: "entity", id, slug, label: ctx.label, kind: ctx.kind, packTitle: pack.title.en ?? slug, accent: packAccent(slug),
                cited: ctx.degree, first: ctx.first,
                texts: [...new Set(hubViews.flatMap((h) => h.others.filter((o) => !o.same).map((o) => o.packTitle)))],
              })} />
          </div>
        </header>
        <section className="ex-brief" aria-label={`${ctx.label} in brief`}>
          <span className="eyebrow">In brief</span>
          <p className="ex-brief-lede">
            <b>{ctx.label}</b> is {article(kindNoun(ctx.kind, ctx.cls))} {kindNoun(ctx.kind, ctx.cls)} in the{" "}
            {(pack.title.en ?? pack.slug).replace(/^The\s+/, "")}.
            {ctx.degree !== null ? <> The graph records <b>{fmt(ctx.degree)}</b> links for {ctx.label}, each tied to the verse it comes from.</> : null}
          </p>
          {peers.length ? (
            <div className="ex-brief-row">
              <span className="ex-brief-k">Most often linked with</span>
              <span className="ex-brief-v">
                {peers.map(([pid, x]) => (
                  <a key={pid} className="chip" href={href({ view: "explore", slug, focus: pid })} title={`Open ${x.label}`}>
                    <span style={{ color: kindVar(x.kind) }} aria-hidden>{kindGlyph(x.kind)}</span> {x.label}
                  </a>
                ))}
              </span>
            </div>
          ) : null}
          <p className="ex-brief-how">
            <b>Reading the cards below:</b> each card is one link recorded in a verse. On the left, how others relate to {ctx.label}; on
            the right, how {ctx.label} relates to others. Click a name to open it, or the small link label under it to see its verse.
          </p>
        </section>

        <div className="ex-focus-xt"><CrossText entity={id} max={6} /></div>

        <div className="ex-controls" role="toolbar" aria-label="What to show">
          <div className="seg ex-mode" role="group" aria-label="View">
            <button className={!live ? "on" : ""} aria-pressed={!live} onClick={() => setMode("cards")}>
              <ModeGlyph live={false} /> Cards
            </button>
            <button className={live ? "on" : ""} aria-pressed={live} onClick={() => setMode("live")}>
              <ModeGlyph live /> Graph
            </button>
          </div>
          <div className="seg" role="group" aria-label="Kinds of link">
            {layerKeys.map((k) => (
              <button key={k} className={!off.has(k) ? "on" : ""} aria-pressed={!off.has(k)} onClick={() => toggle(k)}
                title={`${off.has(k) ? "Show" : "Hide"} links about ${plainLayer(k, labels).toLowerCase()}`}>
                <Swatch layer={k} /> {plainLayer(k, labels)} <span className="ex-count">{counts.by[k] ?? 0}</span>
              </button>
            ))}
            <button className={!off.has("bridge") ? "on" : ""} aria-pressed={!off.has("bridge")} disabled={hubsReady && !hubs.length}
              onClick={() => toggle("bridge")} title="The same figure or idea in other Sacred Texts">
              <Swatch layer="bridge" /> In other texts <span className="ex-count">{hubs.length}</span>
            </button>
          </div>
          <button className={`btn${showReview ? "" : " ex-off"}`} aria-pressed={showReview} onClick={() => setShowReview(!showReview)}
            disabled={!counts.review} title="Links still being checked are drawn dashed">
            <Swatch layer="review" /> {showReview ? "Showing" : "Hiding"} links under review <span className="ex-count">{counts.review}</span>
          </button>
          <span className="spacer" />
          <span className="small muted">
            {live
              ? `${liveItems.length} linked figures and ideas drawn${ego ? ` · ${fmt(totalEdges)} links in all` : ""}`
              : `Showing ${chosen.length} of ${filtered.length}${ego ? ` · ${fmt(totalEdges)} links in all` : ""}`}
          </span>
          {!live && filtered.length > DEFAULT_N ? (
            <button className="btn" onClick={() => setAll(!all)} aria-expanded={all}>
              {all ? `Show fewer (${DEFAULT_N})` : `Show more (${Math.min(MAX_N, filtered.length)})`}
            </button>
          ) : null}
        </div>

        {!ego ? <p className="empty ex-gap">No links are recorded for {ctx.label} yet.</p> : null}
        {ego && !chosen.length && !live ? <p className="empty ex-gap">Nothing to show with these choices. Turn a kind of link back on above.</p> : null}

        {!live ? <Board ctx={ctx} left={left} right={right} hubs={showHubs} ego={ego} hl={hl} /> : null}
      </div>
      {live ? (
        <Suspense fallback={<div className="studio ex-studio ex-live"><div className="studio-canvas" /></div>}>
          <LiveGraph ctx={ctx} items={liveItems} preds={preds} hubs={showHubs} labels={labels} />
        </Suspense>
      ) : null}
    </>
  );
}

function ModeGlyph({ live }: { live: boolean }) {
  return (
    <svg className="ex-swatch ex-modeglyph" width="16" height="12" viewBox="0 0 16 12" aria-hidden>
      {live ? (
        <><path d="M8 6 L2.5 2 M8 6 L13.5 2.5 M8 6 L3 10.5 M8 6 L13 10" /><circle cx="8" cy="6" r="2.2" /><circle cx="2.5" cy="2" r="1.2" />
          <circle cx="13.5" cy="2.5" r="1.2" /><circle cx="3" cy="10.5" r="1.2" /><circle cx="13" cy="10" r="1.2" /></>
      ) : (
        <><rect x="0.5" y="1" width="4.5" height="3" /><rect x="0.5" y="8" width="4.5" height="3" /><rect x="11" y="4.5" width="4.5" height="3" />
          <path d="M5 2.5 C8 2.5 8 6 11 6 M5 9.5 C8 9.5 8 6 11 6" /></>
      )}
    </svg>
  );
}

function Swatch({ layer }: { layer: string }) {
  if (layer === "review") {
    return (
      <svg className="ex-swatch" width="18" height="8" aria-hidden>
        <line x1="0" y1="4" x2="18" y2="4" className="edge causal review" />
      </svg>
    );
  }
  return (
    <svg className="ex-swatch" width="18" height="8" aria-hidden>
      <line x1="0" y1="4" x2="18" y2="4" className={`edge ${layer}`} style={{ stroke: layer === "bridge" ? "var(--bridge)" : layerVar(layer) }} />
    </svg>
  );
}

/** Pick up to `limit` neighbours, one per predicate per round; predicates alternate primary (causal / doctrinal …) and
 *  structural so that both stay represented in the default view. */
function roundRobin(items: Nb[], preds: string[], limit: number): Nb[] {
  const qs = preds.map((p) => items.filter((n) => n.p === p)).filter((q) => q.length);
  const c = qs.filter((q) => q[0].layer !== "structural");
  const s = qs.filter((q) => q[0].layer === "structural");
  const queues: Nb[][] = [];
  for (let i = 0; i < Math.max(c.length, s.length); i++) {
    if (c[i]) queues.push(c[i]);
    if (s[i]) queues.push(s[i]);
  }
  const out: Nb[] = [];
  for (let round = 0; out.length < limit; round++) {
    let added = false;
    for (const q of queues) {
      if (round < q.length && out.length < limit) {
        out.push(q[round]);
        added = true;
      }
    }
    if (!added) break;
  }
  return out;
}

function groupSide(chosen: Nb[], preds: string[], dir: ">" | "<"): Group[] {
  const out: Group[] = [];
  for (const p of preds) {
    const items = chosen.filter((n) => n.p === p && n.dir === dir);
    if (items.length) out.push({ p, layer: items[0].layer, items });
  }
  return out;
}

function useHubViews(hubs: Hub[], id: string, allPacks: PackIndexEntry[]): HubView[] {
  const key = hubs.length && allPacks.length ? `hublabels|${hubs.map((h) => h.id).join(",")}` : null;
  const labels = useLoad(key, async () => {
    const pids = [...new Set(hubs.flatMap((h) => h.members.map((m) => m.pack)))];
    const tabs = await Promise.all(pids.map(async (pid) => {
      const p = allPacks.find((x) => x.id === pid);
      try {
        return p ? ([pid, await entityTable(p.slug)] as const) : null;
      } catch {
        return null;
      }
    }));
    const m = new Map<string, EntityTable>();
    for (const t of tabs) if (t) m.set(t[0], t[1]);
    return m;
  });
  return useMemo(() => {
    const myPack = id.split(":")[0];
    return hubs.map((hub) => ({
      hub,
      others: hub.members.filter((m) => m.id !== id).map((m) => {
        const p = allPacks.find((x) => x.id === m.pack);
        return {
          id: m.id, slug: p?.slug ?? "", packTitle: p?.title.en ?? m.pack, locus: m.locus, same: m.pack === myPack,
          label: labels.data?.get(m.pack)?.label(m.id) ?? prettyId(m.id),
        };
      }).sort((a, b) => Number(a.same) - Number(b.same)),
    }));
  }, [hubs, id, allPacks, labels.data]);
}

// ---------------------------------------------------------------- the board
const K = { cap: 34, head: 28, card: 50, gap: 6, groupGap: 20, centreH: 150, hubTop: 26, hubHead: 44, hubRow: 30, hubPad: 10, hubGap: 12 };
const hubH = (h: HubView) => K.hubHead + Math.max(1, h.others.length) * K.hubRow + K.hubPad;

function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setW(el.clientWidth);
    const ro = new ResizeObserver((es) => {
      const cw = Math.round(es[0].contentRect.width);
      setW((p) => (p === cw ? p : cw));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

interface Placed<T> { item: T; x: number; y: number; w: number; h: number }
interface Wire { key: string; d: string; cls: string; edge?: Nb }

function Board({ ctx, left, right, hubs, ego, hl }: {
  ctx: FocusCtx; left: Group[]; right: Group[]; hubs: HubView[]; ego: EgoRecord | null; hl: Highlight;
}) {
  const [ref, W] = useWidth();
  const [hover, setHover] = useState<string | null>(null);
  const { openDrawer } = useUI();
  const wide = W >= 860;
  const openEdge = (nb: Nb) => openDrawer({
    type: "edge", slug: ctx.slug, s: nb.dir === ">" ? ctx.id : nb.tid, p: nb.p, t: nb.dir === ">" ? nb.tid : ctx.id,
  });

  const lay = useMemo(() => {
    if (!wide) return null;
    const centreW = clamp(W * 0.24, 230, 300);
    const sideW = clamp((W - centreW) / 2 - 96, 200, 330);
    const lx = 0, rx = W - sideW, cx = (W - centreW) / 2;
    const stack = (groups: Group[], x: number) => {
      const heads: Placed<Group>[] = [];
      const cards: Placed<Nb>[] = [];
      let y = 0;
      for (const g of groups) {
        heads.push({ item: g, x, y, w: sideW, h: K.head });
        y += K.head;
        for (const nb of g.items) {
          cards.push({ item: nb, x, y, w: sideW, h: K.card });
          y += K.card + K.gap;
        }
        y += K.groupGap - K.gap;
      }
      return { heads, cards, h: Math.max(0, y - K.groupGap) };
    };
    const L = stack(left, lx), R = stack(right, rx);
    const hubsH = hubs.reduce((s, h) => s + hubH(h) + K.hubGap, 0);
    const blockH = K.centreH + (hubs.length ? K.hubTop + hubsH - K.hubGap : 0);
    const H = Math.max(L.h, R.h, blockH, K.centreH + 40);
    const shift = (s: { heads: Placed<Group>[]; cards: Placed<Nb>[]; h: number }) => {
      const off = K.cap + (H - s.h) / 2;
      s.heads.forEach((p) => (p.y += off));
      s.cards.forEach((p) => (p.y += off));
    };
    shift(L);
    shift(R);
    const cy = K.cap + (H - blockH) / 2;
    const centre = { x: cx, y: cy, w: centreW, h: K.centreH };
    const hubPlaced: Placed<HubView>[] = [];
    let hy = cy + K.centreH + K.hubTop;
    for (const h of hubs) {
      hubPlaced.push({ item: h, x: cx, y: hy, w: centreW, h: hubH(h) });
      hy += hubH(h) + K.hubGap;
    }
    // connectors: start points spread along the centre's edge in target order → no crossings
    const wires: Wire[] = [];
    const fan = (cards: Placed<Nb>[], side: "l" | "r") => {
      const x1 = side === "l" ? cx : cx + centreW;
      const n = cards.length;
      cards.forEach((c, i) => {
        const y1 = centre.y + 22 + (n > 1 ? ((K.centreH - 44) * i) / (n - 1) : (K.centreH - 44) / 2);
        const x2 = side === "l" ? c.x + c.w : c.x;
        const y2 = c.y + c.h / 2;
        const mx = (x1 + x2) / 2;
        wires.push({
          key: c.item.key, edge: c.item,
          d: `M${x1},${y1.toFixed(1)} C${mx},${y1.toFixed(1)} ${mx},${y2.toFixed(1)} ${x2},${y2.toFixed(1)}`,
          cls: `edge ${c.item.layer}${c.item.review ? " review" : ""}`,
        });
      });
    };
    fan(L.cards, "l");
    fan(R.cards, "r");
    for (const h of hubPlaced) {
      const x = cx + 18;
      wires.push({ key: `hub:${h.item.hub.id}`, d: `M${x},${centre.y + K.centreH} V${h.y}`, cls: "edge bridge" });
    }
    return { H: H + K.cap, lx, rx, sideW, centre, L, R, hubs: hubPlaced, wires };
  }, [wide, W, left, right, hubs]);

  const centreCard = (style?: CSSProperties) => <CentreCard ctx={ctx} style={style} lit={hl.has(ctx.id)} />;

  return (
    <div ref={ref} className="ex-board-wrap">
      {W === 0 ? null : lay ? (
        <div className="ex-board" style={{ height: lay.H }}>
          <svg className="ex-wires" width={W} height={lay.H} aria-hidden>
            {lay.wires.map((w) => (
              <path key={w.key} d={w.d} className={`${w.cls}${hover ? (hover === w.key ? " on" : " dim") : ""}`} />
            ))}
            {lay.wires.map((w) => w.edge ? (
              <path key={`hit-${w.key}`} d={w.d} className="ex-hit" onClick={() => openEdge(w.edge!)}
                onMouseEnter={() => setHover(w.key)} onMouseLeave={() => setHover(null)}>
                <title>{`${humanPred(w.edge.p)} · see the verse`}</title>
              </path>
            ) : null)}
          </svg>
          {left.length ? <div className="ex-cap" style={{ left: lay.lx, width: lay.sideW }}>How others relate to {ctx.label}</div> : null}
          {right.length ? <div className="ex-cap right" style={{ left: lay.rx, width: lay.sideW }}>How {ctx.label} relates to others</div> : null}
          {[...lay.L.heads.map((h) => ({ h, side: "l" as const })), ...lay.R.heads.map((h) => ({ h, side: "r" as const }))].map(({ h, side }) => (
            <GroupHead key={`${side}-${h.item.p}`} g={h.item} side={side} ego={ego} style={{ left: h.x, top: h.y, width: h.w, height: h.h }} />
          ))}
          {[...lay.L.cards.map((c) => ({ c, side: "l" as const })), ...lay.R.cards.map((c) => ({ c, side: "r" as const }))].map(({ c, side }) => (
            <NbCard key={c.item.key} nb={c.item} ctx={ctx} side={side} lit={hl.has(c.item.tid) || hl.has(c.item.locus)}
              hot={hover === c.item.key} onHover={setHover} onEdge={openEdge}
              style={{ left: c.x, top: c.y, width: c.w, height: c.h }} />
          ))}
          {centreCard({ left: lay.centre.x, top: lay.centre.y, width: lay.centre.w, height: lay.centre.h })}
          {lay.hubs.map((h) => (
            <HubCard key={h.item.hub.id} h={h.item} onHover={setHover} style={{ left: h.x, top: h.y, width: h.w, height: h.h }} />
          ))}
        </div>
      ) : (
        <div className="ex-stackboard">
          {centreCard()}
          {left.length ? (
            <section>
              <div className="ex-cap flow">How others relate to {ctx.label}</div>
              {left.map((g) => <FlowGroup key={g.p} g={g} side="l" ctx={ctx} ego={ego} hl={hl} onEdge={openEdge} />)}
            </section>
          ) : null}
          {right.length ? (
            <section>
              <div className="ex-cap flow">How {ctx.label} relates to others</div>
              {right.map((g) => <FlowGroup key={g.p} g={g} side="r" ctx={ctx} ego={ego} hl={hl} onEdge={openEdge} />)}
            </section>
          ) : null}
          {hubs.length ? (
            <section>
              <div className="ex-cap flow">In other texts</div>
              <div className="stack">{hubs.map((h) => <HubCard key={h.hub.id} h={h} />)}</div>
            </section>
          ) : null}
        </div>
      )}
    </div>
  );
}

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

function CentreCard({ ctx, style, lit }: { ctx: FocusCtx; style?: CSSProperties; lit: boolean }) {
  const { openDrawer } = useUI();
  return (
    <div className={`ex-centre plate bookplate${style ? " abs" : ""}${lit ? " hl" : ""}`} style={style}>
      <div className="eyebrow"><span style={{ color: kindVar(ctx.kind) }}>{kindGlyph(ctx.kind)}</span> {kindNoun(ctx.kind, ctx.cls)}</div>
      <div className="ex-centre-label" title={ctx.label}>{ctx.label}</div>
      <div className="row ex-centre-foot">
        {ctx.degree !== null ? <span className="small muted">{fmt(ctx.degree)} links</span> : null}
        <button className="ex-linkbtn" onClick={() => openDrawer({ type: "node", slug: ctx.slug, id: ctx.id })}>details ↗</button>
      </div>
    </div>
  );
}

function GroupHead({ g, side, ego, style }: { g: Group; side: "l" | "r"; ego: EgoRecord | null; style?: CSSProperties }) {
  const total = ego?.total[g.p] ?? g.items.length;
  const inShard = ego?.n[g.p]?.length ?? g.items.length;
  const tip = `${g.items.length} shown here · ${fmt(Math.max(total, inShard))} “${humanPred(g.p)}” links in all`;
  return (
    <div className={`ex-ghead ${side}${style ? " abs" : ""}`} style={style} title={tip}>
      <span className={`ex-ghead-rule ${g.layer}`} aria-hidden />
      <span className="ex-ghead-p">{side === "l" ? `${plainPred(g.p)} →` : `→ ${plainPred(g.p)}`}</span>
      <span className="mono muted">{g.items.length}{total > g.items.length ? ` of ${fmt(total)}` : ""}</span>
    </div>
  );
}

function NbCard({ nb, ctx, side, lit, hot, onHover, onEdge, style }: {
  nb: Nb; ctx: FocusCtx; side: "l" | "r"; lit: boolean; hot?: boolean; onHover?: (k: string | null) => void;
  onEdge: (nb: Nb) => void; style?: CSSProperties;
}) {
  const s = nb.dir === ">" ? ctx.label : nb.label;
  const t = nb.dir === ">" ? nb.label : ctx.label;
  const unitName = nb.isLocus ? ctx.unitName(nb.tid) : null;
  return (
    <div className={`ex-card ${side} ${nb.layer}${nb.review ? " review" : ""}${lit ? " hl" : ""}${hot ? " hot" : ""}${style ? " abs" : ""}`}
      style={style} onMouseEnter={() => onHover?.(nb.key)} onMouseLeave={() => onHover?.(null)}
      onFocus={() => onHover?.(nb.key)} onBlur={() => onHover?.(null)}>
      {nb.isLocus ? (
        <div className="ex-card-main">
          <LocusBadge locus={nb.tid} onClick={() => navigate(readRoute(ctx.slug, nb.tid))} />
          {unitName ? <span className="ex-card-sub">{unitName}</span> : null}
        </div>
      ) : (
        <button className="ex-card-main" onClick={() => navigate({ view: "explore", slug: ctx.slug, focus: nb.tid })} title={`Open ${nb.label}`}>
          <span className="g" style={{ color: kindVar(nb.kind) }}>{kindGlyph(nb.kind)}</span>
          <span className="ex-card-label">{nb.label}</span>
        </button>
      )}
      <button className="ex-card-edge" onClick={() => onEdge(nb)} title={`See the verse: ${s} ${humanPred(nb.p)} ${t}`}>
        <span>{plainPred(nb.p)}</span>
        {nb.locus && nb.locus !== nb.tid ? <span className="mono">{nb.locus}</span> : null}
        {nb.review ? <span className="ex-rv">under review</span> : null}
      </button>
    </div>
  );
}

function FlowGroup({ g, side, ctx, ego, hl, onEdge }: {
  g: Group; side: "l" | "r"; ctx: FocusCtx; ego: EgoRecord | null; hl: Highlight; onEdge: (nb: Nb) => void;
}) {
  return (
    <div className={`ex-flowgroup ${g.layer}`}>
      <GroupHead g={g} side={side} ego={ego} />
      <div className="stack" style={{ gap: 6 }}>
        {g.items.map((nb) => (
          <NbCard key={nb.key} nb={nb} ctx={ctx} side="r" lit={hl.has(nb.tid) || hl.has(nb.locus)} onEdge={onEdge} />
        ))}
      </div>
    </div>
  );
}

function HubCard({ h, style, onHover }: { h: HubView; style?: CSSProperties; onHover?: (k: string | null) => void }) {
  const { openDrawer } = useUI();
  const key = `hub:${h.hub.id}`;
  return (
    <div className={`ex-hub${style ? " abs" : ""}`} style={style} onMouseEnter={() => onHover?.(key)} onMouseLeave={() => onHover?.(null)}>
      <button className="ex-hub-hd" onClick={() => openDrawer({ type: "hub", id: h.hub.id })} title="The same figure or idea across the Sacred Texts">
        <span className="gilt">✺</span>
        <span className="ex-hub-label">{h.hub.label}</span>
        <Pill kind="bridge">{h.hub.origin === "curated" || h.hub.members.every((m) => m.status === "approved") ? "verified" : "matched by name"}</Pill>
      </button>
      {h.others.length ? (
        <ul>
          {h.others.map((m) => (
            <li key={m.id}>
              <button disabled={!m.slug} onClick={() => navigate({ view: "explore", slug: m.slug, focus: m.id })}
                title={`${m.label} in ${m.packTitle}${m.same ? " (another name in this text)" : ""}`}>
                <span className="dot" style={{ background: m.slug ? packColor(m.slug) : "var(--text-4)" }} />
                <span className="ex-hub-m">{m.label}</span>
                <span className="ex-hub-p">{m.same ? "also called" : m.packTitle}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : <p className="small muted ex-hub-empty">Not found in other texts yet.</p>}
    </div>
  );
}
