// "Start here": the first thing under the opening – five plain doors, one per thing a visitor can do (read, ask,
// connect two names, explore in 3D, help), each saying what happens in a sentence, plus how to read a verse
// reference. id="start-here" is the hero's "New here?" scroll target. Counts come from index.json.
import type { ReactNode } from "react";
import { href, type Route } from "../../lib/router";
import { useUI } from "../../lib/store";
import type { SiteIndex } from "../../lib/types";
import { Reveal } from "../../lib/motion";
import { sacredTexts } from "./words";
import "./start.css";

const ICONS: Record<string, ReactNode> = {
  read: <path d="M3.5 5.5c2.6-1.2 5.4-1.2 8.5.6v13c-3.1-1.8-5.9-1.8-8.5-.6zM20.5 5.5c-2.6-1.2-5.4-1.2-8.5.6v13c3.1-1.8 5.9-1.8 8.5-.6z" />,
  ask: <path d="M4 5.5h16v10.5H10l-4.5 3.5V16H4zM9 10.5h.01M12 10.5h.01M15 10.5h.01" />,
  connect: <><circle cx="5.5" cy="16.5" r="2.4" /><circle cx="18.5" cy="7.5" r="2.4" /><circle cx="12" cy="12" r="1.6" /><path d="M7.4 15.1l3.3-2.3M13.3 11.1l3.3-2.3" /></>,
  cosmos: <><circle cx="12" cy="12" r="2.6" /><ellipse cx="12" cy="12" rx="9.5" ry="4" transform="rotate(-24 12 12)" /><circle cx="19.6" cy="8.3" r="1" /></>,
  help: <><circle cx="12" cy="12" r="8.5" /><path d="M12 8v8M8 12h8" /></>,
};

interface Door { k: string; title: string; body: string; cta: string; to?: Route; act?: () => void; note?: string }

export default function StartHere({ idx }: { idx: SiteIndex | null }) {
  const { setScholarOpen } = useUI();
  const texts = sacredTexts(idx?.packs.length);
  const doors: Door[] = [
    { k: "read", title: "Read a Sacred Text", to: { view: "explore" }, cta: "Choose a text",
      body: `Open any of the ${texts} and read it chapter by chapter: the Sanskrit, and English beside it wherever a translation exists.` },
    { k: "ask", title: "Ask a question", act: () => setScholarOpen(true), cta: "Ask a question", note: "Needs a free AI key, set up once",
      body: "Ask in plain English, such as “Who is Karṇa?”. You get a short answer, the exact verses it comes from, and a map of who is involved." },
    { k: "connect", title: "See how two names connect", to: { view: "paths" }, cta: "Find a connection",
      body: "Pick any two figures or ideas, say Draupadī and Naciketas, and follow the chain of verses that links them, even across texts." },
    { k: "cosmos", title: "Explore everything in 3D", to: { view: "observatory" }, cta: "Enter the 3D Cosmos",
      body: "Fly through every text, figure and idea as a sky of stars, and zoom into any one of them." },
    { k: "help", title: "Help it grow", to: { view: "renaissance" }, cta: "Ways to help",
      body: "Use Viśvarūpa inside your AI assistant, suggest the next scripture, or add one yourself." },
  ];
  return (
    <section className="sh" id="start-here" aria-labelledby="sh-title">
      <header className="sh-hd">
        <Reveal className="eyebrow">Start here</Reveal>
        <Reveal as="h2" id="sh-title" className="display-2" delay={1}>What you can do on Viśvarūpa</Reveal>
        <Reveal as="p" className="lede" delay={2}>
          Viśvarūpa gathers {texts}, from the Vedas to the Yoga Sūtras, into one library where every statement points to the verse it
          comes from. Pick a place to begin.
        </Reveal>
      </header>
      <ol className="sh-grid">
        {doors.map((d, i) => {
          const inner = (
            <>
              <span className="sh-ico" aria-hidden><svg viewBox="0 0 24 24" width="26" height="26">{ICONS[d.k]}</svg></span>
              <span className="sh-t">{d.title}</span>
              <span className="sh-body">{d.body}</span>
              {d.note ? <span className="sh-note">{d.note}</span> : null}
              <span className="sh-go">{d.cta} <span aria-hidden>→</span></span>
            </>
          );
          return (
            <Reveal as="li" key={d.k} className="sh-item" delay={1 + i}>
              {d.to ? <a className="sh-card" href={href(d.to)}>{inner}</a>
                : <button type="button" className="sh-card" onClick={d.act}>{inner}</button>}
            </Reveal>
          );
        })}
      </ol>
      <Reveal as="p" className="sh-tip" delay={3}>
        <b>Reading a reference:</b> <span className="locus sh-locus">bg:2.47</span> means the Bhagavad Gītā, chapter 2, verse 47.
        Click any reference like it on the site to read that verse.
      </Reveal>
    </section>
  );
}
