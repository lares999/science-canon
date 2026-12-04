// Right-hand editorial provenance drawer: edges, entities, verses, hubs.
import { useEffect, useState } from "react";
import {
  entityTable, frameAt, loadBooks, loadGloss, loadHubs, loadProv, loadText, packOfId, packOfLocus, packs, unitOf,
} from "../lib/data";
import { fmt, kindGlyph, kindNoun, kindVar, layerOf, packColor, plainLayer, plainPred } from "../lib/format";

/** a verse's links read from the verse: its speaker link is "spoken by" */
const versePred = (p: string) => (p === "SPOKE" ? "spoken by" : plainPred(p));
const capFirst = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
import { conceptRoute, multiText } from "../lib/concepts";
import { href, navigate } from "../lib/router";
import { readRoute } from "../lib/data";
import { useUI, type DrawerState } from "../lib/store";
import type { FrameRow, GlossSection, Hub, PackIndexEntry, Passage, ProvRecord } from "../lib/types";
import { EntityChip, LocusBadge, Pill } from "./Bits";
import { CrossText } from "./CrossText";

export const drawerTitle = (d: DrawerState) =>
  d.type === "edge" ? "A link and its verse" : d.type === "node" ? "About" : d.type === "hub" ? "Shared across texts" : "Verse";

/** The provenance panels themselves – shared by the slide-over Drawer and the docked StudyInspector. */
export function DrawerBody({ d, bare = false }: { d: DrawerState; /** host supplies its own navigation actions */ bare?: boolean }) {
  return (
    <>
      {d.type === "edge" && <EdgePanel d={d} />}
      {d.type === "node" && <NodePanel d={d} bare={bare} />}
      {d.type === "locus" && <LocusPanel locus={d.locus} />}
      {d.type === "hub" && <HubPanel id={d.id} />}
    </>
  );
}

export function Drawer() {
  const { drawer, closeDrawer } = useUI();
  if (!drawer) return null;
  return (
    <>
      <div className="drawer-scrim" onClick={closeDrawer} />
      <aside className="drawer" role="dialog" aria-label="Provenance">
        <div className="drawer-hd">
          <span className="eyebrow">{drawerTitle(drawer)}</span>
          <button className="btn icon" onClick={closeDrawer} aria-label="Close">✕</button>
        </div>
        <div className="drawer-bd">
          <DrawerBody d={drawer} />
        </div>
      </aside>
    </>
  );
}

function useLabel(slug: string) {
  const [lab, setLab] = useState<(x: string) => string>(() => (x: string) => x);
  useEffect(() => {
    entityTable(slug).then((t) => setLab(() => (x: string) => (x.includes("/") ? t.label(x) : x)));
  }, [slug]);
  return lab;
}

function FrameLine({ slug, locus }: { slug: string; locus: string }) {
  const [f, setF] = useState<FrameRow | null | undefined>(undefined);
  useEffect(() => {
    frameAt(slug, locus).then(setF);
  }, [slug, locus]);
  if (!f) return null;
  const [, , sp, raw, ad, , narr] = f;
  return (
    <div className="stack" style={{ gap: 6 }}>
      <div className="eyebrow">{ad ? "Who speaks, to whom" : "Who speaks"}</div>
      <div className="frame-line">
        <span className="serif">{sp ?? raw ?? "narration"}</span>
        {ad ? <><span className="arrow">→</span><span className="serif">{ad}</span></> : null}
        {narr ? <span className="muted small">· as told by {narr}</span> : null}
      </div>
    </div>
  );
}

