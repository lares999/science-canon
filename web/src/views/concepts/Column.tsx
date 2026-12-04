// One Sacred Text's plate on the Concept Evolution tapestry: the hub's entity there, the verse it is anchored to, its
// strongest ties in that text, and the curated doctrinal resonances that reach another column.
import { useEffect, useState, type CSSProperties } from "react";
import { LocusBadge, Pill } from "../../components/Bits";
import { englishBy, type EnglishBy } from "../../lib/attribution";
import { localPath, type Canon, type ConceptResult, type Resonance } from "../../lib/canon";
import { loadManifest, loadText, unitOf } from "../../lib/data";
import { kindGlyph, kindVar, packColor } from "../../lib/format";

type PackRow = Canon["packs"][number];
type Appearance = ConceptResult["appearances"][number];
type Side = Resonance["a"];
export interface ColRes { r: Resonance; mine: Side; other: Side; otherKey: string | null; otherTitle: string }
export interface Col { key: string; pack: PackRow; apps: Appearance[]; res: ColRes[] }

/** why a text shows no Sanskrit (its edition is cited by verse address only) */
const ADDRESS_ONLY: Record<string, string> = {
  mbh: "The Sanskrit of this edition (BORI Critical Edition) is under copyright, so this verse is cited by its reference.",
  ram: "The Sanskrit of this edition is not licensed for reuse, so this verse is cited by its reference.",
  veda: "The Sanskrit for this verse could not be matched safely to its source yet, so it is cited by its reference.",
  trika: "The Sanskrit for this verse could not be matched safely to its source yet, so it is cited by its reference.",
};
/** packs whose public-domain English is a section-aligned gloss (Ganguli, Dutt) */
const SECTION_GLOSS = new Set(["mbh", "ram"]);
const pad2 = (n: number) => String(n).padStart(2, "0");

