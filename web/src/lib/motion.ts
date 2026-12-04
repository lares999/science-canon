// Motion choreography – restraint first, GPU-composited only (transform, opacity, SVG stroke-dashoffset).
// No animation library. Everything respects prefers-reduced-motion and degrades to "already shown".
//
//   <Reveal delay={i}>…</Reveal>          scroll-triggered glide (translateY 14px → 0, 60 ms stagger per step)
//   const ref = useReveal<HTMLDivElement>() same, as a ref callback on any element (adds .is-in once)
//   <DrawRule ornament />                  gold hairline that draws itself from the centre outward
//   useCountUp(3270, 1400, inView)         eased counter (returns the current integer)
//   useParallax(ref, 18)                   pointer + scroll parallax → CSS vars --px/--py (px), rAF-throttled
//   useInView(ref)                         boolean, once
import { createElement, useEffect, useRef, useState, type CSSProperties, type ElementType, type ReactNode, type RefObject } from "react";

export const STAGGER_MS = 60;

export function reducedMotion(): boolean {
  return typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;
}

// one shared observer for every [data-reveal] element on the page
let io: IntersectionObserver | null = null;
function observer(): IntersectionObserver | null {
  if (typeof IntersectionObserver === "undefined") return null;
  if (!io) {
    io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) {
            e.target.classList.add("is-in");
            io!.unobserve(e.target);
          }
        }
      },
      { rootMargin: "0px 0px -8% 0px", threshold: 0.08 },
    );
  }
  return io;
}

/** Ref callback: marks the element for a one-shot reveal when it scrolls into view. */
export function useReveal<T extends Element>(): (el: T | null) => void {
  const prev = useRef<T | null>(null);
  return (el: T | null) => {
    if (prev.current && prev.current !== el) observer()?.unobserve(prev.current);
    prev.current = el;
    if (!el) return;
    el.setAttribute("data-reveal", "");
    const o = observer();
    if (!o || reducedMotion()) el.classList.add("is-in");
    else o.observe(el);
  };
}

export function Reveal({ as = "div", delay = 0, className, style, children, ...rest }: {
  as?: ElementType; delay?: number; className?: string; style?: CSSProperties; children?: ReactNode;
  [k: string]: unknown;
}) {
  const ref = useReveal<HTMLElement>();
  return createElement(as, {
    ref, className, ...rest,
    style: { ...style, "--d": `${Math.max(0, delay) * STAGGER_MS}ms` } as CSSProperties,
  }, children);
}

export function useInView<T extends Element>(ref: RefObject<T | null>, rootMargin = "0px"): boolean {
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || seen) return;
    if (typeof IntersectionObserver === "undefined") return setSeen(true);
    const o = new IntersectionObserver(([e]) => {
      if (e.isIntersecting) {
        setSeen(true);
        o.disconnect();
      }
    }, { rootMargin });
    o.observe(el);
    return () => o.disconnect();
  }, [ref, rootMargin, seen]);
  return seen;
}

const easeOut = (t: number) => 1 - Math.pow(1 - t, 3);

/** Eased count-up from 0 → target once `start` is true (instant under reduced motion). */
export function useCountUp(target: number, ms = 1400, start = true): number {
  const [v, setV] = useState(() => (reducedMotion() ? target : 0));
  useEffect(() => {
    if (!start) return;
    if (reducedMotion()) return setV(target);
    let raf = 0;
    const t0 = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - t0) / ms);
      setV(Math.round(target * easeOut(t)));
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, ms, start]);
  return v;
}

/** Pointer + scroll parallax written to CSS custom properties (consume with transform: translate3d(var(--px)…)). */
export function useParallax<T extends HTMLElement>(ref: RefObject<T | null>, strength = 18): void {
  useEffect(() => {
    const el = ref.current;
    if (!el || reducedMotion() || matchMedia("(pointer: coarse)").matches) return;
    let raf = 0, mx = 0, my = 0;
    const apply = () => {
      raf = 0;
      const r = el.getBoundingClientRect();
      const sy = Math.max(-1, Math.min(1, (r.top + r.height / 2 - innerHeight / 2) / innerHeight));
      el.style.setProperty("--px", `${(mx * strength).toFixed(2)}px`);
      el.style.setProperty("--py", `${(my * strength + sy * strength * 1.4).toFixed(2)}px`);
    };
    const queue = () => { if (!raf) raf = requestAnimationFrame(apply); };
    const onMove = (e: PointerEvent) => {
      mx = e.clientX / innerWidth - 0.5;
      my = e.clientY / innerHeight - 0.5;
      queue();
    };
    addEventListener("pointermove", onMove, { passive: true });
    addEventListener("scroll", queue, { passive: true });
    queue();
    return () => {
      removeEventListener("pointermove", onMove);
      removeEventListener("scroll", queue);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [ref, strength]);
}

/** Self-drawing gold hairline (centre → outward) with an optional puṣpikā lozenge in the middle. */
export function DrawRule({ ornament = false, className = "", width = 100 }: { ornament?: boolean; className?: string; width?: number }) {
  const ref = useReveal<SVGSVGElement>();
  const half = 500;
  return createElement(
    "svg",
    { ref, className: `draw-rule ${className}`, viewBox: "0 0 1000 12", preserveAspectRatio: "none", "aria-hidden": true,
      style: { width: `${width}%` } },
    createElement("path", { d: `M${half} 6 H0`, pathLength: 1 }),
    createElement("path", { d: `M${half} 6 H1000`, pathLength: 1 }),
    ornament ? createElement("path", { className: "draw-rule-orn", d: `M${half - 7} 6 L${half} 0 L${half + 7} 6 L${half} 12 Z`, pathLength: 1 }) : null,
  );
}