function EdgePanel({ d }: { d: Extract<DrawerState, { type: "edge" }> }) {
  const [rec, setRec] = useState<ProvRecord | null | undefined>(undefined);
  const lab = useLabel(d.slug);
  useEffect(() => {
    setRec(undefined);
    loadProv(d.slug, d.s, d.p, d.t).then(setRec);
  }, [d.slug, d.s, d.p, d.t]);
  const layer = rec?.layer ?? layerOf(d.p);
  return (
    <>
      <div className="row">
        <Pill kind={layer === "structural" ? "structural" : "causal"}>{plainLayer(layer)}</Pill>
        {rec?.status === "review" ? <Pill kind="review">under review</Pill> : null}
        {rec?.causal ? <Pill kind={rec.causal}>{rec.causal === "explicit" ? "stated in the text" : rec.causal}</Pill> : null}
        {rec?.basis ? <Pill>source: {rec.basis}</Pill> : null}
        {rec?.conf != null ? <Pill>confidence {Math.round(rec.conf * 100)}%</Pill> : null}
      </div>
      <h3 className="display-3">
        <span>{lab(d.s)}</span> <span className="muted" style={{ fontStyle: "italic", fontWeight: 500 }}>{plainPred(d.p)}</span> <span>{lab(d.t)}</span>
      </h3>
      {rec?.why ? <p className="lede" style={{ fontSize: 15 }}>{rec.why}</p> : null}
      {rec === undefined ? <div className="skeleton" style={{ height: 80 }} /> : null}
      {rec === null ? <div className="empty">No verse is recorded for this link yet.</div> : null}
      {rec?.prov.map((p, i) => (
        <div key={i} className="stack" style={{ gap: 8 }}>
          <div className="row">{p.locus ? <LocusBadge locus={p.locus} to={p.to} /> : null}
            {p.by ? <span className="mono muted">found by {p.by.replace(/^agent:/, "")}{p.run ? ` · ${p.run}` : ""}</span> : null}</div>
          {p.quote ? <blockquote className="quote">{p.quote}</blockquote> : null}
          {p.cite ? <div className="small muted">{p.cite}</div> : null}
        </div>
      ))}
      {rec?.prov[0]?.locus ? <FrameLine slug={d.slug} locus={rec.prov[0].locus} /> : null}
      <div className="row" style={{ marginTop: 6 }}>
        {[d.s, d.t].filter((x) => x.includes("/")).map((x) => (
          <button key={x} className="btn" onClick={() => navigate({ view: "explore", slug: d.slug, focus: x })}>Open {lab(x)}</button>
        ))}
        {rec?.prov[0]?.locus ? (
          <button className="btn gilt" onClick={() => navigate(readRoute(d.slug, rec.prov[0].locus!))}>
            Read chapter
          </button>
        ) : null}
      </div>
    </>
  );
}

function NodePanel({ d, bare = false }: { d: Extract<DrawerState, { type: "node" }>; bare?: boolean }) {
  const [row, setRow] = useState<(string | number | null)[] | null>(null);
  const [hubs, setHubs] = useState<Hub[]>([]);
  useEffect(() => {
    entityTable(d.slug).then((t) => {
      const i = t.byId.get(d.id);
      setRow(i === undefined ? null : t.rows[i]);
    });
    loadHubs().then((hs) => setHubs(hs.filter((h) => h.members.some((m) => m.id === d.id))));
  }, [d.slug, d.id]);
  if (!row) return <div className="skeleton" style={{ height: 120 }} />;
  const [, label, kind, cls, degree, , first] = row as [string, string, string, string | null, number, number, string | null];
  return (
    <>
      <div className="row"><span style={{ color: kindVar(kind), fontSize: 18 }}>{kindGlyph(kind)}</span>
        <span className="eyebrow">{capFirst(kindNoun(kind, cls))}</span></div>
      <h3 className="display-2">{label}</h3>
      <CrossText entity={d.id} />
      <dl className="kv"><dt>Verse-cited links</dt><dd>{fmt(degree)}</dd>
        {first ? <><dt>First named at</dt><dd><LocusBadge locus={first} /></dd></> : null}
        <dt>Reference id</dt><dd className="mono">{d.id}</dd></dl>
      {hubs.length ? (
        <div className="row">
          {hubs.map((h) => (
            <button key={h.id} className="btn" onClick={() => navigate({ view: "map", hub: h.id })}
              title={`${h.label} across ${new Set(h.members.map((m) => m.pack)).size} Sacred Texts, on the home page map`}>
              ✺ {h.label} across the texts
            </button>
          ))}
        </div>
      ) : null}
      {bare ? null : <div className="row">
        <button className="btn gilt" onClick={() => navigate({ view: "explore", slug: d.slug, focus: d.id })}>See all links</button>
        {first ? <button className="btn" onClick={() => navigate(readRoute(d.slug, first))}>Read where first named</button> : null}
      </div>}
    </>
  );
}

