// Docked "Study Inspector": the provenance panels (DrawerBody) as a resizable, collapsible right-hand column
// beside a live canvas (desktop: ~65 / 35), or – below 1024 px – a bottom sheet that appears only while something
// is selected (no parked bar eating the canvas). Pair it with <div className="studio">.
//
//   <div className="studio">
//     <div className="studio-canvas">…GraphCanvas / 3D…</div>
//     <StudyInspector state={sel ? { type: "node", slug, id } : null} onClose={…} empty={<Hint/>} />
//   </div>
import { useEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from "react";
import type { DrawerState } from "../lib/store";
import { DrawerBody, drawerTitle } from "./Drawer";

const KEY = "vr-inspector-w";
const MIN = 300, MAX = 760;

export function StudyInspector({ state, onClose, empty, header, footer, label }: {
  state: DrawerState | null;
  onClose?: () => void;
  /** shown when nothing is selected (a hint / legend / pack summary) */
  empty?: ReactNode;
  /** extra actions above the panel (e.g. "Open 2D lineage", "Read verse") */
  header?: ReactNode;
  footer?: ReactNode;
  label?: string;
}) {
  const [w, setW] = useState<number>(() => {
    try {
      const v = Number(localStorage.getItem(KEY));
      if (v >= MIN && v <= MAX) return v;
    } catch { /* private mode */ }
    return Math.round(Math.min(MAX, Math.max(MIN, innerWidth * 0.33)));
  });
  const [collapsed, setCollapsed] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const drag = useRef<{ x: number; w: number } | null>(null);

  // below 1024 px the sheet exists only while something is selected: it rises on a pick and leaves on clear
  useEffect(() => {
    if (state) setCollapsed(false);
    setSheetOpen(!!state);
  }, [state]);

  const onDown = (e: PointerEvent) => {
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, w };
  };
  const onMove = (e: PointerEvent) => {
    if (!drag.current) return;
    setW(Math.min(MAX, Math.max(MIN, drag.current.w + (drag.current.x - e.clientX))));
  };
  const onUp = () => {
    if (!drag.current) return;
    drag.current = null;
    try { localStorage.setItem(KEY, String(w)); } catch { /* ignore */ }
  };

  return (
    <aside
      className={`inspector${collapsed ? " is-collapsed" : ""}${sheetOpen ? " sheet-open" : ""}${state ? " has-sel" : ""}`}
      style={{ "--insp-w": `${w}px` } as CSSProperties}
      aria-label={label ?? "Details"}
    >
      <div className="inspector-grip" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp}
        role="separator" aria-orientation="vertical" aria-label="Resize inspector" />
      <button className="inspector-sheet-handle" onClick={() => setSheetOpen((v) => !v)}
        aria-label={sheetOpen ? "Lower the inspector" : "Raise the inspector"} aria-expanded={sheetOpen}>
        <span />
      </button>
      <div className="inspector-hd">
        <span className="eyebrow">{state ? drawerTitle(state) : label ?? "Details"}</span>
        <span className="spacer" />
        <button className="btn icon inspector-collapse" onClick={() => setCollapsed((v) => !v)}
          aria-label={collapsed ? "Expand this panel" : "Collapse this panel"} title={collapsed ? "Expand" : "Collapse"}>
          {collapsed ? "‹" : "›"}
        </button>
        {state && onClose ? <button className="btn icon" onClick={onClose} aria-label="Clear selection">✕</button> : null}
      </div>
      <div className="inspector-bd">
        {header}
        {state ? <DrawerBody d={state} bare={!!header} /> : empty}
        {footer}
      </div>
    </aside>
  );
}
