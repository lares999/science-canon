// The 3D Cosmos shell: data, galaxy camera bar, HUD, title, docked inspector, WebGL fallback. Three-free by
// design: the scene (and with it three + OrbitControls) arrives only through `await import("./scene")` inside an
// effect, so neither the Cosmos route chunk nor the pack page's lazy Embed chunk ever contains three.
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Icon } from "../../components/Asset";
import { StudyInspector } from "../../components/StudyInspector";
import type { Canon, PathResult } from "../../lib/canon";
import { entityTable, loadUniverse, packs as loadPacks, readRoute } from "../../lib/data";
import { Drone } from "../../lib/drone";
import { appPath, BRIDGE_TEXT, cap } from "../paths/bridge";
import { fmt, orderPacks } from "../../lib/format";
import { spell, spellCap } from "../home/words";
import { href } from "../../lib/router";
import type { DrawerState } from "../../lib/store";
import type { PackIndexEntry } from "../../lib/types";
import { buildModel, hasWebGL, packIndexOfId, resolvePalette, type Model, type Palette } from "./model";
import type { ColorBy, Pick, SceneApi, ViewState } from "./types";
import "./observatory.css";

export interface StageProps {
  /** fly into one Sacred Text (pack slug); undefined = all of them */
  slug?: string;
  /** entity id (or shared-hub id) to fly to and select */
  focus?: string;
  /** user selected an entity (id, slug) or cleared the selection (null, null) */
  onSelect?: (id: string | null, slug: string | null) => void;
  /** "page" = the full-bleed #/cosmos route; "embed" = inside another view */
  variant: "page" | "embed";
  height?: string;
  /** page only: mirror the chosen galaxy + selection into the URL */
  onRoute?: (slug: string | undefined, focus: string | undefined) => void;
  /** a Sūtra Path to fly ("<from>|<to>": entity / hub ids or names) */
  path?: string;
  /** the user left the path (clicked a star, or "Clear path") */
  onPathClear?: () => void;
}

type Info =
  | { type: "node"; key: string; slug: string; id: string; first: string | null }
  | { type: "hub"; key: string; id: string };
type Status = "loading" | "ready" | "nogl";

const keyOf = (p: Pick | null) => (p ? `${p.type}:${p.index}` : "");
const reducedMotion = () => typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;

async function resolveFocus(m: Model, id: string): Promise<Pick | null> {
  const h = m.u.hub_ids.indexOf(id);
  if (h >= 0) return { type: "hub", index: h };
  const pi = packIndexOfId(m.u, id);
  if (pi < 0) return null;
  const t = await entityTable(m.u.packs[pi].slug);
  const e = t.byId.get(id);
  if (e === undefined) return null;
  const g = m.nodeOf[pi][e];
  return g >= 0 ? { type: "node", index: g } : null;
}

/** a traced path → the stars / hubs it lights in the universe (verse nodes have no star: their neighbours join) */
function pathPicks(m: Model, r: PathResult, canon: Canon): Pick[] {
  const out: Pick[] = [];
  for (const nd of r.nodes) {
    let q: Pick | null = null;
    if (nd.type === "hub") {
      const h = m.u.hub_ids.indexOf(nd.id);
      if (h >= 0) q = { type: "hub", index: h };
    } else if (nd.type === "entity") {
      const g = canon.entIx.get(nd.id);
      if (g !== undefined) {
        const pk = canon.packs[canon.entPack[g]];
        const pi = m.u.packs.findIndex((x) => x.slug === pk.slug);
        const ui = pi >= 0 ? m.nodeOf[pi][g - pk.offset] : -1;
        if (ui !== undefined && ui >= 0) q = { type: "node", index: ui };
      }
    }
    const last = out[out.length - 1];
    if (q && !(last && last.type === q.type && last.index === q.index)) out.push(q);
  }
  return out;
}