function LocusPanel({ locus }: { locus: string }) {
  const [pack, setPack] = useState<PackIndexEntry | null>(null);
  const [passage, setPassage] = useState<Passage | null>(null);
  const [gloss, setGloss] = useState<GlossSection | null>(null);
  const [lab, setLab] = useState<(i: number) => string>(() => (i: number) => String(i));
  useEffect(() => {
    setPassage(null);
    setGloss(null);
    packOfLocus(locus).then(async (p) => {
      setPack(p);
      if (!p) return;
      const unit = unitOf(locus);
      const corpus = locus.split(":")[0];
      loadText(p.slug, corpus, unit).then((sh) => setPassage(sh[locus.replace(/[a-f]+$/, "")] ?? null)).catch(() => {});
      entityTable(p.slug).then((t) => setLab(() => (i: number) => t.label(i)));
      loadBooks(p.slug).then((b) => {
        const book = b.books.find((x) => (x.corpus ?? b.corpus) === corpus && x.gloss[unit]);
        const g = book?.gloss[unit]?.[0];
        if (g) loadGloss(p.slug, g).then(setGloss).catch(() => {});
      });
    });
  }, [locus]);
  return (
    <>
      <div className="row"><LocusBadge locus={locus} onClick={() => {}} />
        {pack ? <span className="row small muted"><span className="dot" style={{ background: packColor(pack.slug) }} />{pack.title.en}</span> : null}</div>
      <CrossText locus={locus} />
      {passage?.dev ? <p className="deva" style={{ margin: 0 }}>{passage.dev}</p> : null}
      {passage?.sa ? <p className="iast" style={{ margin: 0, fontSize: 16 }}>{passage.sa}</p> : null}
      {passage?.en ? <p className="lede">{passage.en}</p> : null}
      {!passage && pack && !pack.has_passages ? (
        <p className="small muted">The Sanskrit of this edition isn’t shown here for copyright reasons. Below is the public-domain English translation of the section this verse belongs to.</p>
      ) : null}
      {pack ? <FrameLine slug={pack.slug} locus={locus} /> : null}
      {passage?.links?.length && pack ? (
        <div className="stack" style={{ gap: 8 }}>
          <div className="eyebrow">Who and what this verse names</div>
          <div className="row">{passage.links.slice(0, 24).map(([p, i, rv], k) => (
            <span key={k} className="row" style={{ gap: 4 }}>
              <span className="small muted">{versePred(p)}</span>
              <EntityChip slug={pack.slug} id={String(i)} label={lab(i)} kind="concept" onClick={() =>
                entityTable(pack.slug).then((t) => navigate({ view: "explore", slug: pack.slug, focus: t.rows[i][0] }))} />
              {rv ? <Pill kind="review">under review</Pill> : null}
            </span>
          ))}</div>
        </div>
      ) : null}
      {gloss ? (
        <div className="stack" style={{ gap: 8 }}>
          <div className="eyebrow">English translation (public domain) · {gloss.src === "src:kmg-en" ? "K.M. Ganguli" : "M.N. Dutt"} · {gloss.title}</div>
          <p className="serif" style={{ margin: 0, color: "var(--text-2)", fontSize: 14.5, lineHeight: 1.65, whiteSpace: "pre-line" }}>
            {gloss.text.slice(0, 1400)}{gloss.text.length > 1400 ? " …" : ""}
          </p>
          {gloss.quality === "ocr" ? <span className="small muted">Scanned text, not yet corrected.</span> : null}
        </div>
      ) : null}
      {pack ? <button className="btn gilt" style={{ alignSelf: "flex-start" }} onClick={() => navigate({ view: "explore", slug: pack.slug, read: unitOf(locus), locus })}>Read it in its chapter</button> : null}
    </>
  );
}

function HubPanel({ id }: { id: string }) {
  const { closeDrawer } = useUI();
  const [hub, setHub] = useState<Hub | null>(null);
  const [hubs, setHubs] = useState<Hub[]>([]);
  const [all, setAll] = useState<PackIndexEntry[]>([]);
  const [labels, setLabels] = useState<Record<string, string>>({});
  useEffect(() => {
    loadHubs().then((hs) => { setHubs(hs); setHub(hs.find((h) => h.id === id) ?? null); });
    packs().then(setAll);
  }, [id]);
  useEffect(() => {
    if (!hub) return;
    Promise.all(hub.members.map(async (m) => {
      const p = await packOfId(m.id);
      return p ? [m.id, (await entityTable(p.slug)).label(m.id)] as const : [m.id, m.id] as const;
    })).then((xs) => setLabels(Object.fromEntries(xs)));
  }, [hub]);
  if (!hub) return <div className="skeleton" style={{ height: 120 }} />;
  return (
    <>
      <div className="eyebrow">Shared {kindNoun(hub.kind)} · {hub.origin === "curated" ? "checked by hand" : hub.origin === "auto-epics" ? "in both epics" : "named in several Sacred Texts"}</div>
      <h3 className="display-2">{hub.label}</h3>
      <div className="stack">
        {hub.members.map((m) => {
          const p = all.find((x) => x.id === m.pack);
          if (!p) return null;
          return (
            <div key={m.id} className="stack" style={{ gap: 4, borderBottom: "1px solid var(--line)", paddingBottom: 10 }}>
              <div className="row" style={{ justifyContent: "space-between" }}>
                <span className="row"><span className="dot" style={{ background: packColor(p.slug) }} /><span className="serif">{p.title.en}</span>
                  {m.status === "approved" ? <Pill kind="bridge">verified</Pill> : m.status === "review" ? <Pill kind="review">under review</Pill> : null}</span>
                <span className="row">
                  <EntityChip slug={p.slug} id={m.id} label={labels[m.id] ?? m.id} kind={hub.kind} />
                  {m.locus ? <LocusBadge locus={m.locus} /> : null}
                </span>
              </div>
            </div>
          );
        })}
      </div>
      {hub.members[0]?.why ? <p className="small muted" style={{ margin: 0 }}>{hub.members[0].why}</p> : null}
      {multiText(hub) ? (
        <a className="btn gilt" style={{ alignSelf: "flex-start" }} href={href(conceptRoute(hub.id, hubs))} onClick={closeDrawer}>
          See it across the texts →
        </a>
      ) : null}
    </>
  );
}
