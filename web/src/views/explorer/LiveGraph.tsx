// Focus "Live graph" mode: the entity and its ego neighbours (≤ 40, from the ego shard) on a deterministic radial
// layout computed here – the entity at the centre, neighbours on rings by layer, each predicate group a contiguous
// sector (no simulation). Ties among the neighbours come from the pack's fullgraph. Clicking a node opens it in the
// docked Study Inspector, which offers "Focus" and the edge provenance of every tie to the centre.
import { useEffect, useMemo, useRef, useState } from "react";
import { GraphCanvas, type GEdge, type GNode, type GraphCanvasHandle } from "../../components/GraphCanvas";
import { StudyInspector } from "../../components/StudyInspector";
import { loadFullGraph } from "../../lib/data";
import { fmt, humanPred, kindVar, layerVar, plainLayer } from "../../lib/format";
import { href } from "../../lib/router";
import type { DrawerState } from "../../lib/store";
import { useLoad } from "./common";
import type { FocusCtx, HubView, Nb } from "./Focus";
import { edgeVar } from "./Studio";

interface LNode {
  role: "centre" | "nb" | "hub";
  id: string;
  label: string;
  rels: Nb[];
  hub?: HubView;
  group: number; // index into groups (-1 for the centre)
}
interface LGroup {
  key: string; // predicate or "bridge"
  layer: string;
  title: string;
  members: number[]; // local node indices
}

const R = 500;

