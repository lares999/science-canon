// Small shared building blocks used by every view.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { holdBoot } from "../lib/boot";
import { kindGlyph, kindVar, packColor } from "../lib/format";
import { navigate } from "../lib/router";
import { useUI } from "../lib/store";
import { Emblem } from "./Asset";

/** Verse address badge (mbh:6.24.47). Opens the provenance drawer on the verse. */
export function LocusBadge({ locus, to, onClick }: { locus: string; to?: string; onClick?: () => void }) {
  const { openDrawer } = useUI();
  return (
    <button className="locus" title="See this verse" onClick={(e) => {
      e.stopPropagation();
      if (onClick) onClick();
      else openDrawer({ type: "locus", locus });
    }}>
      {locus}{to && to !== locus ? <>&thinsp;→&thinsp;{to.split(":")[1]}</> : null}
    </button>
  );
}

/** Entity chip: glyph coloured by kind, optional pack dot. Click → focus view; alt-click → drawer. */
export function EntityChip({ slug, id, label, kind, pack, onClick, title }: {
  slug: string; id: string; label: string; kind: string; pack?: boolean; onClick?: () => void;
  /** tooltip (default: the entity id) */
  title?: string;
}) {
  const { openDrawer } = useUI();
  return (
    <button className="chip" title={title ?? id} onClick={(e) => {
      e.stopPropagation();
      if (onClick) return onClick();
      if (e.altKey) openDrawer({ type: "node", slug, id });
      else navigate({ view: "explore", slug, focus: id });
    }}>
      {pack ? <span className="pk" style={{ background: packColor(slug) }} /> : null}
      <span className="g" style={{ color: kindVar(kind) }}>{kindGlyph(kind)}</span>
      <span>{label}</span>
    </button>
  );
}

export function Pill({ kind, children }: { kind?: string; children: ReactNode }) {
  return <span className={`pill ${kind ?? ""}`}>{children}</span>;
}

/** A placeholder of the size the content will take: a quiet panel whose gilt ring (and label) fade in only when the
 *  wait is long enough to notice, so a fast load never flashes a spinner. On a first load it is never seen at all
 *  unless its data is slow: the opening screen stays up while it is mounted (up to lib/boot's cap). */
export function Loading({ h = 120, label }: { h?: number; label?: string }) {
  useLayoutEffect(() => holdBoot(), []); // on a first load the opening screen waits for this content (lib/boot)
  return (
    <div className="loading" style={{ minHeight: h }} role="status" aria-busy="true">
      <span className="loading-ring" aria-hidden />
      {label ? <span className="loading-t">{label}</span> : <span className="sr-only">Loading</span>}
    </div>
  );
}

const WAIT: Partial<Record<string, string>> = {
  map: "Gathering the Sacred Texts", observatory: "Opening the 3D Cosmos", explore: "Opening the Sacred Texts",
  paths: "Opening Find Connections", concepts: "Following it across the texts", compare: "Opening the comparison",
  chains: "Opening the karma chains", renaissance: "Opening Contribute", about: "Opening About",
};
/** A whole page still loading (the shell's Suspense fallback): the opening screen's seal, in the page's place. The
 *  cosmic stages (home, 3D Cosmos) wait on obsidian so the page that follows does not flash in from parchment. */
export function RouteWait({ view }: { view: string }) {
  const dark = view === "map" || view === "observatory";
  return (
    <div className={`route-wait${dark ? " obsidian" : ""}`} role="status" aria-busy="true">
      <div className="route-wait-in">
        <span className="route-wait-seal" aria-hidden><span className="loading-ring" /><Emblem size={34} className={dark ? "on-obsidian" : ""} /></span>
        <span className="route-wait-t">{WAIT[view] ?? "Opening"}</span>
      </div>
    </div>
  );
}

/** The header's progress hairline while the next page is being prepared: it waits 150 ms (an instant move shows
 *  nothing), creeps towards the end, then completes and fades once the page is on screen. */
export function NavProgress({ pending }: { pending: boolean }) {
  const [state, setState] = useState<"idle" | "run" | "done">("idle");
  const since = useRef(0);
  useEffect(() => {
    if (pending) {
      since.current = performance.now();
      setState("run");
      return;
    }
    if (!since.current) return; // nothing was running (first mount)
    const quick = performance.now() - since.current < 150;
    since.current = 0;
    if (quick) return setState("idle");
    setState("done");
    const t = window.setTimeout(() => setState("idle"), 420);
    return () => clearTimeout(t);
  }, [pending]);
  return <span className={`nav-progress is-${state}`} aria-hidden />;
}

export function SectionHead({ eyebrow, title, children }: { eyebrow: string; title: ReactNode; children?: ReactNode }) {
  return (
    <header style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", gap: 24, flexWrap: "wrap", marginBottom: 22 }}>
      <div className="stack" style={{ gap: 10 }}>
        <div className="eyebrow">{eyebrow}</div>
        <h2 className="display-2">{title}</h2>
      </div>
      {children}
    </header>
  );
}

/** The Viśvarūpa mark – the copperplate emblem (Phase 4; replaces the old eleven-spoke wheel everywhere). */
export function Mark({ size = 22 }: { size?: number }) {
  return <Emblem size={size} className="mark" />;
}
