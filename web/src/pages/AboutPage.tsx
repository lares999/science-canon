// #/about – the maker's colophon: who built Viśvarūpa and why, a note of gratitude beside three paintings of
// meditation (portrait and art optimised by pipeline/scripts/process_assets.py → public/assets/about/), the live
// Sacred Text graphs that led here, and the scholarly colophon. Links live in lib/siteMeta.ts; corpus numbers come
// from index.json. "Tat tvam asi" links to the verse itself (Chāndogya Upaniṣad 6.8.7) rather than being quoted.
import { useCallback, useEffect, useRef, useState } from "react";
import { ASSET_DIMS } from "../lib/assets.gen";
import { loadIndex, readRoute } from "../lib/data";
import { fmt } from "../lib/format";
import { DrawRule, Reveal } from "../lib/motion";
import { href } from "../lib/router";
import { CREATOR, LINEAGE } from "../lib/siteMeta";
import type { SiteIndex } from "../lib/types";
import "./about.css";

const BASE = `${import.meta.env.BASE_URL}assets/about/`;

interface Photo {
  key: string;
  alt: string;
  /** object-position: keeps faces (and the temple spire behind the portrait) inside every crop */
  pos: string;
}
const PORTRAIT: Photo = { key: "portrait-main", alt: "Himanshu Mohanty before the temple spires, smiling, in a blue shirt", pos: "55% 0%" };
/** three paintings of a lone figure at rest in meditation, beside the note of gratitude */
const ART: Photo[] = [
  { key: "art-shiva-nandi", alt: "Śiva seated in meditation beside Nandī, in a haze of smoke under a crescent moon", pos: "50% 60%" },
  { key: "art-dhyana-neon", alt: "A blue figure meditating above a glowing stream, a red sun setting over the mountains", pos: "50% 55%" },
  { key: "art-dhyana-meadow", alt: "A lone figure meditating in a field of tall green grass, seen from above", pos: "50% 40%" },
];
/** every picture on the page, in lightbox order */
const ALL: Photo[] = [PORTRAIT, ...ART];
/** tat tvam asi: the Upaniṣad's own verse, read in the Reader (never retyped here) */
const TAT_TVAM_ASI = readRoute("upanishads", "up:chandogya.6.8.7");

const dims = (key: string) => ASSET_DIMS[`about/${key}`] ?? [1200, 1200];

function Img({ p, sizes, eager = false }: { p: Photo; sizes: string; eager?: boolean }) {
  const [w, h] = dims(p.key);
  return (
    <img src={`${BASE}${p.key}.webp`} srcSet={`${BASE}${p.key}-600.webp 600w, ${BASE}${p.key}.webp ${w}w`} sizes={sizes}
      width={w} height={h} alt={p.alt} style={{ objectPosition: p.pos }} decoding="async"
      loading={eager ? "eager" : "lazy"} {...(eager ? { fetchPriority: "high" as const } : {})} />
  );
}

/** Bookplate frame: antique-gold hairline, corner ticks; optional click-to-enlarge. */
function Frame({ p, className = "", sizes, eager, onOpen }: { p: Photo; className?: string; sizes: string; eager?: boolean; onOpen?: () => void }) {
  const inner = (
    <>
      <span className="ab-tick tl" aria-hidden /><span className="ab-tick tr" aria-hidden />
      <span className="ab-tick bl" aria-hidden /><span className="ab-tick br" aria-hidden />
      <span className="ab-photo"><Img p={p} sizes={sizes} eager={eager} /></span>
    </>
  );
  return onOpen ? (
    <button type="button" className={`ab-frame ab-open ${className}`} onClick={onOpen} aria-label={`Enlarge: ${p.alt}`}>{inner}</button>
  ) : <figure className={`ab-frame ${className}`}>{inner}</figure>;
}

