// The opening of Viśvarūpa (route #/): a cinematic obsidian stage in both themes.
// A live canvas mini-cosmos inside the arch (MiniCosmos: every Sacred Text as a star cluster round a golden core of
// shared hubs) · torana arch at the perimeter · the copperplate cosmic form as centrepiece (pointer/scroll
// parallax) · a slowly turning armillary ring behind the emblem · the title · the Gītā 11.13 epigraph (rendered ONLY
// from index.json → epigraph; never retyped) · four figures summed from index.json · two calls to action.
import { useEffect, useRef, useState } from "react";
import { Art, Emblem } from "../../components/Asset";
import { LocusBadge } from "../../components/Bits";
import { loadIndex } from "../../lib/data";
import { fmt, halfLines } from "../../lib/format";
import { Reveal, useCountUp, useInView, useParallax } from "../../lib/motion";
import { href } from "../../lib/router";
import type { Epigraph, SiteIndex } from "../../lib/types";
import "./home.css";
import MiniCosmos from "./MiniCosmos";
import { spell, total } from "./words";

export { halfLines }; // moved to lib/format (shared with the 404 page); Voices imports it from here

/** "bg:11.13" → "Bhagavad Gītā 11.13", the work's name taken from the pack that owns the corpus */
function citeLocus(idx: SiteIndex, locus: string): string {
  const [corpus, path = ""] = locus.split(":");
  const pack = idx.packs.find((p) => p.corpora.some((c) => c.id === corpus));
  return `${pack?.title.en ?? corpus} ${path}`;
}

/** "tr. K. M. Ganguli, Bhīṣma Parva, section 35" (drops a trailing "(tr.)" so it is not said twice) */
function translator(e: Epigraph): string | null {
  if (!e.en_by) return null;
  const by = e.en_by.replace(/\s*\(tr\.?\)\s*$/i, "");
  return `tr. ${by}${e.en_ref ? `, ${e.en_ref}` : ""}`;
}

// ───────────────────────────────────────────────────────────── armillary ring (pure SVG, transform-only spin)
const TICKS = Array.from({ length: 120 }, (_, i) => i);
function Armillary() {
  const rad = (d: number) => (d * Math.PI) / 180;
  return (
    <div className="vh-arm" aria-hidden>
      <svg viewBox="-200 -200 400 400" className="vh-arm-a">
        <circle r="197" />
        <circle r="189" />
        {TICKS.map((i) => {
          const a = rad(i * 3);
          const r0 = i % 10 === 0 ? 177 : i % 5 === 0 ? 182 : 185.5;
          return <line key={i} x1={r0 * Math.cos(a)} y1={r0 * Math.sin(a)} x2={189 * Math.cos(a)} y2={189 * Math.sin(a)} />;
        })}
        <circle r="150" className="vh-arm-dash" />
        {[0, 90, 180, 270].map((d) => (
          <path key={d} d="M0,-206 L4,-197 L0,-188 L-4,-197 Z" transform={`rotate(${d})`} className="vh-arm-orn" />
        ))}
      </svg>
      <svg viewBox="-200 -200 400 400" className="vh-arm-b">
        <ellipse rx="168" ry="58" transform="rotate(-23.4)" />
        <ellipse rx="168" ry="58" transform="rotate(66.6)" />
        <circle r="122" />
        <line x1="-168" y1="0" x2="168" y2="0" className="vh-arm-dash" />
      </svg>
    </div>
  );
}

// ───────────────────────────────────────────────────────────── counters
function Counter({ n, label, start }: { n: number; label: string; start: boolean }) {
  const v = useCountUp(n, 1800, start);
  return (
    <li className="vh-count">
      <span className="num" aria-hidden>{fmt(v)}</span>
      <span className="vh-count-l" aria-hidden>{label}</span>
      <span className="sr-only">{fmt(n)} {label}</span>
    </li>
  );
}

const COUNT_LABELS = ["Sacred Texts", "Verses", "People & ideas", "Verse-cited links"];

