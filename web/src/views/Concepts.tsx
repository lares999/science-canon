// Concept Evolution (/concepts/<hub>): one cross-text hub read across the Sacred Texts in canonical sequence (Vedic
// Saṃhitās → Upaniṣads → Rāmāyaṇa → Mahābhārata → Gītā → Yoga Sūtras → Devī Māhātmya → Aṣṭāvakra Gītā → Trika).
// Each attesting text is one plate: its entity, the verse the hub anchors it to (Sanskrit / public-domain English only
// where the pack carries them; epics are cited by address), its strongest ties there, and the curated doctrinal
// resonances that answer a verse in another column. A text reached only through such a resonance appears as an echo
// plate (dashed), never as if it named the concept. Everything comes from data/api-index.json through canon.js.
import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { Loading, LocusBadge, Pill } from "../components/Bits";
import { ShareActions } from "../components/ShareCard";
import { packAccent, type ConceptCard } from "../lib/bookplateCard";
import { loadCanon, localPath, type Canon, type ConceptResult } from "../lib/canon";
import { canonRank } from "../lib/concepts";
import { fmt, kindGlyph, kindNoun, kindVar, packColor, plainPred } from "../lib/format";
import { canonicalUrl, href, navigate, type Route } from "../lib/router";
import { FLAGSHIP_CONCEPTS } from "../lib/presets";
import { prefersReducedMotion, verseLines } from "./explorer/common";
import { Column, type Col } from "./concepts/Column";
import NotFoundPage from "../pages/NotFound";
import { titled, useTitle } from "../lib/title";
import "./concepts/concepts.css";

type PackRow = Canon["packs"][number];
interface Loaded { canon: Canon; hubIdx: number; slug: string; result: ConceptResult }