export default function AboutPage() {
  const [open, setOpen] = useState<number | null>(null);
  const [idx, setIdx] = useState<SiteIndex | null>(null);
  useEffect(() => { loadIndex().then(setIdx).catch(() => {}); }, []);
  const texts = idx?.packs.length;
  const verses = idx?.packs.reduce((s, p) => s + (p.counts.spine_verses ?? 0), 0);
  const show = (key: string) => setOpen(ALL.findIndex((x) => x.key === key));

  return (
    <div className="page about">
      {/* 1 · the maker */}
      <section className="ab-hero">
        <div className="ab-hero-txt">
          <div className="eyebrow">About · the maker</div>
          <h1 className="ab-name">{CREATOR.name}</h1>
          <p className="ab-role">{CREATOR.role} · Builder</p>
          <p className="ab-bio">
            I’m Himanshu, a 23-year-old software engineer on a Data &amp; AI team, and more than anything, someone who just
            loves to build things. Viśvarūpa is where that love meets something I care about deeply: India’s sacred texts,
            made easy to explore, with every connection resting on the verse it came from.
          </p>
          <div className="ab-cta">
            <a className="btn gilt ab-primary" href={CREATOR.website} target="_blank" rel="noopener noreferrer">
              Visit {CREATOR.websiteLabel} <span aria-hidden>↗</span>
            </a>
            <a className="ab-pill" href={href({ view: "observatory" })}>Explore the 3D Cosmos <span aria-hidden>→</span></a>
            <a className="ab-pill" href={href({ view: "renaissance" })}>Contribute a scripture <span aria-hidden>→</span></a>
          </div>
        </div>
        <Frame p={PORTRAIT} className="ab-portrait" sizes="(max-width: 900px) 92vw, 520px" eager onOpen={() => show(PORTRAIT.key)} />
      </section>

      <DrawRule ornament className="ab-rule" />

      {/* 2 · a note of gratitude, beside three paintings of meditation */}
      <Reveal as="section" className="ab-grat" aria-labelledby="ab-grat-h">
        <div className="ab-grat-txt">
          <div className="eyebrow" id="ab-grat-h">A note of gratitude · <span className="deva" lang="sa">समर्पण</span></div>
          <p className="ab-grat-lead">I’m no saint. Just a curious soul who loves to build.</p>
          <div className="ab-note">
            <p>
              I’m 23, and honestly still a kid at heart: always learning, building and experimenting, and breaking a few
              things along the way. Building is simply what I love most, and it is the reason anything here exists.
            </p>
            <p>
              So this is my gratitude, in the only language I really speak. With every project, and Viśvarūpa most of all,
              I try to channel the best of what I can do. To these texts, to everyone who kept them alive, and to Bhairav
              Baba for everything: thank you.
            </p>
            <p>If something here helps you stay with a verse a little longer, that is more than enough.</p>
          </div>
          <p className="ab-mantra">
            <a href={href(TAT_TVAM_ASI)} title="Chāndogya Upaniṣad 6.8.7: read the verse">Tat tvam asi</a>
            <span className="ab-mantra-dot" aria-hidden>·</span>
            <span>Satya-bodh</span>
          </p>
          <p className="ab-mantra-sub">in search of the Self</p>
          <p className="ab-sign">{CREATOR.name}</p>
        </div>
        <div className="ab-art" role="group" aria-label="Three paintings of meditation">
          {ART.map((p, i) => (
            <Frame key={p.key} p={p} className={`ab-art-cell a${i}`} sizes="(max-width: 900px) 31vw, 240px" onOpen={() => show(p.key)} />
          ))}
        </div>
      </Reveal>

      {/* 3 · the journey to Viśvarūpa */}
      <Reveal as="section" className="ab-lineage" aria-labelledby="ab-lineage-h">
        <header className="ab-sec-hd">
          <div className="eyebrow">Lineage · one graph at a time</div>
          <h2 className="display-2" id="ab-lineage-h">The journey to Viśvarūpa</h2>
          <p className="ab-sec-sub">Each Sacred Text began as its own live graph. Viśvarūpa joins them into one canon.</p>
        </header>
        <ol className="ab-cards">
          {LINEAGE.map((pj, i) => (
            <li key={pj.name} className={`ab-card${pj.current ? " current" : ""}`}>
              <span className="ab-card-n" aria-hidden>{String(i + 1).padStart(2, "0")}</span>
              <h3 className="ab-card-name">{pj.name}</h3>
              <p className="ab-card-blurb">
                {pj.current && texts && verses ? `${countWord(texts)} Sacred Texts · ${fmt(verses)} verses. ` : null}
                {pj.blurb}
              </p>
              {pj.url ? (
                <a className="ab-card-link" href={pj.url} target="_blank" rel="noopener noreferrer">{pj.host} <span aria-hidden>↗</span></a>
              ) : pj.current ? (
                <a className="ab-card-link" href={href({ view: "map" })}>You are here <span aria-hidden>→</span></a>
              ) : <span className="ab-card-link muted">Open-source workbench</span>}
            </li>
          ))}
        </ol>
      </Reveal>

      {/* 4 · colophon */}
      <Reveal as="section" className="ab-colophon" aria-labelledby="ab-colophon-h">
        <header className="ab-sec-hd">
          <div className="eyebrow">Colophon</div>
          <h2 className="display-3" id="ab-colophon-h">Editions, translations &amp; licences</h2>
        </header>
        <dl className="ab-ledger">
          <div><dt>Mahābhārata</dt><dd>BORI Critical Edition for verse numbering, cited by reference (its Sanskrit is under copyright) · Brodbeck &amp; Black concordance
            (MIT) · K. M. Ganguli’s and M. N. Dutt’s English (public domain)</dd></div>
          <div><dt>Rāmāyaṇa</dt><dd>RSVP traditional (southern) edition via IIT Kanpur, cited by reference · Baroda Critical Edition via the Digital
            Corpus of Sanskrit (CC BY 4.0, shown in full) · M. N. Dutt’s English (public domain)</dd></div>
          <div><dt>Bhagavad Gītā</dt><dd>Sanskrit from the open gita/gita project (Unlicense) · Swami Swarupananda’s English (1909, public domain)</dd></div>
          <div><dt>Upaniṣads</dt><dd>upanishads.org.in and Sanskrit Wikisource (CC BY-SA 4.0)</dd></div>
          <div><dt>Vedas</dt><dd>GRETIL saṃhitā e-texts and Sanskrit Wikisource · the Anukramaṇī indexes of seer (ṛṣi), deity
            (devatā) and metre (chandas)</dd></div>
          <div><dt>Kashmir Śaivism</dt><dd>GRETIL and plain Sanskrit e-texts of the Trika works</dd></div>
          <div className="ab-lic"><dt>Licences</dt><dd>Code MIT · Graph data CC BY 4.0 · every source keeps its own licence, recorded
            with that text in the project</dd></div>
        </dl>
      </Reveal>

      {open !== null ? <Lightbox photos={ALL} at={open} setAt={setOpen} /> : null}
    </div>
  );
}

