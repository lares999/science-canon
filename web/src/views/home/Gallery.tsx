// "The N Sacred Texts": a gallery of illustrated bookplates, three across (3 × 3 for the nine texts; 2 across on
// tablets, 1 on phones). Each plate: the copperplate art (or the engraved title plate), the title in English,
// Devanāgarī and IAST, the thesis and the live counts – all from index.json – and a link into that Sacred Text.
import type { CSSProperties } from "react";
import { PackArt } from "../../components/Asset";
import { fmt, orderPacks, PACK_ORDER, packColor } from "../../lib/format";
import { Reveal } from "../../lib/motion";
import { href } from "../../lib/router";
import type { PackIndexEntry, SiteIndex } from "../../lib/types";
import { spellCap } from "./words";

/** id="sacred-texts": an in-page anchor for the library */
export default function Gallery({ idx }: { idx: SiteIndex | null }) {
  const packs = idx ? orderPacks(idx.packs) : [];
  return (
    <section className="sg" id="sacred-texts" aria-labelledby="sg-title">
      <header className="hm-head">
        <Reveal className="eyebrow">The library</Reveal>
        <Reveal as="h2" id="sg-title" className="display-2" delay={1}>
          {idx ? `The ${spellCap(idx.packs.length)} Sacred Texts` : "The Sacred Texts"}
        </Reveal>
        <Reveal as="p" className="lede" delay={2}>
          Open any text to read it chapter by chapter, see who speaks and acts where, and follow its people and ideas through a
          map where every link names its verse.
        </Reveal>
      </header>
      <ul className="sg-grid">
        {packs.length
          ? packs.map((p, i) => <Plate key={p.slug} p={p} i={i} />)
          : Array.from({ length: PACK_ORDER.length }, (_, i) => <li key={i} className="sg-card sg-card-sk"><span className="skeleton" /></li>)}
      </ul>
    </section>
  );
}

function Plate({ p, i }: { p: PackIndexEntry; i: number }) {
  const c = p.counts;
  const figs: [number | undefined, string][] = [[c.spine_verses, "verses"], [c.entities, "people & ideas"], [c.edges, "links"]];
  return (
    <Reveal as="li" className="sg-item" delay={1 + (i % 3)} style={{ "--pk": packColor(p.slug) } as CSSProperties}>
      <a className="sg-card" href={href({ view: "explore", slug: p.slug })} aria-label={`Read and explore the ${p.title.en}`}>
        <span className="sg-art" aria-hidden>
          <PackArt p={p} sizes="(max-width: 700px) 92vw, (max-width: 1100px) 46vw, 560px" />
        </span>
        <span className="sg-body">
          <span className="sg-rule" aria-hidden />
          {p.title.sa ? <span className="sg-deva" lang="sa">{p.title.sa}</span> : null}
          <span className="sg-title">{p.title.en}</span>
          {p.title.iast ? <span className="sg-iast" lang="sa-Latn">{p.title.iast}</span> : null}
          <span className="sg-thesis">{p.thesis}</span>
          <span className="sg-counts">
            {figs.filter(([n]) => n !== undefined).map(([n, l]) => (
              <span key={l} className="sg-count"><b className="num">{fmt(n)}</b> {l}</span>
            ))}
          </span>
          <span className="sg-go">Read &amp; explore <span aria-hidden>→</span></span>
        </span>
      </a>
    </Reveal>
  );
}
