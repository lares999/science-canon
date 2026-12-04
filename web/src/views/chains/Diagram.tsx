// The architectural cause → effect diagram of one karma chain. Every hop cites a verse.
// Karma Chain Ignition: stepping through a chain lights the gold thread hop by hop up to the active verse
// (per-segment transform reveal + opacity, staggered; instant under prefers-reduced-motion).
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Icon, Medallion } from "../../components/Asset";
import { EntityChip, Pill } from "../../components/Bits";
import { ShareActions } from "../../components/ShareCard";
import { packAccent } from "../../lib/bookplateCard";
import { packBySlug } from "../../lib/data";
import { kindNoun, plainPred } from "../../lib/format";
import { canonicalUrl } from "../../lib/router";
import { reducedMotion } from "../../lib/motion";
import { useUI } from "../../lib/store";
import type { Chain, ChainLink, ChainStep } from "../../lib/types";
import { figuresOf, hops as hopsLabel, isMech, kindOfId, mechsOf, pad2 } from "./model";
import { FigureStack, KindMark, VerseLink } from "./parts";

/** Ignition timing (ms): each hop's thread takes IGNITE_MS to light; the next starts as it lands. */
const IGNITE_MS = 420;
const UNLIGHT_MS = 110;
const PLAY_DWELL_MS = 1500;

