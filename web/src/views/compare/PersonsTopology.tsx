// One epic's persons graph as a large zoomable Canvas plate (shared GraphCanvas renderer).
// Every person of the pack's fullgraph.json at its precomputed position, with the person–person edges among them.
// Colour = fullgraph community (ranked by how many persons it holds), size = fullgraph rank (log PageRank).
// The comparator's top brokers and hubs are always labelled (gold-ringed via `highlight`). Persons that the layout
// set on the outer orbit (outside the main component) are drawn just outside the persons' bounding box, on their
// own bearing, so the fit is not dominated by one satellite.
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { GraphCanvas, type GEdge, type GNode, type GraphCanvasHandle } from "../../components/GraphCanvas";
import { entityTable, loadFullGraph, type EntityTable } from "../../lib/data";
import { fmt, packColor } from "../../lib/format";
import { useUI } from "../../lib/store";
import type { FullGraph, Topology } from "../../lib/types";

export const COMM_PALETTE = [
  "var(--k-concept)", "var(--k-place)", "var(--k-group)", "var(--k-event)",
  "var(--k-lineage)", "var(--k-practice)", "var(--k-story)", "var(--k-emotion)",
];
const OTHER = "var(--text-4)";
const ORBIT = 850; // fullgraph: main component within ~±800, satellites/isolates orbit at ~915

interface Comm { c: number; color: string; size: number; lead: string[] }
interface Built {
  nodes: GNode[];
  edges: GEdge[];
  ent: number[]; // local index → entity index (entities.json row)
  local: Map<number, number>;
  deg: number[];
  comm: number[];
  comms: Comm[];
  satellites: number;
  causal: number;
  review: number;
}

function build(fg: FullGraph): Built {
  const pk = fg.kinds.indexOf("person");
  const ent: number[] = [];
  fg.nodes.forEach((n, i) => { if (n[3] === pk) ent.push(i); });
  const local = new Map(ent.map((e, i) => [e, i] as const));
  const comm = ent.map((e) => fg.nodes[e][2]);

  const size = new Map<number, number>();
  for (const c of comm) size.set(c, (size.get(c) ?? 0) + 1);
  const ranked = [...size.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0]);
  const colorOf = new Map(ranked.filter(([, s]) => s > 1).slice(0, COMM_PALETTE.length).map(([c], k) => [c, COMM_PALETTE[k]] as const));

  // the persons occupy only part of the pack layout: ring the satellites around the persons' own centre and extent
  const onOrbit = (e: number) => Math.hypot(fg.nodes[e][0], fg.nodes[e][1]) >= ORBIT;
  const main = ent.filter((e) => !onOrbit(e));
  const med = (a: number[]) => { const b = [...a].sort((x, y) => x - y); return b.length ? b[Math.floor(b.length / 2)] : 0; };
  const cx = med(main.map((e) => fg.nodes[e][0])), cy = med(main.map((e) => fg.nodes[e][1]));
  const xs = main.map((e) => fg.nodes[e][0]), ys = main.map((e) => fg.nodes[e][1]);
  const bx0 = Math.min(...xs), bx1 = Math.max(...xs), by0 = Math.min(...ys), by1 = Math.max(...ys);
  const pad = 0.035 * Math.hypot(bx1 - bx0, by1 - by0);
  let satellites = 0;
  const nodes: GNode[] = ent.map((e, i) => {
    const [x0, y0, , , rank] = fg.nodes[e];
    let x = x0, y = y0;
    if (onOrbit(e) && main.length) {
      // same bearing as on the pack's orbit, set just outside the persons' bounding box
      satellites++;
      const a = Math.atan2(y0, x0), dx = Math.cos(a), dy = Math.sin(a);
      const tx = dx > 1e-9 ? (bx1 - cx) / dx : dx < -1e-9 ? (bx0 - cx) / dx : Infinity;
      const ty = dy > 1e-9 ? (by1 - cy) / dy : dy < -1e-9 ? (by0 - cy) / dy : Infinity;
      const t = Math.min(tx, ty) + pad;
      x = cx + dx * t;
      y = cy + dy * t;
    }
    return { x, y, r: 1.7 + 6.6 * Math.pow(rank / 1000, 1.5), color: colorOf.get(comm[i]) ?? OTHER, label: fg.labels[e] ?? String(e), rank };
  });

  const deg = new Array<number>(ent.length).fill(0);
  const neutral: GEdge[] = [], inner: GEdge[] = [], causalE: GEdge[] = [];
  let review = 0;
  for (const [ea, eb, li, w, rv] of fg.edges) {
    const a = local.get(ea), b = local.get(eb);
    if (a === undefined || b === undefined || a === b) continue;
    deg[a]++;
    deg[b]++;
    if (rv) review++;
    const layer = fg.layers[li];
    if (layer === "causal") {
      causalE.push({ a, b, color: "var(--causal)", alpha: rv ? 0.42 : 0.55, dashed: !!rv });
      continue;
    }
    const band = w > 2.5 ? 2 : w > 1.25 ? 1 : 0;
    if (comm[a] === comm[b] && colorOf.has(comm[a])) {
      inner.push({ a, b, color: colorOf.get(comm[a]), alpha: [0.1, 0.17, 0.3][band], dashed: !!rv });
    } else {
      neutral.push({ a, b, color: "var(--text-3)", alpha: [0.06, 0.1, 0.18][band], dashed: !!rv });
    }
  }

  const comms: Comm[] = ranked.map(([c, s]) => ({
    c, size: s, color: colorOf.get(c) ?? OTHER,
    lead: ent.map((_, i) => i).filter((i) => comm[i] === c).sort((x, y) => (nodes[y].rank ?? 0) - (nodes[x].rank ?? 0)).slice(0, 2).map((i) => nodes[i].label),
  }));
  return { nodes, edges: [...neutral, ...inner, ...causalE], ent, local, deg, comm, comms, satellites, causal: causalE.length, review };
}

