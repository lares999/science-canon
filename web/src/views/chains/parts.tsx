// Karma Chains – small presentational pieces + the filterable chain list (full rail on the page, compact rail in the
// pack workspace). Chain links are real anchors (open-in-new-tab works); a plain click is handed to `onPick`.
import { useMemo, type MouseEvent } from "react";
import { Icon, iconFor, Medallion } from "../../components/Asset";
import { kindGlyph, kindVar } from "../../lib/format";
import { href } from "../../lib/router";
import { readRoute } from "../../lib/data";
import type { Chain } from "../../lib/types";
import {
  applyFilters, figuresOf, hops, isDirty, isMech, MECH, mechsOf, NO_FILTERS, pct, RATIOS, type Fig, type Filters, type Mech,
} from "./model";

/** a plain left click is an in-app pick; modified / middle clicks keep the browser's link behaviour */
export function pickHandler(onPick: () => void) {
  return (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    onPick();
  };
}

/** kind mark: the sliced copperplate icon where one exists (mechanics, persons, events…), else the glyph */
export function KindMark({ kind, size = 16, title }: { kind: string; size?: number; title?: string }) {
  const ic = iconFor(kind);
  if (ic) return <Icon name={ic} size={size} title={title} />;
  return <span className="kc-glyph" style={{ color: kindVar(kind), fontSize: size * 0.72 }} title={title} aria-hidden={title ? undefined : true}>{kindGlyph(kind)}</span>;
}

/** verse address → the Reader at that exact verse (href(readRoute(slug, locus))) */
export function VerseLink({ slug, locus }: { slug: string; locus: string }) {
  return (
    <a className="locus kc-verse" href={href(readRoute(slug, locus))} title={`Read ${locus} in the Reader`}
      onClick={(e) => e.stopPropagation()}>
      {locus}
    </a>
  );
}

export function ChainTitle({ title, compact }: { title: string; compact?: boolean }) {
  const parts = title.split(" → ");
  const cut = compact && parts.length > 2;
  const shown = cut ? [parts[0], parts[parts.length - 1]] : parts;
  return (
    <>
      {shown.map((p, i) => (
        <span key={i} className={i === 0 || i === shown.length - 1 ? "kc-t-end" : "kc-t-mid"}>
          {i > 0 ? <span className="kc-arr" aria-hidden>{cut ? " ⋯ → " : " → "}</span> : null}
          {p}
        </span>
      ))}
    </>
  );
}

/** a flat one-line schematic of the chain: kind marks (sliced icons for mechanics) joined by solid (explicit) or
 *  dashed (implied) rules */
export function Spine({ chain }: { chain: Chain }) {
  return (
    <span className="kc-spine" aria-hidden>
      {chain.steps.map((s, i) => (
        <span key={i} className="kc-spine-seg">
          {isMech(s.kind)
            ? <span className="kc-spine-mark mech"><Icon name={s.kind as Mech} size={17} /></span>
            : <i style={{ color: kindVar(s.kind) }}>{kindGlyph(s.kind)}</i>}
          {i < chain.links.length ? <b className={chain.links[i].causal === "explicit" ? "explicit" : "implied"} /> : null}
        </span>
      ))}
    </span>
  );
}

export function RatioBar({ r }: { r: number }) {
  return (
    <span className="kc-ratio" title={`${pct(r)} of the steps are stated outright in the text (the rest are implied)`}>
      <span className="kc-ratio-track"><span style={{ transform: `scaleX(${r})` }} /></span>
      <span className="mono">{pct(r)}</span>
    </span>
  );
}

/** mechanic badges: sliced icon + text label */
export function MechBadges({ chain, labels = true }: { chain: Chain; labels?: boolean }) {
  const ms = mechsOf(chain);
  if (!ms.length) return null;
  return (
    <span className="kc-mechs">
      {ms.map((m) => (
        <span key={m} className="kc-mech" title={m}>
          <Icon name={m} size={labels ? 18 : 16} />{labels ? <span>{m}</span> : null}
        </span>
      ))}
    </span>
  );
}

