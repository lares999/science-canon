// Illustrated header band shared by the pack and book pages: the tradition's copperplate blended into the right
// side with a mask-image fade (no hard edge), drifting by a slow pointer/scroll parallax (transform only).
import { useRef, type ReactNode } from "react";
import { Art, plateOf, TitlePlate } from "../../components/Asset";
import { fmt } from "../../lib/format";
import { useCountUp, useInView, useParallax } from "../../lib/motion";
import type { PackIndexEntry } from "../../lib/types";
import { pkStyle } from "./common";

export function PlateBand({ slug, title, compact = false, children }: {
  slug: string; title?: PackIndexEntry["title"]; compact?: boolean; children: ReactNode;
}) {
  const artRef = useRef<HTMLDivElement>(null);
  useParallax(artRef, compact ? 6 : 10);
  const plate = plateOf(slug);
  return (
    <header className={`ex-band${compact ? " compact" : ""}`} style={pkStyle(slug)}>
      {plate || title ? (
        <div className="ex-band-art" aria-hidden>
          <div className="ex-band-art-in" ref={artRef}>
            {plate ? <Art name={plate} priority={!compact} sizes="(max-width: 900px) 100vw, 62vw" /> : <TitlePlate title={title!} />}
          </div>
        </div>
      ) : null}
      <div className="ex-band-inner">{children}</div>
    </header>
  );
}

/** Eased count-up that starts when the number scrolls into view (instant under reduced motion). */
export function CountUp({ n }: { n: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  const seen = useInView(ref);
  const v = useCountUp(n, 1300, seen);
  return <span ref={ref}>{fmt(v)}</span>;
}