export function PersonsTopology({ slug, topo, name, gloss, scope, plate }: {
  slug: string;
  topo: Partial<Topology>;
  name: string;
  gloss?: string;
  scope?: string;
  plate: string; // "II", "III" – the plate number in the corner
}) {
  const { openDrawer, drawer } = useUI();
  const [src, setSrc] = useState<{ fg: FullGraph; tab: EntityTable } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [sel, setSel] = useState<number | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [only, setOnly] = useState<number | null>(null);
  const [armed, setArmed] = useState(false);
  const coarse = useMemo(() => typeof matchMedia !== "undefined" && matchMedia("(pointer: coarse)").matches, []);
  const canvas = useRef<GraphCanvasHandle>(null);

  useEffect(() => {
    let live = true;
    Promise.all([loadFullGraph(slug), entityTable(slug)])
      .then(([fg, tab]) => { if (live) setSrc({ fg, tab }); })
      .catch((e: unknown) => { if (live) setErr(String(e)); });
    return () => { live = false; };
  }, [slug]);

  const g = useMemo(() => (src ? build(src.fg) : null), [src]);
  const idOf = (i: number) => (src && g ? src.tab.rows[g.ent[i]]?.[0] ?? null : null);

  // brokers + hubs from comparator.json → always labelled, gold-ringed
  const keyIds = useMemo(() => {
    const m = new Map<string, string[]>();
    (topo.top_brokers ?? []).forEach((b, k) => m.set(b.id, [...(m.get(b.id) ?? []), `connector #${k + 1}`]));
    (topo.top_hubs ?? []).forEach((h, k) => m.set(h.id, [...(m.get(h.id) ?? []), `hub #${k + 1}`]));
    return m;
  }, [topo]);
  const highlight = useMemo(() => {
    if (!src || !g) return null;
    const s = new Set<number>();
    for (const id of keyIds.keys()) {
      const e = src.tab.byId.get(id);
      const i = e === undefined ? undefined : g.local.get(e);
      if (i !== undefined) s.add(i);
    }
    return s;
  }, [src, g, keyIds]);
  const hidden = useMemo(() => {
    if (only === null || !g) return null;
    const s = new Set<number>();
    g.comm.forEach((c, i) => { if (c !== only) s.add(i); });
    return s;
  }, [g, only]);

  // the selection follows the global drawer (closing it, or opening another node, clears our ring)
  useEffect(() => {
    if (sel === null) return;
    const id = idOf(sel);
    if (!drawer || drawer.type !== "node" || drawer.id !== id) setSel(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drawer]);

  const onSelect = (i: number | null) => {
    setSel(i);
    if (i === null) return;
    const id = idOf(i);
    if (id) openDrawer({ type: "node", slug, id });
  };

  const focus = hover ?? sel;
  const commOf = (c: number) => g?.comms.find((x) => x.c === c);
  const shown = g ? g.comms.filter((c) => c.size > 1).slice(0, 6) : [];
  const rest = g ? g.comms.length - shown.length : 0;
  const restSize = g ? g.comms.slice(shown.length).reduce((s, c) => s + c.size, 0) : 0;

  return (
    <article className="cp-tp" style={{ "--pk": packColor(slug) } as CSSProperties}>
      <header className="cp-tp-hd">
        <div className="stack" style={{ gap: 8, minWidth: 0 }}>
          <span className="cp-rule" />
          <div className="eyebrow" title={scope ? `What is counted: ${scope}` : undefined}>
            Map of people{g ? <> · {fmt(g.nodes.length)} people · {fmt(g.edges.length)} relationships drawn</> : null}
          </div>
          <h2 className="display-2">{name}</h2>
          {gloss ? <p className="cp-side-lab">{gloss}</p> : null}
        </div>
        <dl className="cp-tp-stats">
          <div><dt title="degree centralization">centred on one</dt><dd className="num">{fmt(topo.degree_centralization, 3)}</dd></div>
          <div><dt title="density">closely knit</dt><dd className="num">{fmt(topo.density, 3)}</dd></div>
          <div><dt title="average path length">avg steps</dt><dd className="num">{fmt(topo.avg_path_length, 2)}</dd></div>
        </dl>
      </header>

      <div className={`cp-stage${coarse && !armed ? " is-locked" : ""}`}>
        <span className="cp-plate-no" aria-hidden>Plate {plate}</span>
        <span className="cp-crop tl" aria-hidden /><span className="cp-crop tr" aria-hidden />
        <span className="cp-crop bl" aria-hidden /><span className="cp-crop br" aria-hidden />
        {err ? <div className="empty small cp-stage-msg">Graph unavailable: {err}</div> : null}
        {!g && !err ? <div className="skeleton cp-stage-skel" aria-busy="true" /> : null}
        {g ? (
          <GraphCanvas
            ref={canvas}
            nodes={g.nodes}
            edges={g.edges}
            selected={sel}
            highlight={highlight}
            hidden={hidden}
            onSelect={onSelect}
            onHover={setHover}
            labelDensity={1.15}
            fitPadding={0.07}
            ariaLabel={`${name} map of people: ${g.nodes.length} people, ${g.edges.length} relationships. Drag to move, scroll or +/- to zoom, 0 to reset, click a person to learn more.`}
          />
        ) : null}

        <div className="cp-hud" role="toolbar" aria-label={`${name} graph controls`}>
          <button className="btn" onClick={() => canvas.current?.fit()} title="Reset the view (0)">Reset</button>
          <button className="btn icon" onClick={() => canvas.current?.zoomBy(1.45)} aria-label="Zoom in" title="Zoom in (+)">+</button>
          <button className="btn icon" onClick={() => canvas.current?.zoomBy(1 / 1.45)} aria-label="Zoom out" title="Zoom out (−)">−</button>
          {only !== null ? <button className="btn gilt" onClick={() => setOnly(null)}>Show all</button> : null}
          {coarse && armed ? <button className="btn" onClick={() => setArmed(false)}>Done</button> : null}
        </div>

        {g && focus !== null && g.nodes[focus] ? (
          <div className="cp-readout" aria-live="polite">
            <span className="dot" style={{ background: g.nodes[focus].color }} />
            <b>{g.nodes[focus].label}</b>
            <span className="muted">· {fmt(g.deg[focus])} ties</span>
            {keyIds.get(idOf(focus) ?? "") ? <span className="cp-readout-key">{keyIds.get(idOf(focus) ?? "")!.join(" · ")}</span> : null}
            {commOf(g.comm[focus])?.lead[0] && commOf(g.comm[focus])!.lead[0] !== g.nodes[focus].label
              ? <span className="muted">· with {commOf(g.comm[focus])!.lead[0]}</span> : null}
          </div>
        ) : null}

        {coarse && !armed && g ? (
          <button className="cp-arm" onClick={() => setArmed(true)}>
            <span>Tap to explore</span><span className="muted">drag to pan · pinch to zoom</span>
          </button>
        ) : null}
      </div>

      <footer className="cp-tp-legend">
        <div className="cp-comm-keys" role="group" aria-label="Groups – click one to show only it">
          {shown.map((c) => (
            <button key={c.c} className={`cp-ckey${only === c.c ? " on" : ""}${only !== null && only !== c.c ? " off" : ""}`}
              aria-pressed={only === c.c} onClick={() => setOnly(only === c.c ? null : c.c)}
              title={only === c.c ? "Show every group" : `Show only this group (${c.size} people)`}>
              <span className="dot" style={{ background: c.color }} />
              <span className="cp-ckey-lead">{c.lead.join(" · ")}</span>
              <span className="num cp-ckey-n">{c.size}</span>
            </button>
          ))}
          {rest > 0 ? <span className="cp-ckey static muted"><span className="dot" style={{ background: OTHER }} />{rest} smaller · {restSize}</span> : null}
        </div>
        <div className="cp-marks small muted">
          <span><i className="cp-m-ring" />key connectors (always named)</span>
          {g?.causal ? <span><i className="cp-m-causal" />cause &amp; effect · {fmt(g.causal)}</span> : null}
          {g?.review ? <span><i className="cp-m-review" />under review · {fmt(g.review)}</span> : null}
          <span>bigger dot = more connected</span>
          {g?.satellites ? <span>{g.satellites} {g.satellites === 1 ? "person" : "people"} with no link to the rest, set at the edge</span> : null}
        </div>
      </footer>
    </article>
  );
}