// ───────────────────────────────────────────────────────────── hero
export default function Hero({ onExplore }: { onExplore: () => void }) {
  const [idx, setIdx] = useState<SiteIndex | null>(null);
  const stage = useRef<HTMLElement>(null);
  const countsRef = useRef<HTMLUListElement>(null);
  const countsIn = useInView(countsRef);
  useParallax(stage, 16);

  useEffect(() => {
    let live = true;
    loadIndex().then((i) => live && setIdx(i)).catch(() => undefined);
    return () => { live = false; };
  }, []);

  const e = idx?.epigraph ?? null;
  // every figure is a sum over index.json – nothing is typed by hand
  const counts = idx
    ? [idx.packs.length, total(idx.packs, "spine_verses"), total(idx.packs, "entities"), total(idx.packs, "edges")]
    : null;
  const tr = e ? translator(e) : null;

  return (
    <section className="vh obsidian" ref={stage} aria-labelledby="vh-title">
      {/* atmosphere, back to front: the centrepiece, the arch, the live mini-cosmos (a transparent canvas that fades
          itself out inside the type column and towards the pillars), then a dark scrim behind the type (::after) */}
      <div className="vh-layer vh-centre" aria-hidden>
        <Art name="hero-visvarupa" priority sizes="100vw" engraving={false} className="vh-centre-img" />
      </div>
      <div className="vh-layer vh-arch" aria-hidden>
        <Art name="arch-torana-frame" priority sizes="100vw" engraving={false} className="vh-arch-img" />
      </div>
      <MiniCosmos idx={idx} variant="hero" className="vh-cosmos" anchor=".vh-seal" />

      <div className="vh-inner">
        <Reveal className="vh-seal" delay={0}>
          <Armillary />
          <Emblem size={120} className="on-obsidian vh-emblem" />
        </Reveal>

        <div className="vh-titles">
          <Reveal as="h1" id="vh-title" className="vh-title" delay={2}>Viśvarūpa</Reveal>
          <Reveal as="p" className="vh-sub" delay={4}>
            <span className="vh-sub-deva" lang="sa">विश्वरूप</span>
            <span className="vh-sub-dash" aria-hidden> — </span>
            <span className="vh-sub-en">The Cosmic Form of Indian Knowledge</span>
          </Reveal>
          <Reveal as="p" className="vh-what" delay={5}>
            Read {idx ? `${spell(idx.packs.length)} of India’s great scriptures` : "India’s great scriptures"} in Sanskrit and English,
            ask questions and get answers that cite the exact verse, and see how their people and ideas connect.
          </Reveal>
        </div>

        <Reveal as="figure" className="vh-epi" delay={7} aria-busy={!idx}>
          {e ? (
            <>
              <blockquote className="vh-verse">
                <p className="vh-dev" lang="sa">
                  {halfLines(e.dev, "dev").map((l, i) => <span key={i} className="vh-line">{l}</span>)}
                </p>
                <p className="vh-iast" lang="sa-Latn">
                  {halfLines(e.iast, "iast").map((l, i) => <span key={i} className="vh-line">{l}</span>)}
                </p>
                {e.en ? <p className="vh-en">{e.en}</p> : null}
              </blockquote>
              <figcaption className="vh-attr">
                <span>{citeLocus(idx!, e.locus)} = {citeLocus(idx!, e.parallel)}{tr ? <> · {tr}</> : null}</span>
                <span className="vh-attr-loci">
                  <LocusBadge locus={e.locus} />
                  <LocusBadge locus={e.parallel} />
                </span>
              </figcaption>
            </>
          ) : idx ? null : (
            <div className="vh-epi-sk" aria-hidden><span /><span /><span /></div>
          )}
        </Reveal>

        <Reveal className="vh-counts-wrap" delay={10}>
          <ul className="vh-counts" ref={countsRef} aria-label="The graph in numbers">
            {counts
              ? counts.map((n, i) => <Counter key={COUNT_LABELS[i]} n={n} label={COUNT_LABELS[i]} start={countsIn} />)
              : COUNT_LABELS.map((l) => (
                  <li key={l} className="vh-count">
                    <span className="num vh-count-sk" aria-hidden />
                    <span className="vh-count-l">{l}</span>
                  </li>
                ))}
          </ul>
        </Reveal>

        <Reveal className="vh-ctas" delay={13}>
          <a className="vh-cta sheen" href={href({ view: "explore" })}>
            <span>Start reading</span>
            <span className="vh-cta-arrow" aria-hidden>→</span>
          </a>
          <a className="vh-cta-2" href={href({ view: "observatory" })}>
            Enter the 3D Cosmos <span aria-hidden>→</span>
          </a>
          <button type="button" className="vh-cta-2 vh-new" onClick={onExplore}>
            New here? See what you can do <span aria-hidden>↓</span>
          </button>
        </Reveal>
      </div>
    </section>
  );
}