export function FigureStack({ figs, size = 30, max = 4 }: { figs: Fig[]; size?: number; max?: number }) {
  if (!figs.length) return null;
  return (
    <span className="kc-figstack" title={figs.map((f) => f.label).join(", ")}>
      {figs.slice(0, max).map((f) => <Medallion key={f.name} name={f.name} size={size} alt={f.label} />)}
    </span>
  );
}

export function FeaturedCard({ chain, on, bookName, link, onPick, compact }: {
  chain: Chain; on: boolean; bookName: (b: string) => string; link: string; onPick: () => void; compact?: boolean;
}) {
  const figs = useMemo(() => figuresOf(chain.steps), [chain]);
  return (
    <a className={`kc-feat plate bookplate sheen${on ? " on" : ""}`} href={link} onClick={pickHandler(onPick)}
      aria-current={on ? "true" : undefined}>
      <span className="kc-feat-top">
        <MechBadges chain={chain} labels={!compact} />
        <FigureStack figs={figs} size={compact ? 24 : 30} max={compact ? 3 : 4} />
      </span>
      <span className="kc-feat-title"><ChainTitle title={chain.title} compact /></span>
      <Spine chain={chain} />
      <span className="kc-feat-meta small muted">
        <span className="mono">{hops(chain.length)}</span>
        <span>·</span><span>{pct(chain.explicit_ratio)} explicit</span>
        {compact ? null : <><span>·</span><span>{chain.books.map(bookName).join(", ")}</span></>}
      </span>
    </a>
  );
}