export function ChainDiagram({ chain, slug, bookName, entity, compact }: {
  chain: Chain; slug: string; bookName: (b: string) => string;
  /** entity the lens is filtered to: its steps / cast chips are marked */
  entity?: string;
  compact?: boolean;
}) {
  const { paletteOpen } = useUI();
  const n = chain.steps.length;
  const hops = chain.links.length;
  // `from` is where the last move started, so the thread can light (or unlight) segment by segment from there
  const [pos, setPos] = useState({ active: 0, from: 0 });
  const [playing, setPlaying] = useState(false);
  const active = pos.active;
  const stepRefs = useRef<(HTMLLIElement | null)[]>([]);
  const stepperRef = useRef<HTMLDivElement>(null);
  const moved = useRef(false);

  const move = useCallback((to: (a: number) => number) => {
    moved.current = true;
    setPos((p) => {
      const a = Math.max(0, Math.min(n - 1, to(p.active)));
      return a === p.active ? p : { active: a, from: p.active };
    });
  }, [n]);
  const go = useCallback((i: number) => { setPlaying(false); move(() => i); }, [move]);

  // keep the active step in view, below the sticky stepper (whose offset differs on the page and in the workspace)
  useEffect(() => {
    if (!moved.current) return;
    const el = stepRefs.current[active];
    if (!el) return;
    const r = el.getBoundingClientRect();
    const top = stepperRef.current?.getBoundingClientRect().bottom ?? 140;
    if (r.top < top || r.bottom > window.innerHeight) {
      el.scrollIntoView({ block: "center", behavior: reducedMotion() ? "auto" : "smooth" });
    }
  }, [active]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || paletteOpen) return;
      const t = e.target as HTMLElement | null;
      if (t?.closest("input, textarea, select, [contenteditable='true'], [role='slider'], [role='application'], canvas")) return;
      if (e.key === "ArrowRight") { e.preventDefault(); setPlaying(false); move((a) => a + 1); }
      else if (e.key === "ArrowLeft") { e.preventDefault(); setPlaying(false); move((a) => a - 1); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [move, paletteOpen]);

  // Ignite ▸ : walk the whole chain, one hop per dwell (instant hops under reduced motion still dwell, so it reads)
  useEffect(() => {
    if (!playing) return;
    if (active >= n - 1) { setPlaying(false); return; }
    const t = setTimeout(() => move((a) => a + 1), active === 0 ? 350 : PLAY_DWELL_MS);
    return () => clearTimeout(t);
  }, [playing, active, n, move]);
  const ignite = () => {
    if (playing) return setPlaying(false);
    if (active >= n - 1) { moved.current = true; setPos({ active: 0, from: active }); }
    setPlaying(true);
  };

  /** delay (ms) for segment i (step i → i+1) and node j, relative to the last move */
  const forward = active >= pos.from;
  const segDelay = (i: number) => (forward ? Math.max(0, i - pos.from) * IGNITE_MS : Math.max(0, pos.from - 1 - i) * UNLIGHT_MS);
  const nodeDelay = (j: number) => (forward ? Math.max(0, j - pos.from) * IGNITE_MS : 0);

  const first = chain.steps[0], last = chain.steps[n - 1];
  const ms = mechsOf(chain);
  const explicitN = chain.links.filter((l) => l.causal === "explicit").length;
  const reviewN = chain.links.filter((l) => l.status === "review").length;
  const figs = useMemo(() => figuresOf(chain.steps), [chain]);

  return (
    <section className={`kc-diagram${compact ? " compact" : ""}`} aria-label={`Karma chain ${chain.id}`}>
      <header className="kc-d-head">
        <div className="eyebrow" title={chain.id}>Karma chain · cause and effect · {chain.books.map(bookName).join(", ")}</div>
        <div className="kc-d-titlerow">
          <h2 className="display-2 kc-d-title">{first.label} <span className="kc-arr">→</span> {last.label}</h2>
          <FigureStack figs={figs} size={compact ? 34 : 40} />
        </div>
        <div className="row">
          <Pill kind="causal">{hopsLabel(hops)}</Pill>
          <Pill kind="explicit">{explicitN} explicit</Pill>
          {hops - explicitN ? <Pill kind="implied">{hops - explicitN} implied</Pill> : null}
          {reviewN ? <Pill kind="review">{reviewN} in review</Pill> : null}
          {ms.map((m) => <span key={m} className="kc-mech-tag"><Icon name={m} size={20} />{m}</span>)}
          <span className="spacer" />
          <ShareActions what="chain" url={canonicalUrl({ view: "explore", slug, tab: "chains", chain: chain.id })}
            spec={async () => ({
              type: "chain", id: chain.id, slug, accent: packAccent(slug),
              packTitle: (await packBySlug(slug).catch(() => null))?.title.en ?? slug,
              title: chain.title, hops, explicit: explicitN, books: chain.books.map(bookName),
              steps: chain.steps.map((s) => ({ label: s.label, locus: s.locus, kind: s.kind })),
            })} />
        </div>
      </header>

      <div className="kc-stepper" role="group" aria-label="Step through the chain" ref={stepperRef}>
        <button className="btn" onClick={() => go(active - 1)} disabled={active === 0} aria-label="Previous step">←<span className="kc-hide-sm"> Prev</span></button>
        <div className="kc-progress">
          <div className="kc-ticks">
            {chain.steps.map((s, i) => (
              <button key={i} className={`kc-tick${i < active ? " past" : ""}${i === active ? " on" : ""}`}
                style={{ "--ig-d": `${i <= active ? nodeDelay(i) : 0}ms` } as CSSProperties}
                aria-label={`Step ${i + 1}: ${s.label}`} aria-current={i === active ? "step" : undefined} onClick={() => go(i)}>
                <span><i /></span>
              </button>
            ))}
          </div>
          <span className="kc-hop mono" aria-live="polite">
            {active === 0
              ? <>the start · {hopsLabel(hops)} ahead</>
              : <>step {active} of {hops} · up to {chain.links[active - 1]?.locus ?? chain.steps[active].locus ?? "this step"}</>}
          </span>
        </div>
        <div className="kc-stepper-r">
          <button className={`btn kc-ignite-btn${playing ? " on" : ""}`} onClick={ignite} aria-pressed={playing}
            title={playing ? "Pause" : "Light up the whole chain, step by step"}>
            <span aria-hidden>{playing ? "❚❚" : "▸"}</span><span className="kc-hide-sm">{playing ? "Pause" : active >= n - 1 ? "Replay" : "Ignite"}</span>
          </button>
          <button className="btn" onClick={() => go(active + 1)} disabled={active === n - 1} aria-label="Next step"><span className="kc-hide-sm">Next </span>→</button>
        </div>
      </div>

      <ol className="kc-flow">
        {chain.steps.map((s, i) => {
          const link = chain.links[i];
          const lit = i < active, reached = i <= active;
          return (
            <li key={`${s.id}#${i}`} ref={(el) => { stepRefs.current[i] = el; }}
              style={{ "--ig-d": `${segDelay(i)}ms`, "--nd-d": `${reached ? nodeDelay(i) : 0}ms` } as CSSProperties}
              className={`kc-step${i === active ? " on" : ""}${i > active ? " ahead" : ""}${i === active - 1 ? " lead" : ""}${lit ? " lit" : ""}${reached ? " reached" : ""}${isMech(s.kind) ? " mech" : ""}`}>
              <StepNode step={s} i={i} active={i === active} out={link} onPick={() => go(i)} />
              <StepCard step={s} slug={slug} entity={entity} onPick={() => go(i)} />
              {link ? <Connector link={link} forward={link.from === s.id} slug={slug} from={s} to={chain.steps[i + 1]} /> : null}
              {link ? <span className={`kc-ignite ${link.causal === "explicit" ? "explicit" : "implied"}`} aria-hidden><i /></span> : null}
            </li>
          );
        })}
      </ol>
      <p className="small muted kc-legend">
        <span className="kc-lg lit" /> the chain so far <span className="kc-lg explicit" /> stated in the text
        <span className="kc-lg implied" /> implied (under review) · click a step to see its verse, a figure to open it, a verse
        address to read it.
      </p>
    </section>
  );
}

function StepNode({ step, i, active, out, onPick }: { step: ChainStep; i: number; active: boolean; out?: ChainLink; onPick: () => void }) {
  return (
    <div className={`kc-rail ${out ? (out.causal === "explicit" ? "explicit" : "implied") : "end"}`}>
      <span className="kc-num mono">{pad2(i + 1)}</span>
      <button className={`kc-node${active ? " on" : ""}`} onClick={onPick}
        aria-label={`Step ${i + 1}: ${kindNoun(step.kind)} – ${step.label}`} aria-current={active ? "step" : undefined}>
        <KindMark kind={step.kind} size={isMech(step.kind) ? 26 : 22} />
      </button>
      {out ? <span className="kc-rail-line" /> : null}
    </div>
  );
}