export default function LiveGraph({ ctx, items, preds, hubs, labels }: {
  ctx: FocusCtx; items: Nb[]; preds: string[]; hubs: HubView[]; labels?: Record<string, string>;
}) {
  const slug = ctx.slug;
  const fgL = useLoad(`livefg|${slug}`, () => loadFullGraph(slug).catch(() => null));
  const fg = fgL.data ?? null;
  const ref = useRef<GraphCanvasHandle>(null);
  const [sel, setSel] = useState<number | null>(null);
  const [edgeState, setEdgeState] = useState<DrawerState | null>(null);
  const [lit, setLit] = useState<number | null>(null); // group under the pointer in the legend
  const [pinned, setPinned] = useState<number | null>(null);
  // phones: labels sit right of their dots, so give the ring more margin when fitting
  const [narrow] = useState(() => typeof matchMedia !== "undefined" && matchMedia("(max-width: 640px)").matches);

  const model = useMemo(() => {
    const byT = new Map<string, Nb[]>();
    for (const nb of items) {
      if (nb.isLocus) continue; // verses are never drawn as dots
      const a = byT.get(nb.tid);
      if (a) a.push(nb);
      else byT.set(nb.tid, [nb]);
    }
    const ln: LNode[] = [{ role: "centre", id: ctx.id, label: ctx.label, rels: [], group: -1 }];
    const groups: LGroup[] = [];
    const gOf = new Map<string, number>();
    const order = (p: string) => { const i = preds.indexOf(p); return i < 0 ? 999 : i; };
    const entries = [...byT.entries()].sort((a, b) => order(a[1][0].p) - order(b[1][0].p));
    for (const [tid, rels] of entries) {
      const p = rels[0].p;
      let g = gOf.get(p);
      if (g === undefined) {
        g = groups.length;
        gOf.set(p, g);
        groups.push({ key: p, layer: rels[0].layer, title: humanPred(p), members: [] });
      }
      groups[g].members.push(ln.length);
      ln.push({ role: "nb", id: tid, label: rels[0].label, rels, group: g });
    }
    if (hubs.length) {
      const g = groups.length;
      groups.push({ key: "bridge", layer: "bridge", title: "across the canon", members: [] });
      for (const h of hubs) {
        groups[g].members.push(ln.length);
        ln.push({ role: "hub", id: h.hub.id, label: `✺ ${h.hub.label}`, rels: [], hub: h, group: g });
      }
    }
    return { ln, groups };
  }, [items, preds, hubs, ctx.id, ctx.label]);

  // deterministic radial layout: one sector per predicate group (gaps between), rings by layer
  const nodes = useMemo<GNode[]>(() => {
    const { ln, groups } = model;
    const n = ln.length - 1;
    const gaps = groups.length > 1 ? groups.length : 0;
    const step = (Math.PI * 2) / Math.max(1, n + gaps * 0.8);
    const primary = groups.some((g) => g.layer !== "structural" && g.layer !== "bridge");
    const structural = groups.some((g) => g.layer === "structural");
    const two = primary && structural;
    const rankOf = (id: string) => {
      if (!fg) return 300;
      const i = ctx.table.byId.get(id);
      return i === undefined ? 300 : fg.nodes[i]?.[4] ?? 300;
    };
    const out: GNode[] = [{ x: 0, y: 0, r: 11, color: kindVar(ctx.kind), label: ctx.label, rank: 2000 }];
    let slot = 0;
    for (const g of groups) {
      g.members.forEach((li, k) => {
        const a = -Math.PI / 2 + (slot + 0.5) * step;
        slot++;
        const base = two ? (g.layer === "structural" ? R : R * 0.64) : R;
        const stagger = n > 16 && g.members.length > 2 && k % 2 ? R * 0.15 : 0;
        const node = ln[li];
        const rank = node.role === "hub" ? 900 : rankOf(node.id);
        out.push({
          x: Math.cos(a) * (base + stagger), y: Math.sin(a) * (base + stagger),
          r: node.role === "hub" ? 5 : 3.4 + rank / 260,
          color: node.role === "hub" ? "var(--gilt)" : kindVar(node.rels[0]?.kind ?? "concept"),
          label: node.label, rank: 1000 + rank,
        });
      });
      slot += gaps ? 0.8 : 0;
    }
    return out;
  }, [model, fg, ctx.kind, ctx.label, ctx.table]);

  const edges = useMemo<GEdge[]>(() => {
    const { ln } = model;
    const out: GEdge[] = [];
    ln.forEach((node, i) => {
      if (node.role === "nb") {
        out.push({ a: 0, b: i, color: layerVar(node.rels[0].layer), alpha: 0.62, dashed: node.rels.every((r) => r.review) });
      } else if (node.role === "hub") out.push({ a: 0, b: i, color: "var(--bridge)", alpha: 0.7 });
    });
    if (fg) {
      const local = new Map<number, number>();
      ln.forEach((node, i) => {
        if (node.role !== "nb") return;
        const gi = ctx.table.byId.get(node.id);
        if (gi !== undefined) local.set(gi, i);
      });
      const me = ctx.table.byId.get(ctx.id);
      for (const [a, b, l, , rv] of fg.edges) {
        if (a === me || b === me) continue;
        const x = local.get(a), y = local.get(b);
        if (x !== undefined && y !== undefined) out.push({ a: x, b: y, color: edgeVar(fg.layers[l]), alpha: 0.1, dashed: rv === 1 });
      }
    }
    return out;
  }, [model, fg, ctx.table, ctx.id]);

  const group = pinned ?? lit;
  const highlight = useMemo(() => (group !== null ? new Set(model.groups[group]?.members ?? []) : null), [group, model]);
  const ties = edges.length;

  // inspector
  const node = sel !== null ? model.ln[sel] : null;
  const nodeState = useMemo<DrawerState | null>(() => {
    if (!node) return null;
    if (node.role === "hub") return { type: "hub", id: node.id };
    return { type: "node", slug, id: node.id };
  }, [node, slug]);
  const state = edgeState ?? nodeState;
  useEffect(() => setEdgeState(null), [sel]);
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setSel(null);
        setPinned(null);
      }
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);

  const header = node && node.role !== "centre" ? (
    <div className="stack" style={{ gap: 14 }}>
      {edgeState ? (
        <button className="btn" style={{ alignSelf: "flex-start" }} onClick={() => setEdgeState(null)}>← {node.label}</button>
      ) : null}
      {node.role === "nb" ? (
        <>
          <div className="ex-insp-actions">
            <a className="btn gilt" href={href({ view: "explore", slug, focus: node.id })}>Open {node.label}</a>
            <a className="btn" href={href({ view: "explore", slug, sel: node.id })}>Show on the map</a>
          </div>
          <div className="ex-insp-rels">
            <div className="eyebrow">Links with {ctx.label} · click one to see its verse</div>
            {node.rels.map((r) => (
              <button key={r.key} className={`ex-rel ${r.layer}${r.review ? " review" : ""}`}
                onClick={() => setEdgeState({ type: "edge", slug, s: r.dir === ">" ? ctx.id : r.tid, p: r.p, t: r.dir === ">" ? r.tid : ctx.id })}>
                <span className="ex-rel-p">{r.dir === ">" ? `${humanPred(r.p)} →` : `← ${humanPred(r.p)}`}</span>
                {r.locus ? <span className="mono">{r.locus}</span> : null}
                {r.review ? <span className="ex-rv">under review</span> : null}
              </button>
            ))}
          </div>
        </>
      ) : null}
    </div>
  ) : null;

  const nbCount = model.ln.filter((x) => x.role === "nb").length;
  return (
    <div className="studio ex-studio ex-live">
      <div className="studio-canvas">
        <GraphCanvas ref={ref} nodes={nodes} edges={edges} selected={sel} highlight={highlight} labelDensity={2.4}
          edgeAlpha={0.5} fitPadding={narrow ? 0.2 : 0.1} minZoomFactor={0.6} maxZoomFactor={8}
          onSelect={setSel}
          ariaLabel={`Graph of ${ctx.label}: ${nbCount} linked figures and ideas. Click a dot to see its links.`} />

        <div className="hud ex-hud-groups" role="group" aria-label="Kinds of link">
          <div className="ex-hud-hd"><span className="eyebrow">Linked by</span>
            {pinned !== null ? <button className="ex-hud-link" onClick={() => setPinned(null)}>Clear</button> : null}</div>
          {model.groups.map((g, gi) => (
            <button key={g.key} className={`ex-gpill${group === gi ? " on" : ""}`} aria-pressed={pinned === gi}
              onMouseEnter={() => setLit(gi)} onMouseLeave={() => setLit(null)} onFocus={() => setLit(gi)} onBlur={() => setLit(null)}
              onClick={() => setPinned(pinned === gi ? null : gi)}>
              <svg width="18" height="6" aria-hidden><line x1="0" y1="3" x2="18" y2="3" style={{ stroke: g.layer === "bridge" ? "var(--bridge)" : layerVar(g.layer) }} /></svg>
              <span className="ex-gpill-t">{g.title}</span>
              <span className="ex-gpill-l">{plainLayer(g.layer, labels)}</span>
              <span className="ex-kpill-n">{g.members.length}</span>
            </button>
          ))}
          {!model.groups.length ? <p className="ex-hud-empty">Nothing to show with these choices.</p> : null}
        </div>

        <div className="hud ex-hud-zoom" role="group" aria-label="Zoom">
          <button className="btn icon" onClick={() => ref.current?.zoomBy(1.5)} aria-label="Zoom in">+</button>
          <button className="btn icon" onClick={() => ref.current?.zoomBy(1 / 1.5)} aria-label="Zoom out">−</button>
          <button className="btn icon" onClick={() => ref.current?.fit()} aria-label="Fit">
            <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden><path d="M2 6V2h4M10 2h4v4M14 10v4h-4M6 14H2v-4" /></svg>
          </button>
        </div>
        <div className="ex-hud-count">
          <span><b className="num">{fmt(nbCount)}</b> linked{hubs.length ? <> · <b className="num">{fmt(hubs.length)}</b> in other texts</> : null} · <b className="num">{fmt(ties)}</b> lines drawn</span>
        </div>
      </div>
      <StudyInspector state={state} onClose={() => setSel(null)} header={header} label={`${ctx.label} · graph`}
        empty={(
          <div className="ex-legend">
            <div className="stack" style={{ gap: 8 }}>
              <div className="eyebrow">Graph view</div>
              <p className="ex-legend-lede">
                {ctx.label} sits at the centre. Each kind of link has its own slice of the ring
                {model.groups.some((g) => g.layer === "structural") && model.groups.some((g) => g.layer !== "structural" && g.layer !== "bridge")
                  ? `; ${plainLayer("structural", labels).toLowerCase()} sit on the outer ring` : ""}. Faint lines join figures and ideas that are
                linked to each other.
              </p>
            </div>
            <ul className="ex-legend-how">
              <li><b>Click</b> a dot to open it here, with every link to {ctx.label} and its verse.</li>
              <li><b>Hover</b> a kind of link in the panel to light up its slice; click to pin it.</li>
              <li>The verses themselves are in the Cards view; they are never drawn as dots.</li>
            </ul>
            <button className="btn gilt" style={{ alignSelf: "flex-start" }} onClick={() => setSel(0)}>About {ctx.label}</button>
          </div>
        )} />
    </div>
  );
}