export default function Stage({ slug, focus, onSelect, variant, height, onRoute, path, onPathClear }: StageProps) {
  const studioRef = useRef<HTMLDivElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const glRef = useRef<HTMLDivElement>(null);
  const labelsRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const apiRef = useRef<SceneApi | null>(null);
  const latest = useRef({ slug, focus, onSelect, onRoute, onPathClear, path });
  latest.current = { slug, focus, onSelect, onRoute, onPathClear, path };
  const userAct = useRef(false);
  const galaxyRef = useRef<(i: number | null) => void>(() => {});

  const [status, setStatus] = useState<Status>("loading");
  const [model, setModel] = useState<Model | null>(null);
  const [pal, setPal] = useState<Palette | null>(null);
  const [iso, setIso] = useState<number | null>(null);
  const [colorBy, setColorBy] = useState<ColorBy>("tradition");
  const [hiddenGroups, setHiddenGroups] = useState<ReadonlySet<number>>(() => new Set());
  const [showEdges, setShowEdges] = useState(true);
  const [showBridges, setShowBridges] = useState(true);
  const [showHubArcs, setShowHubArcs] = useState(true);
  const [auto, setAuto] = useState(false);
  const [sel, setSel] = useState<Pick | null>(null);
  const [info, setInfo] = useState<Info | null>(null);
  const [size, setSize] = useState<"wide" | "mid" | "compact">("wide");
  const [hudOpen, setHudOpen] = useState(false);
  const [noInspector, setNoInspector] = useState(false);
  const [fallbackPacks, setFallbackPacks] = useState<PackIndexEntry[]>([]);
  const [pathRes, setPathRes] = useState<PathResult | null>(null);
  const [pathErr, setPathErr] = useState<string | null>(null);
  const [pathOpen, setPathOpen] = useState(true);
  const [drone, setDrone] = useState(false);
  const droneRef = useRef<Drone | null>(null);
  const compact = size === "compact";
  // a first-visit gesture hint over the sky, gone at the first drag, scroll or tap (or on its own after a few
  // seconds, so the labels it keeps clear of come back even for a visitor who only looks)
  const [touched, setTouched] = useState(false);
  useEffect(() => {
    const el = glRef.current;
    if (!el || touched || status !== "ready") return;
    const on = () => setTouched(true);
    const t = window.setTimeout(on, 7000);
    el.addEventListener("pointerdown", on, { capture: true, once: true });
    el.addEventListener("wheel", on, { capture: true, once: true, passive: true });
    return () => {
      clearTimeout(t);
      el.removeEventListener("pointerdown", on, { capture: true });
      el.removeEventListener("wheel", on, { capture: true });
    };
  }, [touched, status]);

  // ── boot: universe + scene module in parallel; three is fetched here and only here ───────────────
  useEffect(() => {
    let dead = false;
    let api: SceneApi | null = null;
    (async () => {
      if (!hasWebGL()) throw new Error("no webgl");
      const [u, mod] = await Promise.all([loadUniverse(), import("./scene")]);
      if (dead || !hostRef.current || !glRef.current || !labelsRef.current) return;
      const mdl = buildModel(u);
      const palette = resolvePalette(hostRef.current, u);
      const s0 = latest.current.slug;
      const i0 = s0 ? u.packs.findIndex((p) => p.slug === s0) : -1;
      const iso0 = i0 >= 0 ? i0 : null;
      // a stale / missing entity shard must never cost the whole sky: start unselected instead
      const sel0 = latest.current.focus ? await resolveFocus(mdl, latest.current.focus).catch(() => null) : null;
      if (dead) return;
      const host = hostRef.current;
      api = mod.createScene({
        host: glRef.current,
        labels: labelsRef.current,
        obstacles: () => {
          const out = [...host.querySelectorAll<HTMLElement>("[data-obs-avoid]")].map((el) => ({ el, inset: el.hasAttribute("data-obs-inset") }));
          // on phones the inspector is a fixed bottom sheet over the canvas: frame the sky above it
          const insp = studioRef.current?.querySelector<HTMLElement>(":scope > .inspector");
          if (insp && getComputedStyle(insp).position === "fixed") out.push({ el: insp, inset: true });
          return out;
        },
        model: mdl,
        palette,
        view: { isolate: iso0, colorBy: "tradition", hiddenKinds: u.kinds.map(() => false), edges: true, bridges: true, hubArcs: true },
        selection: sel0,
        reducedMotion: reducedMotion(),
        onPick: (p) => {
          userAct.current = true;
          // studying a star hands the sky back from the path
          if (p && latest.current.path) latest.current.onPathClear?.();
          setSel(p);
        },
        onGalaxy: (p) => galaxyRef.current(p),
        onAutoOrbitStop: () => setAuto(false),
      });
      apiRef.current = api;
      setModel(mdl);
      setPal(palette);
      setIso(iso0);
      setSel(sel0);
      setStatus("ready");
    })().catch((err: unknown) => {
      if (dead) return;
      if (String(err) !== "Error: no webgl") console.warn("3D Cosmos: falling back to 2D", err);
      setStatus("nogl");
    });
    return () => {
      dead = true;
      api?.dispose();
      apiRef.current = null;
    };
  }, []);

  // the opening glide, once the HUD exists (its band shapes the framing)
  useEffect(() => {
    if (status !== "ready") return;
    const id = requestAnimationFrame(() => {
      apiRef.current?.relayout();
      apiRef.current?.entry();
    });
    return () => cancelAnimationFrame(id);
  }, [status]);

  useEffect(() => {
    if (status === "nogl") loadPacks().then((ps) => setFallbackPacks(orderPacks(ps))).catch(() => {});
  }, [status]);

  // ── props → state (route / host driven) ───────────────────────────────────────────────────────────
  useEffect(() => {
    if (!model) return;
    const i = slug ? model.u.packs.findIndex((p) => p.slug === slug) : -1;
    setIso(i >= 0 ? i : null);
  }, [slug, model]);

  const infoRef = useRef<Info | null>(null);
  infoRef.current = info;
  // a focus being resolved (async: the entity table loads) must not be overwritten by the URL echo below, which
  // would otherwise write the new galaxy's URL without ?focus= and cancel the selection (in-app links into
  // another galaxy, #/cosmos/<slug>?focus=<id>)
  const pendingFocus = useRef<string | null>(null);
  useEffect(() => {
    if (!model) return;
    if (!focus) {
      setSel(null);
      return;
    }
    if (infoRef.current?.id === focus) return; // our own URL echo
    let dead = false;
    pendingFocus.current = focus;
    resolveFocus(model, focus).then((p) => {
      if (!dead && p) setSel(p);
    }).catch(() => {}).finally(() => {
      if (pendingFocus.current === focus) pendingFocus.current = null;
    });
    return () => {
      dead = true;
    };
  }, [focus, model]);

  // ── state → scene ─────────────────────────────────────────────────────────────────────────────────
  const view = useMemo<ViewState | null>(() => (model ? {
    isolate: iso,
    colorBy,
    hiddenKinds: model.u.kinds.map((_, k) => hiddenGroups.has(model.groupOfKind[k])),
    edges: showEdges,
    bridges: showBridges,
    hubArcs: showHubArcs,
  } : null), [model, iso, colorBy, hiddenGroups, showEdges, showBridges, showHubArcs]);
  const prevIso = useRef<number | null | undefined>(undefined);
  useEffect(() => {
    if (!view || !apiRef.current) return;
    const fly = prevIso.current !== undefined && prevIso.current !== view.isolate;
    prevIso.current = view.isolate;
    apiRef.current.setView(view, fly);
  }, [view]);
  useEffect(() => {
    apiRef.current?.select(sel, true);
  }, [sel, status]);
  useEffect(() => {
    apiRef.current?.setAutoOrbit(auto);
  }, [auto, status]);

  // ── a Sūtra Path flown in 3D: computed in the browser (the MCP server's own engine), lit in the scene ────
  const pathShown = useRef(false);
  const compactRef = useRef(compact);
  compactRef.current = compact;
  useEffect(() => {
    if (status !== "ready" || !model) return;
    if (!path) {
      setPathRes(null);
      setPathErr(null);
      if (pathShown.current) apiRef.current?.setPath(null, false);
      pathShown.current = false;
      return;
    }
    const [a, b] = path.split("|");
    if (!a || !b) {
      setPathErr("A path needs two ends: /cosmos?path=<from>|<to>");
      return;
    }
    let dead = false;
    import("../../lib/canon").then((mod) => mod.loadCanon()).then((canon) => {
      if (dead) return;
      const r = canon.findPath(a, b);
      const picks = pathPicks(model, r, canon);
      setSel(null);
      setPathRes(r);
      setPathErr(r.hops.length ? null : r.note ?? "No verse-cited path joins these two.");
      setPathOpen(!compactRef.current); // a phone keeps the sky: the hop list starts folded
      apiRef.current?.setPath(picks.length ? picks : null, true);
      pathShown.current = picks.length > 0;
    }).catch((e: unknown) => {
      if (!dead) setPathErr(e instanceof Error ? e.message : String(e));
    });
    return () => {
      dead = true;
    };
  }, [path, status, model]);

  // ── ♪ Drone: off by default; fades out on leaving the Cosmos or hiding the tab ──────────────────────
  useEffect(() => {
    const onVis = () => {
      if (document.hidden && droneRef.current?.on) {
        droneRef.current.stop();
        setDrone(false);
      }
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      droneRef.current?.release();
      droneRef.current = null;
    };
  }, []);
  const toggleDrone = () => {
    const d = (droneRef.current ??= new Drone());
    if (d.on) {
      d.stop();
      setDrone(false);
    } else {
      d.start();
      setDrone(true);
    }
  };

  // selection → entity id (for the inspector, onSelect and the URL)
  useEffect(() => {
    if (!model || !sel) {
      setInfo(null);
      return;
    }
    if (sel.type === "hub") {
      setInfo({ type: "hub", key: keyOf(sel), id: model.u.hub_ids[sel.index] });
      return;
    }
    const row = model.u.nodes[sel.index];
    const p = model.u.packs[row[3]];
    let dead = false;
    entityTable(p.slug).then((t) => {
      const r = t.rows[row[6]];
      if (!dead && r) setInfo({ type: "node", key: keyOf(sel), slug: p.slug, id: r[0], first: r[6] });
    }).catch((err: unknown) => console.warn("3D Cosmos: entity table unavailable", err));
    return () => {
      dead = true;
    };
  }, [sel, model]);

  useEffect(() => {
    if (status !== "ready" || !model) return;
    const settled = (!sel && !info) || (sel && info?.key === keyOf(sel));
    if (!settled || pendingFocus.current) return;
    if (userAct.current) {
      userAct.current = false;
      latest.current.onSelect?.(info?.type === "node" ? info.id : null, info?.type === "node" ? info.slug : null);
    }
    latest.current.onRoute?.(iso !== null ? model.u.packs[iso].slug : undefined, info?.id);
  }, [status, model, sel, info, iso]);

  // ── layout: three stage widths, label obstacles ──────────────────────────────────────────────────
  useEffect(() => {
    const el = hostRef.current, st = studioRef.current;
    if (!el || !st) return;
    const ro = new ResizeObserver(() => {
      const w = el.getBoundingClientRect().width;
      // "wide" puts the camera bar between the title and the orbit controls (equal 1fr side columns): only when
      // the bar's own width – one button per Sacred Text, however many there are – leaves room for both sides
      const bar = barRef.current, title = el.querySelector<HTMLElement>(".obs-title"), hud = el.querySelector<HTMLElement>(".obs-hud-tr");
      const side = Math.max(title?.scrollWidth ?? 260, hud?.scrollWidth ?? 120) + 28;
      const fitsBetween = !bar || w - 40 >= bar.scrollWidth + 2 * side;
      setSize(w < 768 ? "compact" : w < 1140 || !fitsBetween ? "mid" : "wide");
      setNoInspector(variant === "embed" && st.getBoundingClientRect().width < 640 && innerWidth > 900);
    });
    ro.observe(el);
    ro.observe(st);
    if (barRef.current) ro.observe(barRef.current);
    return () => ro.disconnect();
  }, [variant, status]);
  useEffect(() => {
    if (compact) setHudOpen(false);
  }, [compact]);
  useEffect(() => {
    const id = requestAnimationFrame(() => apiRef.current?.relayout());
    return () => cancelAnimationFrame(id);
  }, [hudOpen, size, iso, colorBy, status, noInspector, hiddenGroups, touched]);

  useEffect(() => {
    const st = studioRef.current;
    if (!st) return;
    const onEnd = (e: TransitionEvent) => {
      if ((e.target as HTMLElement).classList?.contains("inspector")) apiRef.current?.relayout();
    };
    st.addEventListener("transitionend", onEnd);
    return () => st.removeEventListener("transitionend", onEnd);
  }, []);
  useEffect(() => {
    const id = window.setTimeout(() => apiRef.current?.relayout(), 420); // after the sheet opens / closes
    return () => window.clearTimeout(id);
  }, [info]);

  // keep the chosen galaxy visible in a scrolling (phone) camera bar
  useEffect(() => {
    const bar = barRef.current;
    const on = bar?.querySelector<HTMLElement>("button.on");
    if (!bar || !on || bar.scrollWidth <= bar.clientWidth) return;
    const left = on.offsetLeft - (bar.clientWidth - on.offsetWidth) / 2;
    bar.scrollTo({ left: Math.max(0, left), behavior: reducedMotion() ? "auto" : "smooth" });
  }, [iso, status, size]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || !apiRef.current) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA")) return;
      userAct.current = true;
      setSel(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // ── actions ───────────────────────────────────────────────────────────────────────────────────────
  const isolate = useCallback((i: number | null) => {
    setIso(i);
    if (i !== null && model && sel?.type === "node" && model.pack[sel.index] !== i) {
      userAct.current = true;
      setSel(null);
    }
  }, [model, sel]);
  /** the camera bar: fly into a galaxy (or back out to all of them); the same choice again re-frames it */
  const goGalaxy = useCallback((i: number | null) => {
    if (i === iso) apiRef.current?.fit();
    else isolate(i);
  }, [iso, isolate]);
  galaxyRef.current = goGalaxy;
  const toggleGroup = (g: number) => setHiddenGroups((s) => {
    const n = new Set(s);
    if (n.has(g)) n.delete(g);
    else n.add(g);
    return n;
  });
  const clear = () => {
    userAct.current = true;
    setSel(null);
  };

  const drawer = useMemo<DrawerState | null>(
    () => (info?.type === "node" ? { type: "node", slug: info.slug, id: info.id } : info?.type === "hub" ? { type: "hub", id: info.id } : null),
    [info],
  );
  const header: ReactNode = info?.type === "node" ? (
    <div className="row obs-actions">
      {info.first ? (
        <a className="btn gilt" href={href(readRoute(info.slug, info.first))} title={`Read ${info.first}, where it is first named`}>
          Read where first named <span className="mono obs-act-locus">{info.first}</span>
        </a>
      ) : null}
      <a className="btn" href={href({ view: "explore", slug: info.slug, focus: info.id })}>See all links</a>
    </div>
  ) : info?.type === "hub" && model && sel?.type === "hub" && model.u.hubs[sel.index][3] >= 2 ? (
    <div className="row obs-actions">
      <a className="btn gilt" href={href({ view: "concepts", hub: hubSlugOf(model.u.hub_ids, info.id) })}
        title="Every Sacred Text that names it, in order, each with its verse">See it across the texts →</a>
    </div>
  ) : null;

  // ── counts (all from data) ────────────────────────────────────────────────────────────────────────
  const u = model?.u;
  const shown = useMemo(() => {
    if (!model) return 0;
    let c = 0;
    for (let i = 0; i < model.n; i++) {
      if (iso !== null && model.pack[i] !== iso) continue;
      if (!hiddenGroups.has(model.groupOfKind[model.kind[i]])) c++;
    }
    return c;
  }, [model, iso, hiddenGroups]);
  const totalEntities = model ? (iso !== null ? model.packs[iso].entities : u!.stats.entities) : 0;
  const totalEdges = model ? (iso !== null ? model.packs[iso].edges : u!.stats.edges) : 0;
  const shownEdges = useMemo(() => {
    if (!model || !hiddenGroups.size) return totalEdges;
    const vis = (i: number) => !hiddenGroups.has(model.groupOfKind[model.kind[i]]);
    let c = 0;
    for (const [a, b2] of model.u.edges) if ((iso === null || model.pack[a] === iso) && vis(a) && vis(b2)) c++;
    return c;
  }, [model, iso, hiddenGroups, totalEdges]);

  if (status === "nogl") {
    return (
      <div className="obs-fallback obsidian" data-theme="dark" style={variant === "embed" ? { height } : undefined}>
        <div className="obs-fallback-in">
          <div className="eyebrow">3D Cosmos</div>
          <h2 className="display-2">The 3D view can’t open on this device.</h2>
          <p className="lede">This browser or device can’t draw 3D graphics (WebGL), so the Cosmos isn’t available here. Every Sacred Text also
            has a flat map with the same people, places, ideas and verses:</p>
          <div className="row">
            {fallbackPacks.map((p) => (
              <a key={p.slug} className="btn" href={href({ view: "explore", slug: p.slug })}>
                <span className="dot" style={{ background: `var(--pk-${p.slug})` }} />{p.title.en ?? p.slug}
              </a>
            ))}
          </div>
        </div>
      </div>
    );
  }

  const isoTitle = model && iso !== null ? model.u.packs[iso].title : null;
  const ready = status === "ready" && model && pal && u;

  const counts = ready ? (
    <span className="obs-counts" aria-live="polite">
      <span><b>{fmt(shown)}</b>{shown !== totalEntities ? ` of ${fmt(totalEntities)}` : ""} people &amp; ideas</span>
      <span><b>{fmt(shownEdges)}</b>{shownEdges !== totalEdges ? ` of ${fmt(totalEdges)}` : ""} links</span>
      {iso === null ? <span><b>{fmt(u.stats.hubs)}</b> shared across texts</span> : null}
    </span>
  ) : null;
  const orbitBtn = (short: boolean) => (
    <>
      <button className={`btn${auto ? " on" : ""}`} aria-pressed={auto} onClick={() => setAuto((v) => !v)}
        title="Turn the sky slowly by itself. Any drag, scroll or touch hands the camera back to you.">
        <span className={`obs-orbit-ico${auto ? " spin" : ""}`} aria-hidden="true" />{short ? "Rotate" : "Auto-rotate"}
      </button>
      <button className={`btn obs-drone${drone ? " on" : ""}`} aria-pressed={drone} onClick={toggleDrone}
        title="Play a soft tanpura drone on D (Sa · Pa · Sa), made in your browser. Off by default.">
        <span aria-hidden="true" className={`obs-drone-ico${drone ? " live" : ""}`}>♪</span> Sound
      </button>
    </>
  );

  return (
    <div ref={studioRef} className={`studio obs-studio obs-${variant}${noInspector ? " no-insp" : ""}`} style={variant === "embed" ? { height: height ?? "100%" } : undefined}>
      <div ref={hostRef} className={`studio-canvas obsidian obs-stage is-${size}`} data-theme="dark">
        <div ref={glRef} className="obs-gl" />
        <div ref={labelsRef} className="obs-labels" aria-hidden="true" />

        <div className="obs-top">
          {/* a phone keeps the sky: the title stays for screen readers, the galaxy strip says where the camera is */}
          <div className="obs-title" data-obs-avoid={compact ? undefined : ""} data-obs-inset={compact ? undefined : ""}>
            <div className="eyebrow">3D Cosmos</div>
            <h1 className="obs-h1">
              {isoTitle ?? <>Viśvarūpa <i>· all {spell(u?.packs.length ?? 0)} Sacred Texts</i></>}
            </h1>
          </div>

          {ready ? (
            <div ref={barRef} className="obs-galaxybar" role="group" aria-label="Fly the camera to a Sacred Text" data-obs-avoid="" data-obs-inset="">
              <button className={iso === null ? "on" : ""} aria-pressed={iso === null} onClick={() => goGalaxy(null)}
                title={`All ${spell(u.packs.length)} Sacred Texts · ${fmt(u.stats.entities)} people, places & ideas`}>
                All {u.packs.length} Texts
              </button>
              {model.barOrder.map((i) => (
                <button key={u.packs[i].slug} className={iso === i ? "on" : ""} aria-pressed={iso === i} onClick={() => goGalaxy(i)}
                  title={`Fly to the ${u.packs[i].title.replace(/^The\s+/, "")} · ${fmt(model.packs[i].entities)} people, places & ideas`} style={{ "--pk": pal.pack[i] } as CSSProperties}>
                  <span className="obs-gdot" aria-hidden="true" />{model.packs[i].bar}
                </button>
              ))}
            </div>
          ) : null}

          {ready && (pathRes || pathErr) ? (
            <PathPanel res={pathRes} err={pathErr} open={pathOpen} onToggle={() => setPathOpen((v) => !v)} path={path}
              onClear={() => latest.current.onPathClear?.()} compact={compact} />
          ) : null}

          {ready && !compact ? (
            <div className="hud obs-hud-tr" data-obs-avoid="" data-obs-inset="">
              {orbitBtn(size === "mid")}
              <button className="btn" onClick={() => apiRef.current?.fit()} title="Fly back to the starting view">Reset view</button>
            </div>
          ) : null}
          {ready && compact ? (
            <button className="btn icon obs-fit-c" data-obs-avoid="" data-obs-inset="" onClick={() => apiRef.current?.fit()}
              aria-label="Reset view" title="Fly back to the starting view">
              <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden><path d="M2 6V2h4M10 2h4v4M14 10v4h-4M6 14H2v-4" /></svg>
            </button>
          ) : null}
        </div>

        {ready && !path && variant === "page" ? (
          <div className={`obs-hint${touched ? " is-gone" : ""}`} aria-hidden="true" data-obs-avoid={touched ? undefined : ""}>
            <span className="obs-hint-fine">Drag to turn the sky · scroll to zoom · click a point to see what it is</span>
            <span className="obs-hint-touch">Drag to turn · pinch to zoom · tap a point</span>
          </div>
        ) : null}

        {status === "loading" ? (
          <div className="obs-loading" role="status">
            <span className="obs-loading-ring" />
            <span className="eyebrow">Gathering the Sacred Texts</span>
          </div>
        ) : null}

        {ready ? (
          <div className={`hud obs-hud${hudOpen ? " is-open" : ""}`} data-obs-avoid="" data-obs-inset={compact && hudOpen ? undefined : ""}>
            <div className="obs-bar">
              <button className={`btn obs-hud-toggle${hudOpen ? " on" : ""}`} aria-expanded={hudOpen} onClick={() => setHudOpen((v) => !v)}
                title={hudOpen ? "Hide these choices" : "Colours, what kinds of things to show, and which lines to draw"}>
                <span className="obs-tune" aria-hidden="true"><i /><i /><i /></span>
                {compact ? "Filters" : "View"} <span aria-hidden="true" className="obs-chev">{hudOpen ? "▾" : "▴"}</span>
              </button>
              {compact ? (
                <>
                  <span className="spacer" />
                  {orbitBtn(true)}
                </>
              ) : (
                <>
                  <span className="obs-grp">
                    <span className="obs-k">Colour</span>
                    <span className="seg obs-seg" role="group" aria-label="Colour by">
                      <button className={colorBy === "tradition" ? "on" : ""} aria-pressed={colorBy === "tradition"} onClick={() => setColorBy("tradition")}>Sacred Text</button>
                      <button className={colorBy === "kind" ? "on" : ""} aria-pressed={colorBy === "kind"} onClick={() => setColorBy("kind")}>Kind</button>
                    </span>
                  </span>
                  {counts}
                </>
              )}
            </div>
            {hudOpen ? (
              <div className="obs-hud-body">
                {compact ? (
                  <div className="obs-row">
                    <span className="obs-k">Colour</span>
                    <span className="seg obs-seg" role="group" aria-label="Colour by">
                      <button className={colorBy === "tradition" ? "on" : ""} aria-pressed={colorBy === "tradition"} onClick={() => setColorBy("tradition")}>Sacred Text</button>
                      <button className={colorBy === "kind" ? "on" : ""} aria-pressed={colorBy === "kind"} onClick={() => setColorBy("kind")}>Kind</button>
                    </span>
                  </div>
                ) : null}
                <div className="obs-row obs-kinds" role="group" aria-label="What to show (click to hide or show a kind)">
                  {model.groups.map((g, gi) => {
                    const off = hiddenGroups.has(gi);
                    return (
                      <button key={g.key} className={`obs-kind${off ? " off" : ""}`} aria-pressed={!off} onClick={() => toggleGroup(gi)}
                        title={`${off ? "Show" : "Hide"} ${g.kinds.map((k) => u.kinds[k]).join(" · ")}`}>
                        {g.key !== "other" ? <Icon name={g.key} size={15} /> : null}
                        <span>{g.label}</span>
                        {colorBy === "kind" ? (
                          <span className="obs-sw" aria-hidden="true">{g.kinds.map((k) => <i key={k} style={{ background: pal.kind[k] }} />)}</span>
                        ) : null}
                        <span className="n">{fmt(g.count)}</span>
                      </button>
                    );
                  })}
                </div>
                <div className="obs-row obs-foot">
                  <span className="obs-k">Lines</span>
                  <button className={`btn obs-tog${showEdges ? " on" : ""}`} aria-pressed={showEdges} onClick={() => setShowEdges((v) => !v)}
                    title="Links between people, places and ideas inside each text">
                    <span className="obs-sw-line" />Links within a text
                  </button>
                  <button className={`btn obs-tog${showBridges ? " on" : ""}`} aria-pressed={showBridges} onClick={() => setShowBridges((v) => !v)}
                    title={`${fmt(model.textualLinks)} verses that are repeated, retold or echoed from one text to another`}>
                    <span className="obs-sw-line gold" />Verses shared between texts
                  </button>
                  <button className={`btn obs-tog${showHubArcs ? " on" : ""}`} aria-pressed={showHubArcs} onClick={() => setShowHubArcs((v) => !v)}
                    title={`${fmt(u.stats.hub_arcs)} threads tying each figure or idea to the ${fmt(u.stats.hubs)} shared across texts`}>
                    <span className="obs-sw-line gold arc" />Threads to shared ideas
                  </button>
                  {compact ? counts : null}
                </div>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      {noInspector ? null : (
        <StudyInspector
          state={drawer}
          onClose={clear}
          header={header}
          label="3D Cosmos"
          empty={ready ? <Legend model={model} pal={pal} iso={iso} onGalaxy={goGalaxy} /> : null}
        />
      )}
    </div>
  );
}

function hubSlugOf(ids: string[], id: string): string {
  const slug = id.split("/").pop() ?? id;
  return ids.filter((x) => x.endsWith(`/${slug}`)).length > 1 ? id : slug;
}

/** the traced Sūtra Path, hop by hop, beside the lit sky */
function PathPanel({ res, err, open, onToggle, onClear, path, compact }: {
  res: PathResult | null; err: string | null; open: boolean; onToggle: () => void; onClear: () => void; path?: string; compact: boolean;
}) {
  const [from, to] = (path ?? "").split("|");
  const back = href({ view: "paths", from: from || undefined, to: to || undefined });
  return (
    <div className={`hud obs-path${open ? " is-open" : ""}${compact ? " is-compact" : ""}`} data-obs-avoid="" role="region" aria-label="The connection">
      <div className="obs-path-hd">
        <span className="eyebrow">The connection{res?.hops.length ? ` · ${res.hops.length} ${res.hops.length === 1 ? "step" : "steps"}` : ""}</span>
        <span className="spacer" />
        <button className="btn icon obs-path-tog" onClick={onToggle} aria-expanded={open} title={open ? "Fold the steps" : "Show the steps"}>{open ? "▾" : "▴"}</button>
      </div>
      {res && res.hops.length ? (
        <div className="obs-path-title serif">{cap(res.from.label)} <span className="obs-path-arr">→</span> {cap(res.to.label)}</div>
      ) : null}
      {err ? <p className="small obs-path-err">{err}</p> : null}
      {open && res && res.hops.length ? (
        <ol className="obs-path-list">
          {res.nodes.map((nd, k) => {
            const hop = k > 0 ? res.hops[k - 1] : null;
            return (
              <li key={`${nd.type}:${nd.id}:${k}`} className={`obs-path-node is-${nd.type}${hop?.review ? " review" : ""}`}>
                {hop ? (
                  <span className="obs-path-hop">
                    <span className={`obs-path-b b-${hop.bridge}`}>{BRIDGE_TEXT[hop.bridge] ?? hop.bridge}</span>
                    {hop.locus ? <a className="mono obs-path-loc" href={appPath(hop.verse_url)}>{hop.locus}</a> : null}
                  </span>
                ) : null}
                <span className="obs-path-n mono">{String(k + 1).padStart(2, "0")}</span>
                <span className="obs-path-l">{cap(nd.label)}</span>
                <span className="obs-path-t small">{nd.type === "hub" ? "shared across texts" : nd.type === "verse" ? "verse" : nd.text}</span>
              </li>
            );
          })}
        </ol>
      ) : null}
      <div className="row obs-path-act">
        <a className="btn gilt" href={back} title="Back to Find Connections (Sūtra Path)">← Back to Find Connections</a>
        <button className="btn" onClick={onClear}>Clear</button>
      </div>
    </div>
  );
}

function Legend({ model, pal, iso, onGalaxy }: { model: Model; pal: Palette; iso: number | null; onGalaxy: (i: number | null) => void }) {
  const u = model.u;
  return (
    <div className="stack obs-legend">
      <h3 className="display-3">{iso !== null ? u.packs[iso].title : "Viśvarūpa"}</h3>
      <div className="eyebrow">What you are looking at</div>
      <ul className="obs-legend-what">
        <li><b>Each point of light</b> is a person, place or idea named in a verse. The bigger and brighter it is, the more
          connected it is in its own text.</li>
        <li><b>Each coloured cluster</b> is one Sacred Text. Click its name, or use the bar at the top, to fly there.</li>
        <li><b>The golden ball in the middle</b> holds the ideas and figures that several texts share; gold threads tie each one
          to where it appears in each text.</li>
        <li><b>Gold ribbons and high pale arches</b> join verses that are repeated, retold or teach the same thing in two texts.</li>
      </ul>
      <div className="eyebrow">How to move around</div>
      <ul className="obs-legend-how">
        <li><b>Drag</b> to turn the sky. <b>Scroll</b> or <b>pinch</b> to zoom.</li>
        <li><b>Right-drag</b> or slide <b>two fingers</b> to move sideways.</li>
        <li><b>Click a point</b> to see what it is, then read its verse. <span className="kbd">Esc</span> clears it.</li>
      </ul>
      <dl className="kv">
        <dt>People, places &amp; ideas</dt><dd>{fmt(u.stats.entities)}</dd>
        <dt>Links drawn</dt><dd>{fmt(u.stats.edges)}</dd>
        <dt>Shared across texts</dt><dd>{fmt(u.stats.hubs)}</dd>
        <dt>Threads to shared ideas</dt><dd>{fmt(u.stats.hub_arcs)}</dd>
        <dt>Verses shared between texts</dt><dd>{fmt(model.textualLinks)}</dd>
      </dl>
      <div className="eyebrow">{spellCap(u.packs.length)} Sacred Texts</div>
      <div className="stack" style={{ gap: 4 }}>
        {model.barOrder.map((i) => (
          <button key={u.packs[i].slug} className={`obs-legend-pack${iso === i ? " on" : ""}`} onClick={() => onGalaxy(iso === i ? null : i)}>
            <span className="dot" style={{ background: pal.pack[i] }} />
            <span className="serif">{u.packs[i].title}</span>
            <span className="spacer" />
            <span className="mono muted" title="people, places & ideas">{fmt(model.packs[i].entities)}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
