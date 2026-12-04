// Level 0 – the canon: one illustrated bookplate per Sacred Text (copperplate art or engraved title plate, gilt
// rule, ledger from the index), each opening its pack; a 3 × 3 shelf for the nine. Plates glide in with a stagger;
// the engraving drifts with the pointer (rAF, transform only) and a gilt sheen crosses the plate on hover.
// Reduced motion: everything is simply shown.
import { useEffect, useRef, type PointerEvent } from "react";
import { PackArt } from "../../components/Asset";
import { loadIndex } from "../../lib/data";
import { fmt, orderPacks, PACK_ORDER } from "../../lib/format";
import { spellCap } from "../home/words";
import { DrawRule, Reveal, reducedMotion } from "../../lib/motion";
import { href } from "../../lib/router";
import type { PackIndexEntry } from "../../lib/types";
import { ExBar, Failure, pkStyle, roman, traditionLabel, useHighlight, useLoad } from "./common";

export default function Canon() {
  const idx = useLoad("index", loadIndex);
  const hl = useHighlight();
  const packs = idx.data ? orderPacks(idx.data.packs) : [];
  const br = idx.data?.bridges;
  return (
    <div className="page ex ex-canonpage">
      <ExBar crumbs={[{ label: "All texts" }]} level="Canon" />
      <header className="ex-hero">
        <Reveal className="eyebrow">{packs.length ? `${spellCap(packs.length)} Sacred Texts` : "The Sacred Texts"}</Reveal>
        <Reveal delay={1}><h1 className="display-1">Choose a text to read and explore</h1></Reveal>
        <Reveal delay={2}>
          <p className="lede">
            Each text opens with its chapters to read (the Sanskrit, with English wherever a translation exists), a map of its people
            and ideas, and the links that tie it to the other texts. Every link names the verse it comes from.
          </p>
        </Reveal>
      </header>
      {idx.error ? <Failure what="the site index" error={idx.error} /> : null}
      {idx.loading ? (
        <div className="ex-plates">{Array.from({ length: PACK_ORDER.length }, (_, i) => <div key={i} className="skeleton ex-plate-skel" />)}</div>
      ) : null}
      {packs.length ? (
        <div className="ex-plates">
          {packs.map((p, i) => <Bookplate key={p.slug} p={p} n={i + 1} lit={hl.pack(p.id, p.corpora.map((c) => c.id))} />)}
        </div>
      ) : null}
      {br ? (
        <Reveal as="p" className="ex-colophon">
<span className="num">{fmt(br.hubs_multi_pack)}</span> ideas, figures and places appear in more than one text, and{" "}
          <span className="num">{fmt(br.textual_links)}</span> verses echo one another across them.{" "}
          <a className="gilt" href={href({ view: "map" })}>See what the texts share →</a>
        </Reveal>
      ) : null}
    </div>
  );
}

function Bookplate({ p, n, lit }: { p: PackIndexEntry; n: number; lit: boolean }) {
  const art = useRef<HTMLDivElement>(null);
  const raf = useRef(0);
  useEffect(() => () => cancelAnimationFrame(raf.current), []);
  // hover parallax: the engraving drifts against the pointer (rAF-throttled, transform only, fine pointers only)
  const onMove = (e: PointerEvent<HTMLElement>) => {
    if (e.pointerType !== "mouse" || reducedMotion()) return;
    const r = e.currentTarget.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width - 0.5;
    const y = (e.clientY - r.top) / r.height - 0.5;
    cancelAnimationFrame(raf.current);
    raf.current = requestAnimationFrame(() => {
      if (art.current) art.current.style.transform = `translate3d(${(-x * 16).toFixed(1)}px, ${(-y * 12).toFixed(1)}px, 0) scale(1.075)`;
    });
  };
  const onLeave = () => {
    cancelAnimationFrame(raf.current);
    if (art.current) art.current.style.transform = "";
  };
  return (
    <Reveal as="a" delay={n} className={`ex-plate plate bookplate sheen${lit ? " hl" : ""}`} href={href({ view: "explore", slug: p.slug })}
      style={pkStyle(p.slug)} aria-label={`Read and explore the ${(p.title.en ?? p.slug).replace(/^The\s+/, "")}`} onPointerMove={onMove} onPointerLeave={onLeave}>
      <div className="ex-plate-art" aria-hidden>
        <div className="ex-plate-art-in" ref={art}>
          <PackArt p={p} sizes="(min-width: 1200px) 34vw, (min-width: 700px) 50vw, 100vw" />
        </div>
      </div>
      <div className="ex-plate-top">
        <span className="eyebrow">{traditionLabel(p.tradition)}</span>
        <span className="ex-plate-no">No. {roman(n)}</span>
      </div>
      <div className="ex-plate-title">
        {p.title.sa ? <div className="deva ex-plate-deva" lang="sa">{p.title.sa}</div> : null}
        <DrawRule ornament className="ex-plate-rule" />
        <h2 className="display-3 ex-plate-en">{p.title.en ?? p.slug}</h2>
        {p.title.iast ? <div className="iast ex-plate-iast">{p.title.iast}</div> : null}
      </div>
      <p className="ex-plate-thesis">{p.thesis}</p>
      <dl className="ex-plate-ledger">
        {p.counts.spine_verses ? <div><dt>Verses</dt><dd className="num">{fmt(p.counts.spine_verses)}</dd></div> : null}
        <div><dt title="People, places, ideas and more, named in this text">People &amp; ideas</dt><dd className="num">{fmt(p.counts.entities)}</dd></div>
        <div><dt title="Every link in this text names the verse it comes from">Links</dt><dd className="num">{fmt(p.counts.edges)}</dd></div>
        {p.counts.karma_chains ? <div><dt title="Curses, boons and vows traced from cause to consequence">Karma chains</dt><dd className="num">{fmt(p.counts.karma_chains)}</dd></div> : null}
      </dl>
      <div className="ex-plate-foot">
        <span className="ex-plate-open">Read &amp; explore <span aria-hidden>→</span></span>
      </div>
    </Reveal>
  );
}
