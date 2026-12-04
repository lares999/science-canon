// React wrapper for the canvas mini-cosmos (cosmos.ts). Owns the lifecycle only:
//   – builds the scene once the index is in, sizes the backing store (DPR ≤ 2) with a ResizeObserver
//   – animates only while on screen (IntersectionObserver) and while the tab is visible
//   – reduced motion: one static frame, redrawn on resize; no parallax
//   – pointer parallax on fine pointers only
import { useEffect, useRef, useState } from "react";
import { reducedMotion } from "../../lib/motion";
import type { SiteIndex } from "../../lib/types";
import { Cosmos, type CosmosVariant } from "./cosmos";

export default function MiniCosmos({ idx, variant = "hero", className = "", anchor }: {
  idx: SiteIndex | null; variant?: CosmosVariant; className?: string;
  /** selector (inside the canvas's parent) of the element the narrow hero circles, e.g. the seal */
  anchor?: string;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [on, setOn] = useState(false);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || !idx) return;
    let cosmos: Cosmos;
    try {
      cosmos = new Cosmos(canvas, idx, variant);
    } catch {
      return; // no 2D context (very old browser / blocked canvas): the stage simply stays dark
    }
    if (anchor) cosmos.anchor = canvas.parentElement?.querySelector(anchor) ?? null;
    const still = reducedMotion();
    let visible = false;
    const sync = () => {
      if (!still && visible && !document.hidden) cosmos.start();
      else cosmos.stop();
    };
    cosmos.resize();
    cosmos.draw();

    const ro = new ResizeObserver(() => {
      cosmos.resize();
      if (!cosmos.running) cosmos.draw();
    });
    ro.observe(canvas);
    const io = new IntersectionObserver(([e]) => {
      visible = e.isIntersecting;
      sync();
    }, { rootMargin: "48px" });
    io.observe(canvas);
    document.addEventListener("visibilitychange", sync);

    const parallax = !still && matchMedia("(pointer: fine)").matches;
    const onMove = (e: PointerEvent) => cosmos.pointer(e.clientX / innerWidth - 0.5, e.clientY / innerHeight - 0.5);
    if (parallax) addEventListener("pointermove", onMove, { passive: true });

    const raf = requestAnimationFrame(() => setOn(true));
    return () => {
      cancelAnimationFrame(raf);
      cosmos.stop();
      ro.disconnect();
      io.disconnect();
      document.removeEventListener("visibilitychange", sync);
      if (parallax) removeEventListener("pointermove", onMove);
    };
  }, [idx, variant, anchor]);

  return <canvas ref={ref} className={`cosmos cosmos-${variant}${on ? " is-on" : ""}${className ? ` ${className}` : ""}`} aria-hidden />;
}