// ── list with filters ───────────────────────────────────────────────────────────────────────────────────────
export function ChainList({ chains, selectedId, filters, setFilters, bookName, unit, compact, link, onPick }: {
  chains: Chain[]; selectedId?: string; filters: Filters; setFilters: (f: Filters) => void;
  bookName: (b: string) => string; unit: string; compact?: boolean;
  link: (id: string) => string; onPick: (id: string) => void;
}) {
  const maxLen = Math.max(1, ...chains.map((c) => c.length));
  const books = useMemo(() => [...new Set(chains.flatMap((c) => c.books))].sort((a, b) => Number(a) - Number(b) || a.localeCompare(b)), [chains]);
  const mechCount = useMemo(() => {
    const m: Record<string, number> = {};
    for (const c of chains) for (const k of mechsOf(c)) m[k] = (m[k] ?? 0) + 1;
    return m;
  }, [chains]);
  const shown = useMemo(() => applyFilters(chains, filters), [chains, filters]);
  const dirty = isDirty(filters);
  const toggle = (m: Mech) =>
    setFilters({ ...filters, mech: filters.mech.includes(m) ? filters.mech.filter((x) => x !== m) : [...filters.mech, m] });
  const lens = Array.from({ length: maxLen }, (_, i) => i + 1);

  return (
    <>
      {compact ? (
        <div className="kc-filters compact" role="group" aria-label="Filter chains">
          <div className="kc-mtogs" role="group" aria-label="Includes">
            {MECH.map((m) => (
              <button key={m} className="kc-mtog" aria-pressed={filters.mech.includes(m)} disabled={!mechCount[m]}
                onClick={() => toggle(m)} title={`${m}: ${mechCount[m] ?? 0} chains`} aria-label={`${m}, ${mechCount[m] ?? 0} chains`}>
                <span className="kc-mtog-top"><Icon name={m} size={17} /><b className="mono">{mechCount[m] ?? 0}</b></span>
                <span className="kc-mtog-lab">{m}</span>
              </button>
            ))}
          </div>
          <div className="kc-f-sel">
            <label>
              <span className="eyebrow">At least · steps</span>
              <select className="field" value={Math.min(filters.minLen, maxLen)} onChange={(e) => setFilters({ ...filters, minLen: Number(e.target.value) })}>
                {lens.map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            </label>
            <label>
              <span className="eyebrow">{unit}</span>
              <select className="field" value={filters.book} onChange={(e) => setFilters({ ...filters, book: e.target.value })}>
                <option value="">All</option>
                {books.map((b) => <option key={b} value={b}>{b}. {bookName(b)}</option>)}
              </select>
            </label>
            <label>
              <span className="eyebrow">Stated in the text</span>
              <select className="field" value={filters.minRatio} onChange={(e) => setFilters({ ...filters, minRatio: Number(e.target.value) })}>
                {RATIOS.map((v) => <option key={v} value={v}>{v === 0 ? "any" : v === 1 ? "100%" : `≥ ${pct(v)}`}</option>)}
              </select>
            </label>
          </div>
          <div className="kc-f-count small muted">
            <span aria-live="polite">{shown.length} of {chains.length} chains</span>
            {dirty ? <button className="kc-reset" onClick={() => setFilters(NO_FILTERS)}>Reset</button> : null}
          </div>
        </div>
      ) : (
        <div className="kc-filters">
          <div className="kc-f-row">
            <span className="eyebrow">Includes</span>
            <div className="kc-togs">
              {MECH.map((m) => (
                <button key={m} className="kc-tog" aria-pressed={filters.mech.includes(m)} disabled={!mechCount[m]}
                  onClick={() => toggle(m)} title={`${mechCount[m] ?? 0} chains`}>
                  <Icon name={m} size={19} />{m}
                  <span className="kc-tog-n">{mechCount[m] ?? 0}</span>
                </button>
              ))}
            </div>
          </div>
          <div className="kc-f-grid">
            <label className="kc-f-row">
              <span className="eyebrow">At least · steps <b className="mono">{Math.min(filters.minLen, maxLen)}</b></span>
              <input type="range" min={1} max={maxLen} value={Math.min(filters.minLen, maxLen)}
                onChange={(e) => setFilters({ ...filters, minLen: Number(e.target.value) })} />
            </label>
            <label className="kc-f-row">
              <span className="eyebrow">{unit}</span>
              <select className="field" value={filters.book} onChange={(e) => setFilters({ ...filters, book: e.target.value })}>
                <option value="">All</option>
                {books.map((b) => <option key={b} value={b}>{b}. {bookName(b)}</option>)}
              </select>
            </label>
          </div>
          <div className="kc-f-row">
            <span className="eyebrow">Stated in the text</span>
            <div className="seg" role="group" aria-label="How much is stated outright in the text">
              {RATIOS.map((v) => (
                <button key={v} className={filters.minRatio === v ? "on" : ""} aria-pressed={filters.minRatio === v}
                  onClick={() => setFilters({ ...filters, minRatio: v })}>{v === 0 ? "any" : v === 1 ? "100%" : `≥ ${pct(v)}`}</button>
              ))}
            </div>
          </div>
          <div className="row small muted" style={{ justifyContent: "space-between" }}>
            <span aria-live="polite">{shown.length} of {chains.length} chains</span>
            {dirty ? <button className="kc-reset" onClick={() => setFilters(NO_FILTERS)}>Reset filters</button> : null}
          </div>
        </div>
      )}
      <ol className="kc-list">
        {shown.map((c) => {
          const on = c.id === selectedId;
          return (
            <li key={c.id}>
              <a className={`kc-item${on ? " on" : ""}`} href={link(c.id)} onClick={pickHandler(() => onPick(c.id))}
                aria-current={on ? "true" : undefined} title={compact ? c.title : undefined}>
                <span className="kc-item-title"><ChainTitle title={c.title} compact={compact} /></span>
                <span className="kc-item-meta">
                  <span className="mono">{hops(c.length)}</span>
                  <RatioBar r={c.explicit_ratio} />
                  <MechBadges chain={c} labels={false} />
                  <span className="kc-item-books">{c.books.map(bookName).join(" · ")}</span>
                </span>
              </a>
            </li>
          );
        })}
        {!shown.length ? <li className="empty small" style={{ padding: "18px 4px" }}>No chain matches these filters.</li> : null}
      </ol>
    </>
  );
}