function StepCard({ step, slug, entity, onPick }: { step: ChainStep; slug: string; entity?: string; onPick: () => void }) {
  const { openDrawer } = useUI();
  const roles = useMemo(() => {
    const m = new Map<string, { id: string; label: string }[]>();
    for (const c of step.cast) {
      const arr = m.get(c.role) ?? [];
      if (!arr.some((x) => x.id === c.id)) arr.push({ id: c.id, label: c.label });
      m.set(c.role, arr);
    }
    return [...m.entries()];
  }, [step.cast]);
  const figs = useMemo(() => figuresOf([step]), [step]);
  const hit = !!entity && (step.id === entity || step.cast.some((c) => c.id === entity));
  return (
    <article className={`kc-card${figs.length ? " has-figs" : ""}${hit ? " hit" : ""}`} onClick={onPick}>
      <div className="kc-card-main">
        <div className="kc-card-top">
          <span className="eyebrow kc-card-kind"><KindMark kind={step.kind} size={18} />{kindNoun(step.kind)}</span>
          <span className="spacer" />
          {step.locus ? <VerseLink slug={slug} locus={step.locus} /> : null}
          <button className="kc-ent" title="Details" aria-label={`Details: ${step.label}`}
            onClick={(e) => { e.stopPropagation(); openDrawer({ type: "node", slug, id: step.id }); }}>ⓘ</button>
        </div>
        <h3 className="kc-card-title">{step.label}</h3>
        {roles.length ? (
          <dl className="kc-cast">
            {roles.map(([role, people]) => (
              <div key={role}>
                <dt>{plainPred(role)}</dt>
                <dd>
                  {people.map((p) => (
                    <span key={p.id} className={p.id === entity ? "kc-cast-hit" : undefined}>
                      <EntityChip slug={slug} id={p.id} label={p.label} kind={kindOfId(p.id)} />
                    </span>
                  ))}
                </dd>
              </div>
            ))}
          </dl>
        ) : null}
      </div>
      {figs.length ? (
        <div className="kc-card-figs">
          {figs.map((f) => (
            <button key={f.name} className="kc-fig" title={`Open ${f.label}`} aria-label={`Open ${f.label}`}
              onClick={(e) => { e.stopPropagation(); openDrawer({ type: "node", slug, id: f.id }); }}>
              <Medallion name={f.name} size={64} alt="" />
              <span>{f.label}</span>
            </button>
          ))}
        </div>
      ) : null}
    </article>
  );
}

function Connector({ link, forward, slug, from, to }: { link: ChainLink; forward: boolean; slug: string; from: ChainStep; to: ChainStep }) {
  const { openDrawer } = useUI();
  const explicit = link.causal === "explicit";
  const open = () => openDrawer({ type: "edge", slug, s: link.from, p: link.p, t: link.to });
  return (
    <>
      <div className={`kc-wire ${explicit ? "explicit" : "implied"}`} aria-hidden>
        <span className="kc-wire-line" />
        <span className="kc-wire-heads">
          <svg className="kc-wire-head" width="11" height="7" viewBox="0 0 11 7"><path d="M0.5 0.5 L5.5 6.2 L10.5 0.5" /></svg>
          <svg className="kc-wire-head lit" width="11" height="7" viewBox="0 0 11 7"><path d="M0.5 0.5 L5.5 6.2 L10.5 0.5" /></svg>
        </span>
      </div>
      <div className={`kc-link ${explicit ? "explicit" : "implied"}`} onClick={open}>
        <div className="kc-link-hd">
          <button className="kc-pred" onClick={(e) => { e.stopPropagation(); open(); }}
            title={forward ? `${from.label} ${plainPred(link.p)} ${to.label}` : `Recorded as: ${to.label} ${plainPred(link.p)} ${from.label}`}
            aria-label={`See the verse: ${forward ? from.label : to.label} ${plainPred(link.p)} ${forward ? to.label : from.label}`}>
            {plainPred(link.p)}
          </button>
          {!forward ? <span className="kc-dir small muted" title="This link is recorded the other way round: read it upward, cause above effect">↑ read upward</span> : null}
          <Pill kind={explicit ? "explicit" : "implied"}>{explicit ? "stated in the text" : link.causal === "implied" ? "implied" : "not marked"}</Pill>
          {link.status === "review" ? <Pill kind="review">under review</Pill> : null}
        </div>
        {link.quote ? <blockquote className="quote kc-quote" lang="sa">{link.quote}</blockquote> : null}
        <div className="row kc-link-ft">
          <VerseLink slug={slug} locus={link.locus} />
          <button className="kc-prov small" onClick={(e) => { e.stopPropagation(); open(); }}>see the verse ↗</button>
        </div>
      </div>
    </>
  );
}