const WORDS = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve"];
const countWord = (n: number) => WORDS[n] ?? fmt(n);

/** Full-screen viewer: ← → to move, Esc or a click on the backdrop to close; focus returns to where it was. */
function Lightbox({ photos, at, setAt }: { photos: Photo[]; at: number; setAt: (i: number | null) => void }) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const n = photos.length;
  const p = photos[at];
  const [w, h] = dims(p.key);
  const go = useCallback((d: number) => setAt((at + d + n) % n), [at, n, setAt]);
  useEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeRef.current?.focus();
    return () => { document.body.style.overflow = overflow; back?.focus?.(); };
  }, []);
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.key === "Escape") setAt(null);
      else if (e.key === "ArrowRight") go(1);
      else if (e.key === "ArrowLeft") go(-1);
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [go, setAt]);
  return (
    <div className="ab-lb" role="dialog" aria-modal="true" aria-label="Picture viewer" onClick={() => setAt(null)}>
      <figure className="ab-lb-fig" onClick={(e) => e.stopPropagation()}>
        <img src={`${BASE}${p.key}.webp`} width={w} height={h} alt={p.alt} />
        <figcaption><span>{p.alt}</span><span className="mono">{at + 1} / {n}</span></figcaption>
      </figure>
      <button type="button" className="ab-lb-btn prev" onClick={(e) => { e.stopPropagation(); go(-1); }} aria-label="Previous picture">←</button>
      <button type="button" className="ab-lb-btn next" onClick={(e) => { e.stopPropagation(); go(1); }} aria-label="Next picture">→</button>
      <button type="button" ref={closeRef} className="ab-lb-btn close" onClick={(e) => { e.stopPropagation(); setAt(null); }} aria-label="Close viewer">✕</button>
    </div>
  );
}
