// High-performance Canvas 2D graph for whole packs (tested to ~2,000 nodes / 6,000 edges).
// Positions are precomputed at compile time (fullgraph.json) – the browser never runs a force simulation.
// Draws only when something changes (no idle render loop). Retina-aware, wheel/pinch zoom, drag-pan, fit,
// hover-neighbourhood glow, click-select, zoom-adaptive labels with collision avoidance (no text soup).
//
//   const ref = useRef<GraphCanvasHandle>(null);
//   <GraphCanvas ref={ref} nodes={…} edges={…} selected={sel} onSelect={setSel} />   ref.current.fit()
import {
  forwardRef, useEffect, useImperativeHandle, useMemo, useRef, type CSSProperties, type KeyboardEvent,
} from "react";

export interface GNode {
  x: number; // world units (fullgraph: ±1000)
  y: number;
  r?: number; // base radius in px at zoom 1 (default 3)
  color: string; // any CSS colour (resolved once; var(--x) allowed)
  label: string;
  rank?: number; // 0..1000 – label priority
}
export interface GEdge {
  a: number;
  b: number;
  color?: string; // default var(--line-3)
  alpha?: number; // default props.edgeAlpha
  dashed?: boolean; // review edges
}
export interface GraphCanvasHandle {
  fit(animate?: boolean): void;
  zoomBy(f: number): void;
  /** fly to node i; offset (px) shifts where it lands, e.g. {y: -120} above a bottom sheet */
  focus(i: number, zoom?: number, offset?: { x?: number; y?: number }): void;
  /** world → client px (for overlays) */
  project(i: number): { x: number; y: number } | null;
}
export interface GraphCanvasProps {
  nodes: GNode[];
  edges: GEdge[];
  selected?: number | null;
  highlight?: ReadonlySet<number> | null; // gold-ringed (search hits, hub members, chain casts…)
  hidden?: ReadonlySet<number> | null; // filtered out: not drawn, not hittable
  onSelect?: (i: number | null) => void;
  onHover?: (i: number | null) => void;
  labelDensity?: number; // 1 = default
  edgeAlpha?: number; // default 0.22
  fitPadding?: number; // fraction, default 0.06
  minZoomFactor?: number; // of fit zoom (default 0.5)
  maxZoomFactor?: number; // of fit zoom (default 40)
  className?: string;
  style?: CSSProperties;
  ariaLabel?: string;
}

type View = { k: number; tx: number; ty: number };
const CELL = 60; // world units per hit-test grid cell
const FONT = "500 11.5px Inter, ui-sans-serif, system-ui, sans-serif";
const FONT_STRONG = "600 12.5px Inter, ui-sans-serif, system-ui, sans-serif";
const COMPACT_W = 768; // canvas px below which labels, nodes and edges thin out
const TOUCH_R = 24; // finger hit radius (px)
/** device pixel ratio cap: phones and tablets stay cool at 1.75, desktops render at up to 2 */
export const dprCap = () =>
  Math.min(window.devicePixelRatio || 1, matchMedia("(pointer: coarse)").matches || innerWidth < 1024 ? 1.75 : 2);

function resolveColor(c: string, el: Element): string {
  const m = /^var\((--[\w-]+)\)$/.exec(c.trim());
  if (!m) return c;
  return getComputedStyle(el).getPropertyValue(m[1]).trim() || "#888";
}