export function Column({ col, n, canon, concept, lit, onGo, verseLines }: {
  col: Col; n: number; canon: Canon; concept: string; lit: boolean; onGo: (key: string) => void; verseLines: (s: string) => string;
}) {
  const { pack, apps, res } = col;
  const echo = apps.length === 0;
  return (
    <article className={`cv-col${echo ? " echo" : ""}${lit ? " lit" : ""}`} data-col={col.key} role="listitem"
      style={{ "--pk": packColor(pack.slug) } as CSSProperties} aria-label={`${pack.title}${echo ? " (echo)" : ""}`}>
      <span className="cv-node" aria-hidden />
      <header className="cv-col-hd">
        <span className="cv-col-n num">{pad2(n)}</span>
        <div className="cv-col-t">
          <span className="cv-col-text">{pack.title}</span>
          <span className="cv-col-sub">{echo ? "echo · a similar teaching" : `${apps.length === 1 ? "named once" : `${apps.length} names`} · ${apps[0]?.status === "approved" ? "verified" : apps[0]?.status === "review" ? "under review" : apps[0]?.status === "auto" ? "matched by name" : apps[0]?.status ?? ""}`}</span>
        </div>
      </header>

      {apps.map((a) => <AppearanceView key={a.entity.id} a={a} pack={pack} canon={canon} verseLines={verseLines} />)}

      {echo ? (
        <p className="cv-echo-note">This text does not name {concept}, but one of its verses teaches something close.</p>
      ) : null}

      {res.length ? (
        <section className="cv-res" aria-label="Similar teachings">
          <div className="cv-sec">Similar teachings · {res.length}</div>
          <ul>
            {res.map((x, i) => (
              <li key={i} className="cv-res-item">
                <button className="cv-res-go" onClick={() => x.otherKey && onGo(x.otherKey)} disabled={!x.otherKey}
                  title={x.otherKey ? `Go to ${x.otherTitle}` : undefined}>
                  <span className="cv-res-dir" aria-hidden>↔</span>
                  <span className="cv-res-other">{x.other.label}</span>
                  <span className="cv-res-text">{x.otherTitle}</span>
                </button>
                <div className="cv-res-loci">
                  <LocusBadge locus={x.mine.locus} to={x.mine.to ?? undefined} />
                  <span className="cv-res-sep" aria-hidden>↔</span>
                  <LocusBadge locus={x.other.locus} to={x.other.to ?? undefined} />
                </div>
                {Object.entries(x.r.quotes).map(([l, q]) => (
                  <p key={l} className="cv-res-q"><span className="iast" lang="sa-Latn">“{q}”</span> <span className="mono">{l}</span></p>
                ))}
                {x.r.why ? <p className="cv-res-why">{x.r.why}</p> : null}
                <a className="cv-link" href={localPath(x.mine.url)}>Read {x.mine.locus} →</a>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </article>
  );
}

/** who a verse's English is by: the gloss source in the verse's text shard, named through the pack manifest (both
 *  lazy and cached; nothing is shown until it is known, so a study rendering is never mislabelled) */
function useEnglishBy(slug: string, locus: string | null, on: boolean): EnglishBy | null {
  const [by, setBy] = useState<{ key: string; by: EnglishBy | null } | null>(null);
  const key = on && locus ? `${slug}|${locus}` : null;
  useEffect(() => {
    if (!key || !locus) return;
    let live = true;
    Promise.all([loadManifest(slug), loadText(slug, locus.split(":")[0], unitOf(locus))])
      .then(([m, t]) => { if (live) setBy({ key, by: englishBy(t[locus]?.gloss, m.sources) }); })
      .catch(() => { if (live) setBy({ key, by: null }); });
    return () => { live = false; };
  }, [key, slug, locus]);
  return by?.key === key ? by.by : null;
}

function AppearanceView({ a, pack, canon, verseLines }: { a: Appearance; pack: PackRow; canon: Canon; verseLines: (s: string) => string }) {
  const st = a.status === "approved" ? "verified" : a.status;
  const by = useEnglishBy(pack.slug, a.locus, !!a.verse?.english);
  return (
    <section className="cv-app">
      <div className="cv-ent">
        <span className="cv-ent-g" style={{ color: kindVar(a.entity.kind) }} aria-hidden>{kindGlyph(a.entity.kind)}</span>
        <a className="cv-ent-l" href={localPath(a.entity.url)} title={`${a.entity.label} in the ${pack.title}`}>{a.entity.label}</a>
        <Pill>{a.entity.kind}</Pill>
        {st === "review" ? <Pill kind="review">under review</Pill> : st === "verified" ? <Pill kind="bridge">verified</Pill> : <Pill>{st === "auto" ? "matched by name" : st}</Pill>}
      </div>
      {a.split_note ? <p className="cv-split">{a.split_note}</p> : null}

      {a.locus ? (
        <div className="cv-verse">
          <div className="cv-verse-hd">
            <LocusBadge locus={a.locus} />
            {a.verse_label ? <span className="cv-verse-lab">{a.verse_label}</span> : null}
          </div>
          {a.verse?.devanagari ? <p className="deva cv-dev" lang="sa">{verseLines(a.verse.devanagari)}</p> : null}
          {a.verse?.iast ? <p className="iast cv-iast" lang="sa-Latn">{verseLines(a.verse.iast)}</p> : null}
          {a.verse?.english ? (
            <p className="cv-en" lang="en">{a.verse.english}
              {by ? <span className={`cv-en-by${by.study ? " study" : ""}`} title={by.title}>{by.label}</span> : null}</p>
          ) : null}
          {!a.verse ? (
            <>
              <p className="cv-addr">{ADDRESS_ONLY[pack.id] ?? "This verse is cited by its address."}</p>
              {SECTION_GLOSS.has(pack.id) ? <EnglishPeek canon={canon} locus={a.locus} /> : null}
            </>
          ) : null}
          {a.verse_url ? <a className="btn cv-read" href={localPath(a.verse_url)}>Read it in its chapter →</a> : null}
        </div>
      ) : null}

      {a.connections.length ? (
        <div className="cv-ties">
          <div className="cv-sec">Strongest ties in this text</div>
          <ul>
            {a.connections.map((t, i) => (
              <li key={i} className={t.review ? "rv" : ""}>
                <span>{tieText(canon, a.entity.id, t)}</span>
                {t.locus ? <LocusBadge locus={t.locus} /> : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

/** a tie as a reader says it: co-citation and co-occurrence name the other figure, the rest keep the statement */
function tieText(canon: Canon, me: string, t: Appearance["connections"][number]): string {
  const other = canon.label(t.subject === me ? t.object : t.subject);
  if (t.predicate === "CO_CITED") return `named with ${other} in one verse`;
  if (t.predicate === "CO_OCCURS_WITH") return `appears with ${other}`;
  return t.statement;
}

/** the epics' public-domain English (Ganguli, Dutt) is aligned by section, not by verse: fetched on request */
function EnglishPeek({ canon, locus }: { canon: Canon; locus: string }) {
  const [st, setSt] = useState<{ busy?: boolean; text?: string; by?: string; section?: string; none?: boolean } | null>(null);
  if (st?.text) {
    return (
      <div className="cv-peek">
        <p className="cv-en cv-en-sec">{st.text}</p>
        <span className="cv-en-by">{st.by}{st.section ? ` · ${st.section}` : ""} · public domain · translation of the whole section</span>
      </div>
    );
  }
  if (st?.none) return <p className="cv-addr small">No public-domain English is available for this section.</p>;
  return (
    <button className="cv-link cv-peek-btn" disabled={st?.busy} onClick={() => {
      setSt({ busy: true });
      canon.getVerse(locus).then((v) => {
        const e = v.english as { excerpt?: string; text?: string; translator?: string; section?: string } | null;
        setSt(e && (e.excerpt || e.text) ? { text: e.excerpt ?? e.text, by: e.translator, section: e.section } : { none: true });
      }).catch(() => setSt({ none: true }));
    }}>{st?.busy ? "Loading the English…" : "Show the English for this section ↓"}</button>
  );
}