/** the hub a slug names: its id or slug (hubBySlug), else the best diacritic-insensitive hub match (sakti → Śakti) */
function resolveHub(c: Canon, slug: string): number {
  const i = c.hubBySlug(slug);
  if (i >= 0) return i;
  const q = slug.replace(/^canon:[a-z]+\//, "").replace(/[-_]+/g, " ");
  const hit = c.search(q, { kind: "hub", limit: 1 })[0];
  return hit ? c.hubIx.get(hit.id) ?? -1 : -1;
}

const packOfLocus = (c: Canon, locus: string): PackRow | undefined =>
  c.packs.find((p) => p.corpora.some((co) => co.id === locus.split(":")[0]));

export default function Concepts({ route }: { route: Extract<Route, { view: "concepts" }> }) {
  const want = route.hub || FLAGSHIP_CONCEPTS[0];
  const [state, setState] = useState<{ key: string; data?: Loaded; missing?: Canon; error?: string } | null>(null);
  useEffect(() => {
    let live = true;
    setState((s) => (s && s.key === want ? s : null));
    loadCanon()
      .then(async (canon) => {
        const i = resolveHub(canon, want);
        if (i < 0) return live && setState({ key: want, missing: canon });
        const id = canon.hubs[i].id;
        const slug = canon.hubSlug(id);
        if (route.hub && slug !== route.hub && live) navigate({ view: "concepts", hub: slug }, { replace: true }); // /concepts/sakti → /concepts/shakti
        const result = await canon.compareConcept(id);
        if (live) setState({ key: want, data: { canon, hubIdx: i, slug, result } });
      })
      .catch((e: unknown) => live && setState({ key: want, error: e instanceof Error ? e.message : String(e) }));
    return () => { live = false; };
  }, [want, route.hub]);

  if (state?.error) {
    return <div className="page cv"><p className="empty">Could not load the concept index ({state.error}).</p></div>;
  }
  if (state?.missing) return <NotFound canon={state.missing} slug={want} />;
  if (!state?.data) {
    return (
      <div className="page cv" aria-busy="true">
        <div className="skeleton" style={{ height: 14, width: 260, marginBottom: 22 }} />
        <div className="skeleton" style={{ height: 64, width: "min(560px, 80%)", marginBottom: 30 }} />
        <Loading h={420} label="Following it across the Sacred Texts…" />
      </div>
    );
  }
  return <Tapestry data={state.data} />;
}

function Tapestry({ data }: { data: Loaded }) {
  const { canon, result, slug } = data;
  const hub = result.hub;
  useTitle(titled(hub.label, "Concept Evolution"));
  // the hub's Devanāgarī headword: a form its member nodes carry that spells the label back, else the label's own
  // deterministic transliteration (api-index `dev`, never retyped); absent → not shown
  const dev = (canon.hubs[data.hubIdx] as { dev?: string | null } | undefined)?.dev ?? null;
  const cols = useMemo<Col[]>(() => buildColumns(canon, result), [canon, result]);
  const attested = cols.filter((c) => c.apps.length);
  const echoes = cols.length - attested.length;
  const verses = new Set(result.appearances.map((a) => a.locus).filter(Boolean)).size;
  const track = useRef<HTMLDivElement>(null);
  const [lit, setLit] = useState<string | null>(null);
  const [edge, setEdge] = useState({ start: true, end: false });

  const onScroll = () => {
    const el = track.current;
    if (!el) return;
    setEdge({ start: el.scrollLeft < 8, end: el.scrollLeft + el.clientWidth > el.scrollWidth - 8 });
  };
  useEffect(() => {
    onScroll();
    const el = track.current;
    if (!el) return;
    const ro = new ResizeObserver(onScroll);
    ro.observe(el);
    return () => ro.disconnect();
  }, [cols]);
  const step = (dir: 1 | -1) => {
    const el = track.current;
    const col = el?.querySelector<HTMLElement>(".cv-col");
    if (!el || !col) return;
    el.scrollBy({ left: dir * (col.offsetWidth + 18), behavior: prefersReducedMotion() ? "auto" : "smooth" });
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.target !== e.currentTarget) return;
    if (e.key === "ArrowRight") { e.preventDefault(); step(1); }
    else if (e.key === "ArrowLeft") { e.preventDefault(); step(-1); }
  };
  /** bring another column into view (a resonance's far end) and light it briefly */
  const goTo = (key: string) => {
    const el = track.current?.querySelector<HTMLElement>(`[data-col="${key}"]`);
    if (!el) return;
    el.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "nearest", inline: "center" });
    setLit(key);
    window.setTimeout(() => setLit((k) => (k === key ? null : k)), 1600);
  };

  const card = (): ConceptCard => ({
    // the card's eyebrow reads "Concept Evolution · <packTitle>": carry the hub's verification there
    type: "concept", hubId: hub.id, label: hub.label, dev, kind: hub.kind,
    packTitle: hub.status === "verified" ? "Identity verified" : hub.status === "review" ? "Under review" : "Cross-text hub",
    texts: attested.map((c) => ({ title: c.pack.title, slug: c.pack.slug, accent: packAccent(c.pack.slug), locus: c.apps[0]?.locus ?? null })),
    note: hub.note ?? hub.homonym_note ?? null,
  });

  return (
    <div className="page cv">
      <header className="cv-head">
        <div className="cv-head-main">
          <div className="eyebrow">Across the texts · {kindNoun(hub.kind)} · <span className={hub.status === "review" ? "cv-st-review" : "gilt"}>{hub.status === "verified" ? "the same in every text (verified)" : hub.status === "review" ? "under review" : hub.status}</span></div>
          <h1 className="display-1 cv-title">{hub.label}</h1>
          {dev ? <p className="deva cv-dev-title" lang="sa">{dev}</p> : null}
          <p className="cv-span">
            in <b>{attested.length}</b> Sacred Text{attested.length === 1 ? "" : "s"} · <b>{fmt(verses)}</b> key verse{verses === 1 ? "" : "s"}
            {result.resonances.length ? <> · <b>{result.resonances.length}</b> similar teaching{result.resonances.length === 1 ? "" : "s"}</> : null}
            {echoes ? <> · echoed in {echoes} more text{echoes === 1 ? "" : "s"}</> : null}
          </p>
          <p className="cv-how">Read left to right: each card is one Sacred Text, in traditional order, showing what {hub.label} is called
            there and the verse that names it. Use the arrows or swipe to move between texts.</p>
          {hub.note ? <p className="cv-note">{hub.note}</p> : null}
          {hub.homonym_note ? (
            <p className="cv-note cv-note-review"><Pill kind="review">under review</Pill> Same name, perhaps different figures: {hub.homonym_note}.</p>
          ) : null}
          {result.kept_apart.length ? (
            <p className="cv-note">
              <span className="eyebrow">Kept separate</span>{" "}
              {result.kept_apart.map((k, i) => (
                <span key={k.id}>{i ? " · " : ""}<a href={localPath(k.url)}>{k.label}</a> ({k.text}): {k.why}</span>
              ))}
            </p>
          ) : null}
        </div>
        <div className="cv-head-actions">
          <ShareActions what="concept" spec={card} url={canonicalUrl({ view: "concepts", hub: slug })} />
          <a className="btn" href={href({ view: "map", hub: hub.id })} title="See it on the home page map of what the texts share">✺ On the map</a>
          <a className="btn" href={href({ view: "paths", from: hub.id })}>Find its connections →</a>
        </div>
      </header>

      <Switcher canon={canon} current={hub.id} />

      <div className={`cv-stage${edge.start ? " at-start" : ""}${edge.end ? " at-end" : ""}`}>
        <button className="btn icon cv-nav prev" onClick={() => step(-1)} aria-label="Previous Sacred Text" disabled={edge.start}>←</button>
        <div ref={track} className="cv-track" role="list" tabIndex={0} onKeyDown={onKey} onScroll={onScroll}
          aria-label={`${hub.label} across the Sacred Texts, in canonical sequence (arrow keys move between texts)`}>
          {cols.map((c, i) => (
            <Column key={c.key} col={c} n={i + 1} canon={canon} concept={hub.label} lit={lit === c.key} onGo={goTo} verseLines={verseLines} />
          ))}
        </div>
        <button className="btn icon cv-nav next" onClick={() => step(1)} aria-label="Next Sacred Text" disabled={edge.end}>→</button>
      </div>

      {result.doctrinal_bridges.length ? <Doctrinal rows={result.doctrinal_bridges} /> : null}

      <footer className="cv-foot">
        <p>
          The cards follow the traditional order of the Sacred Texts. Each shows what this idea or figure is called in that text and the
          verse that names it. Sanskrit and public-domain English appear wherever the text may be reproduced; the two epics are cited by
          reference. <span className="cv-res-key">Similar teachings</span> are a scholar&rsquo;s reading that one verse answers another
          (still under review), kept separate from verses that are word-for-word the same. An <span className="cv-echo-key">echo</span> card
          is a text that does not name it but teaches something close.
        </p>
      </footer>
    </div>
  );
}