export const GraphCanvas = forwardRef<GraphCanvasHandle, GraphCanvasProps>(function GraphCanvas(props, ref) {
  const {
    nodes, edges, selected = null, highlight = null, hidden = null, labelDensity = 1, // callbacks read via `latest`
    edgeAlpha = 0.22, fitPadding = 0.06, minZoomFactor = 0.5, maxZoomFactor = 40, className, style, ariaLabel,
  } = props;
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const view = useRef<View>({ k: 1, tx: 0, ty: 0 });
  const fitK = useRef(1);
  const size = useRef({ w: 0, h: 0, dpr: 1 });
  const hover = useRef<number | null>(null);
  const userMoved = useRef(false);
  const raf = useRef(0);
  const anim = useRef(0);
  const theme = useRef({ text: "#ddd", text2: "#bbb", halo: "#000", gilt: "#c9a45c", line: "#555", review: "#d9a24a" });
  const colorCache = useRef(new Map<string, string>());
  const widthCache = useRef(new Map<string, number>());
  const latest = useRef(props);
  latest.current = props;

  // ---- derived structures -------------------------------------------------------------------------------
  const adj = useMemo(() => {
    const a: number[][] = nodes.map(() => []);
    edges.forEach((e, i) => {
      if (a[e.a] && a[e.b]) {
        a[e.a].push(i);
        a[e.b].push(i);
      }
    });
    return a;
  }, [nodes, edges]);

  const grid = useMemo(() => {
    const g = new Map<string, number[]>();
    nodes.forEach((n, i) => {
      const key = `${Math.floor(n.x / CELL)},${Math.floor(n.y / CELL)}`;
      const c = g.get(key);
      if (c) c.push(i);
      else g.set(key, [i]);
    });
    return g;
  }, [nodes]);

  const byRank = useMemo(
    () => nodes.map((_, i) => i).sort((a, b) => (nodes[b].rank ?? 0) - (nodes[a].rank ?? 0)),
    [nodes],
  );

  // ---- colours (CSS vars resolved once per theme) -------------------------------------------------------
  const col = (c: string) => {
    let v = colorCache.current.get(c);
    if (!v) {
      v = resolveColor(c, wrapRef.current ?? document.documentElement);
      colorCache.current.set(c, v);
    }
    return v;
  };
  const readTheme = () => {
    colorCache.current.clear();
    const el = wrapRef.current ?? document.documentElement; // inherits the stage tokens (.obsidian / .studio-canvas)
    theme.current = {
      text: resolveColor("var(--text)", el), text2: resolveColor("var(--text-2)", el),
      halo: resolveColor("var(--bg)", el), gilt: resolveColor("var(--gilt)", el),
      line: resolveColor("var(--line-3)", el), review: resolveColor("var(--review)", el),
    };
  };

  // ---- geometry -----------------------------------------------------------------------------------------
  const visible = (i: number) => !hidden || !hidden.has(i);
  const bbox = () => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    nodes.forEach((n, i) => {
      if (!visible(i)) return;
      if (n.x < x0) x0 = n.x;
      if (n.x > x1) x1 = n.x;
      if (n.y < y0) y0 = n.y;
      if (n.y > y1) y1 = n.y;
    });
    if (!isFinite(x0)) return { x0: -1000, y0: -1000, x1: 1000, y1: 1000 };
    return { x0, y0, x1, y1 };
  };
  const fitView = (): View => {
    const { w, h } = size.current;
    const b = bbox();
    const bw = Math.max(b.x1 - b.x0, 1), bh = Math.max(b.y1 - b.y0, 1);
    const k = Math.min((w * (1 - 2 * fitPadding)) / bw, (h * (1 - 2 * fitPadding)) / bh);
    fitK.current = k;
    return { k, tx: w / 2 - ((b.x0 + b.x1) / 2) * k, ty: h / 2 - ((b.y0 + b.y1) / 2) * k };
  };
  const clampK = (k: number) => Math.min(fitK.current * maxZoomFactor, Math.max(fitK.current * minZoomFactor, k));

  const animateTo = (to: View, ms = 420) => {
    cancelAnimationFrame(anim.current);
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
      view.current = to;
      return invalidate();
    }
    const from = { ...view.current };
    const t0 = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - t0) / ms);
      const e = 1 - Math.pow(1 - t, 3);
      view.current = { k: from.k + (to.k - from.k) * e, tx: from.tx + (to.tx - from.tx) * e, ty: from.ty + (to.ty - from.ty) * e };
      draw();
      if (t < 1) anim.current = requestAnimationFrame(step);
    };
    anim.current = requestAnimationFrame(step);
  };

  /** a finger gets a 24 px reach (48 px target) and, among the nodes under it, the nearest high-rank one wins;
   *  a mouse keeps the tight nearest-node test */
  const hit = (cx: number, cy: number, touch = false): number | null => {
    const { k, tx, ty } = view.current;
    const wx = (cx - tx) / k, wy = (cy - ty) / k;
    const gx = Math.floor(wx / CELL), gy = Math.floor(wy / CELL);
    let best: number | null = null, bd = Infinity;
    const reachPx = touch ? TOUCH_R + 6 : 10;
    const reach = 1 + Math.ceil(reachPx / (k * CELL));
    for (let dx = -reach; dx <= reach; dx++) {
      for (let dy = -reach; dy <= reach; dy++) {
        for (const i of grid.get(`${gx + dx},${gy + dy}`) ?? []) {
          if (!visible(i)) continue;
          const n = nodes[i];
          const d = Math.hypot((n.x - wx) * k, (n.y - wy) * k);
          const rr = touch ? Math.max(TOUCH_R, radius(n) + 8) : Math.max(7, radius(n) + 4);
          if (d >= rr) continue;
          const score = touch ? d * (1 - 0.45 * Math.min(1, (n.rank ?? 0) / 1000)) : d;
          if (score < bd) {
            bd = score;
            best = i;
          }
        }
      }
    }
    return best;
  };
  /** a phone-width canvas (< 768 px) reads as a star map: smaller dots, softer ties, a handful of landmark labels */
  const compact = () => size.current.w > 0 && size.current.w < COMPACT_W;
  const radius = (n: GNode) =>
    (n.r ?? 3) * (compact() ? 0.75 : 1) * Math.min(3, Math.max(0.75, Math.sqrt(view.current.k / fitK.current)));

  // ---- drawing (on demand) --------------------------------------------------------------------------------
  const invalidate = () => {
    if (!raf.current) raf.current = requestAnimationFrame(() => {
      raf.current = 0;
      draw();
    });
  };

  function draw() {
    const cv = canvasRef.current;
    if (!cv) return;
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    const { w, h, dpr } = size.current;
    const { k, tx, ty } = view.current;
    const th = theme.current;
    const p = latest.current;
    const sel = p.selected ?? null;
    const focus = hover.current ?? sel;
    const lit = new Set<number>();
    const litEdges = new Set<number>();
    if (focus !== null && adj[focus]) {
      lit.add(focus);
      for (const ei of adj[focus]) {
        const e = edges[ei];
        if (!visible(e.a) || !visible(e.b)) continue;
        litEdges.add(ei);
        lit.add(e.a);
        lit.add(e.b);
      }
    }
    if (sel !== null) lit.add(sel);
    const dim = focus !== null;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const sx = (x: number) => x * k + tx, sy = (y: number) => y * k + ty;
    const off = (x: number, y: number) => x < -40 || x > w + 40 || y < -40 || y > h + 40;

    // edges: batched per (colour, dashed) into one path each; a compact canvas eases every resting tie into a
    // 0.10–0.18 band so the clusters read as constellations rather than a tangle
    const base = p.edgeAlpha ?? edgeAlpha;
    const cmp = compact();
    const soft = (a: number) => (cmp ? Math.min(0.18, 0.08 + a * 0.25) : a);
    const groups = new Map<string, { path: Path2D; alpha: number; dashed: boolean; color: string }>();
    edges.forEach((e, i) => {
      if (litEdges.has(i) || !visible(e.a) || !visible(e.b)) return;
      const a = nodes[e.a], b = nodes[e.b];
      if (!a || !b) return;
      const x1 = sx(a.x), y1 = sy(a.y), x2 = sx(b.x), y2 = sy(b.y);
      if (off(x1, y1) && off(x2, y2)) return;
      const key = `${e.color ?? ""}|${e.dashed ? 1 : 0}|${e.alpha ?? ""}`;
      let g = groups.get(key);
      if (!g) {
        g = { path: new Path2D(), alpha: soft(e.alpha ?? base) * (dim ? 0.3 : 1), dashed: !!e.dashed, color: e.color ? col(e.color) : th.line };
        groups.set(key, g);
      }
      g.path.moveTo(x1, y1);
      g.path.lineTo(x2, y2);
    });
    ctx.lineWidth = 0.8;
    for (const g of groups.values()) {
      ctx.globalAlpha = g.alpha;
      ctx.strokeStyle = g.color;
      ctx.setLineDash(g.dashed ? [3, 3] : []);
      ctx.stroke(g.path);
    }
    if (litEdges.size) {
      const gp = new Path2D(), rp = new Path2D();
      for (const i of litEdges) {
        const e = edges[i], a = nodes[e.a], b = nodes[e.b];
        const pth = e.dashed ? rp : gp;
        pth.moveTo(sx(a.x), sy(a.y));
        pth.lineTo(sx(b.x), sy(b.y));
      }
      ctx.globalAlpha = 0.9;
      ctx.lineWidth = 1.3;
      ctx.strokeStyle = th.gilt;
      ctx.setLineDash([]);
      ctx.stroke(gp);
      ctx.setLineDash([4, 3]);
      ctx.strokeStyle = th.review;
      ctx.stroke(rp);
      ctx.setLineDash([]);
    }

    // nodes
    const hl = p.highlight;
    nodes.forEach((n, i) => {
      if (!visible(i)) return;
      const x = sx(n.x), y = sy(n.y);
      if (off(x, y)) return;
      const r = radius(n);
      ctx.globalAlpha = dim && !lit.has(i) ? 0.22 : 1;
      ctx.fillStyle = col(n.color);
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
      if ((hl && hl.has(i)) || i === sel) {
        ctx.globalAlpha = 1;
        ctx.strokeStyle = th.gilt;
        ctx.lineWidth = i === sel ? 2 : 1.25;
        ctx.beginPath();
        ctx.arc(x, y, r + (i === sel ? 4 : 2.5), 0, Math.PI * 2);
        ctx.stroke();
      }
    });

    // labels: focus neighbourhood first, then by rank; greedy collision avoidance; zoom-adaptive budget
    ctx.globalAlpha = 1;
    const zoomRel = k / fitK.current;
    const density = p.labelDensity ?? labelDensity;
    // compact: ~9 landmark labels at the fitted view, more as a pinch closes in (≈27 at 2×, ≈83 at 4×)
    const budget = cmp
      ? Math.round(density * Math.min(420, 9 * Math.pow(Math.max(1, zoomRel), 1.6)))
      : Math.round(density * Math.min(420, 14 + 22 * Math.pow(zoomRel, 1.35) * Math.sqrt((w * h) / 9e5)));
    const padX = cmp ? 6 : 0, padY = cmp ? 3 : 0; // air between labels on a phone
    const strongCap = cmp ? Math.max(14, budget) : Infinity; // a hub's whole neighbourhood never floods a phone
    const placed: { x0: number; y0: number; x1: number; y1: number }[] = [];
    const occ = new Map<string, number[]>(); // 64-px buckets of placed boxes
    const collides = (b: { x0: number; y0: number; x1: number; y1: number }) => {
      for (let gx = Math.floor(b.x0 / 64); gx <= Math.floor(b.x1 / 64); gx++)
        for (let gy = Math.floor(b.y0 / 64); gy <= Math.floor(b.y1 / 64); gy++)
          for (const pi of occ.get(`${gx},${gy}`) ?? []) {
            const q = placed[pi];
            if (b.x0 < q.x1 && b.x1 > q.x0 && b.y0 < q.y1 && b.y1 > q.y0) return true;
          }
      return false;
    };
    const order: number[] = [];
    if (sel !== null) order.push(sel);
    if (focus !== null && focus !== sel) order.push(focus);
    for (const i of lit) if (i !== sel && i !== focus) order.push(i);
    if (hl) for (const i of hl) if (!lit.has(i)) order.push(i);
    let n = 0;
    const seen = new Set<number>();
    const tryLabel = (i: number, strong: boolean) => {
      if (seen.has(i) || !visible(i)) return false;
      seen.add(i);
      const nd = nodes[i];
      const x = sx(nd.x), y = sy(nd.y);
      if (x < 0 || x > w || y < 0 || y > h) return false;
      const key = (strong ? "S" : "") + nd.label;
      let tw = widthCache.current.get(key);
      if (tw === undefined) {
        ctx.font = strong ? FONT_STRONG : FONT;
        tw = ctx.measureText(nd.label).width;
        widthCache.current.set(key, tw);
      }
      const r = radius(nd);
      const b = { x0: x + r + 3, y0: y - 8, x1: x + r + 5 + tw, y1: y + 8 };
      if (b.x1 > w) return false; // never clipped at the right edge
      const pb = { x0: b.x0 - padX, y0: b.y0 - padY, x1: b.x1 + padX, y1: b.y1 + padY };
      if (collides(pb)) return false;
      placed.push(pb);
      for (let gx = Math.floor(pb.x0 / 64); gx <= Math.floor(pb.x1 / 64); gx++)
        for (let gy = Math.floor(pb.y0 / 64); gy <= Math.floor(pb.y1 / 64); gy++) {
          const kk = `${gx},${gy}`;
          const c = occ.get(kk);
          if (c) c.push(placed.length - 1);
          else occ.set(kk, [placed.length - 1]);
        }
      ctx.font = strong ? FONT_STRONG : FONT;
      ctx.globalAlpha = dim && !lit.has(i) ? 0.35 : 1;
      ctx.lineWidth = 3;
      ctx.strokeStyle = th.halo;
      ctx.lineJoin = "round";
      ctx.strokeText(nd.label, b.x0, y + 4);
      ctx.fillStyle = strong ? th.text : th.text2;
      ctx.fillText(nd.label, b.x0, y + 4);
      return true;
    };
    for (const i of order) {
      if (n >= strongCap && i !== sel && i !== focus) break;
      if (tryLabel(i, true)) n++;
    }
    for (const i of byRank) {
      if (n >= budget) break;
      if (tryLabel(i, false)) n++;
    }
    ctx.globalAlpha = 1;
  }

  // ---- lifecycle ------------------------------------------------------------------------------------------
  useEffect(() => {
    readTheme();
    const mo = new MutationObserver(() => {
      readTheme();
      widthCache.current.clear();
      invalidate();
    });
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => mo.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const wrap = wrapRef.current, cv = canvasRef.current;
    if (!wrap || !cv) return;
    const ro = new ResizeObserver(() => {
      const r = wrap.getBoundingClientRect();
      const dpr = dprCap();
      size.current = { w: r.width, h: r.height, dpr };
      cv.width = Math.max(1, Math.round(r.width * dpr));
      cv.height = Math.max(1, Math.round(r.height * dpr));
      cv.style.width = `${r.width}px`;
      cv.style.height = `${r.height}px`;
      if (!userMoved.current) view.current = fitView();
      else fitView(); // keep user view, refresh fit scale
      draw();
    });
    ro.observe(wrap);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // new data / filters → refit (unless the user is exploring), redraw on any prop change
  useEffect(() => {
    userMoved.current = false;
    if (size.current.w) view.current = fitView();
    invalidate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nodes, hidden]);
  useEffect(() => {
    invalidate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [edges, selected, highlight, labelDensity, edgeAlpha]);

  // pointer interaction
  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const pts = new Map<number, { x: number; y: number }>();
    let down: { x: number; y: number; moved: boolean } | null = null;
    let pinch0 = 0;
    const local = (e: { clientX: number; clientY: number }) => {
      const r = cv.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    const zoomAt = (x: number, y: number, f: number) => {
      const v = view.current;
      const k = clampK(v.k * f);
      const ff = k / v.k;
      view.current = { k, tx: x - (x - v.tx) * ff, ty: y - (y - v.ty) * ff };
      userMoved.current = true;
      invalidate();
    };
    const onDown = (e: PointerEvent) => {
      cv.setPointerCapture(e.pointerId);
      const p = local(e);
      pts.set(e.pointerId, p);
      if (pts.size === 2) {
        const [a, b] = [...pts.values()];
        pinch0 = Math.hypot(a.x - b.x, a.y - b.y);
      }
      down = { ...p, moved: false };
      cancelAnimationFrame(anim.current);
    };
    const onMove = (e: PointerEvent) => {
      const p = local(e);
      if (pts.has(e.pointerId)) {
        const prev = pts.get(e.pointerId)!;
        pts.set(e.pointerId, p);
        if (pts.size === 2) {
          const [a, b] = [...pts.values()];
          const d = Math.hypot(a.x - b.x, a.y - b.y);
          if (pinch0) zoomAt((a.x + b.x) / 2, (a.y + b.y) / 2, d / pinch0);
          pinch0 = d;
          if (down) down.moved = true;
          return;
        }
        if (down && (down.moved || Math.hypot(p.x - down.x, p.y - down.y) > 4)) {
          down.moved = true;
          view.current = { ...view.current, tx: view.current.tx + p.x - prev.x, ty: view.current.ty + p.y - prev.y };
          userMoved.current = true;
          cv.style.cursor = "grabbing";
          invalidate();
        }
        return;
      }
      if (e.pointerType !== "mouse") return;
      const hIdx = hit(p.x, p.y);
      if (hIdx !== hover.current) {
        hover.current = hIdx;
        cv.style.cursor = hIdx !== null ? "pointer" : "grab";
        latest.current.onHover?.(hIdx);
        invalidate();
      }
    };
    const onUp = (e: PointerEvent) => {
      const p = local(e);
      pts.delete(e.pointerId);
      if (pts.size < 2) pinch0 = 0;
      if (down && !down.moved && pts.size === 0) latest.current.onSelect?.(hit(p.x, p.y, e.pointerType !== "mouse"));
      if (pts.size === 0) down = null;
      cv.style.cursor = hover.current !== null ? "pointer" : "grab";
    };
    const onLeave = () => {
      if (hover.current !== null) {
        hover.current = null;
        latest.current.onHover?.(null);
        invalidate();
      }
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const p = local(e);
      zoomAt(p.x, p.y, Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0016)));
    };
    const onDbl = (e: MouseEvent) => {
      const p = local(e);
      zoomAt(p.x, p.y, 2);
    };
    cv.addEventListener("pointerdown", onDown);
    cv.addEventListener("pointermove", onMove);
    cv.addEventListener("pointerup", onUp);
    cv.addEventListener("pointercancel", onUp);
    cv.addEventListener("pointerleave", onLeave);
    cv.addEventListener("wheel", onWheel, { passive: false });
    cv.addEventListener("dblclick", onDbl);
    return () => {
      cv.removeEventListener("pointerdown", onDown);
      cv.removeEventListener("pointermove", onMove);
      cv.removeEventListener("pointerup", onUp);
      cv.removeEventListener("pointercancel", onUp);
      cv.removeEventListener("pointerleave", onLeave);
      cv.removeEventListener("wheel", onWheel);
      cv.removeEventListener("dblclick", onDbl);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [grid, nodes, hidden]);

  useImperativeHandle(ref, () => ({
    fit(animated = true) {
      userMoved.current = false;
      const v = fitView();
      if (animated) animateTo(v);
      else {
        view.current = v;
        invalidate();
      }
    },
    zoomBy(f: number) {
      const { w, h } = size.current;
      const v = view.current;
      const k = clampK(v.k * f);
      userMoved.current = true;
      animateTo({ k, tx: w / 2 - (w / 2 - v.tx) * (k / v.k), ty: h / 2 - (h / 2 - v.ty) * (k / v.k) }, 240);
    },
    focus(i: number, zoom = 4, offset?: { x?: number; y?: number }) {
      const n = nodes[i];
      if (!n) return;
      const { w, h } = size.current;
      const k = clampK(Math.max(view.current.k, fitK.current * zoom));
      userMoved.current = true;
      animateTo({ k, tx: w / 2 + (offset?.x ?? 0) - n.x * k, ty: h / 2 + (offset?.y ?? 0) - n.y * k }, 520);
    },
    project(i: number) {
      const n = nodes[i];
      const cv = canvasRef.current;
      if (!n || !cv) return null;
      const r = cv.getBoundingClientRect();
      return { x: r.left + n.x * view.current.k + view.current.tx, y: r.top + n.y * view.current.k + view.current.ty };
    },
  }));

  const onKey = (e: KeyboardEvent) => {
    const v = view.current;
    const { w, h } = size.current;
    if (e.key === "+" || e.key === "=") {
      const k = clampK(v.k * 1.4);
      view.current = { k, tx: w / 2 - (w / 2 - v.tx) * (k / v.k), ty: h / 2 - (h / 2 - v.ty) * (k / v.k) };
    } else if (e.key === "-") {
      const k = clampK(v.k / 1.4);
      view.current = { k, tx: w / 2 - (w / 2 - v.tx) * (k / v.k), ty: h / 2 - (h / 2 - v.ty) * (k / v.k) };
    } else if (e.key === "0") view.current = fitView();
    else if (e.key.startsWith("Arrow")) {
      const d = 60;
      view.current = {
        ...v, tx: v.tx + (e.key === "ArrowLeft" ? d : e.key === "ArrowRight" ? -d : 0),
        ty: v.ty + (e.key === "ArrowUp" ? d : e.key === "ArrowDown" ? -d : 0),
      };
    } else return;
    e.preventDefault();
    userMoved.current = true;
    invalidate();
  };

  return (
    <div
      ref={wrapRef}
      className={`gcanvas${className ? ` ${className}` : ""}`}
      style={style}
      tabIndex={0}
      onKeyDown={onKey}
      role="application"
      aria-label={ariaLabel ?? "Interactive map. Drag to move, scroll or +/- to zoom, 0 to see everything, click a dot to learn more."}
    >
      <canvas ref={canvasRef} style={{ display: "block", cursor: "grab", touchAction: "none" }} />
    </div>
  );
});