function buildColumns(canon: Canon, result: ConceptResult): Col[] {
  const by = new Map<string, Col>();
  const col = (p: PackRow): Col => {
    let c = by.get(p.id);
    if (!c) {
      c = { key: p.id, pack: p, apps: [], res: [] };
      by.set(p.id, c);
    }
    return c;
  };
  for (const a of result.appearances) {
    const p = a.text_id ? canon.packById.get(a.text_id) : undefined;
    if (p && a.entity) col(p).apps.push(a);
  }
  for (const r of result.resonances) {
    const pa = packOfLocus(canon, r.a.locus), pb = packOfLocus(canon, r.b.locus);
    if (pa) col(pa).res.push({ r, mine: r.a, other: r.b, otherKey: pb?.id ?? null, otherTitle: pb?.title ?? r.b.text ?? "" });
    if (pb) col(pb).res.push({ r, mine: r.b, other: r.a, otherKey: pa?.id ?? null, otherTitle: pa?.title ?? r.a.text ?? "" });
  }
  return [...by.values()].sort((x, y) => canonRank(x.pack.id) - canonRank(y.pack.id));
}

/** flagship concepts, each with the number of Sacred Texts it spans (hidden when the hub is not compiled) */
function Switcher({ canon, current }: { canon: Canon; current: string }) {
  const items = FLAGSHIP_CONCEPTS.map((s) => canon.hubBySlug(s)).filter((i) => i >= 0).map((i) => canon.hubs[i]);
  if (!items.length) return null;
  return (
    <nav className="cv-switch" aria-label="Other ideas to follow across the texts">
      {items.map((h) => (
        <a key={h.id} href={href({ view: "concepts", hub: canon.hubSlug(h.id) })} className={h.id === current ? "on" : ""}
          aria-current={h.id === current ? "page" : undefined}>
          <span className="cv-switch-g" style={{ color: kindVar(h.kind) }} aria-hidden>{kindGlyph(h.kind)}</span>
          {h.label}<span className="cv-switch-n">{h.packs}</span>
        </a>
      ))}
    </nav>
  );
}

function Doctrinal({ rows }: { rows: Record<string, unknown>[] }) {
  return (
    <section className="cv-doc" aria-labelledby="cv-doc-h">
      <div className="eyebrow" id="cv-doc-h">Related teachings and texts</div>
      <ul>
        {rows.slice(0, 10).map((b, i) => {
          const other = String(b.other ?? "");
          const isVerse = /^[a-z][a-z0-9-]*:[^/]+$/.test(other);
          return (
            <li key={i} className={b.status === "review" ? "rv" : ""}>
              <span className="cv-doc-p">{plainPred(String(b.predicate ?? ""))}</span>
              {isVerse ? <LocusBadge locus={other} /> : <a href={localPath(String(b.url ?? ""))}>{String(b.other_label ?? other)}</a>}
              <span className="small muted">{String(b.text ?? "")}</span>
              {b.why ? <p>{String(b.why)}</p> : null}
              {b.quote ? <p className="iast" lang="sa-Latn">“{String(b.quote)}”</p> : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function NotFound({ canon, slug }: { canon: Canon; slug: string }) {
  const near = canon.search(slug.replace(/[-_]+/g, " "), { limit: 6 }).filter((h) => h.type === "hub" || h.type === "entity").slice(0, 6);
  const flags = FLAGSHIP_CONCEPTS.map((s) => canon.hubBySlug(s)).filter((i) => i >= 0).map((i) => canon.hubs[i]);
  return (
    <NotFoundPage path={location.pathname} eyebrow="Across the texts · 404" docTitle="Not found"
      title={<>Nothing shared across the texts is called “{slug}”.</>}
      lede="This page follows one idea or figure through every Sacred Text that names it, and none goes by this name. Perhaps one of these:"
      suggestions={near.map((h) => ({
        label: h.label,
        href: h.type === "hub" ? href({ view: "concepts", hub: canon.hubSlug(h.id) }) : localPath(h.url),
        meta: h.type === "hub" ? `${(h.texts ?? []).length} texts` : h.text,
      }))}>
      <nav className="cv-switch nf-flags" aria-label="Ideas to follow across the texts">
        {flags.map((h) => (
          <a key={h.id} href={href({ view: "concepts", hub: canon.hubSlug(h.id) })} style={{ "--pk": packColor("vedas") } as CSSProperties}>
            {h.label}<span className="cv-switch-n">{h.packs}</span>
          </a>
        ))}
      </nav>
    </NotFoundPage>
  );
}
