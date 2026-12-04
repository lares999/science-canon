// "A glimpse of the 3D Cosmos": a wide obsidian card with a small live mini-cosmos (the same canvas scene as the
// hero, framed and labelled) and quick-jump pills into the Cosmos – every Sacred Text at once, or one of them.
// Titles and figures come from index.json; the 3D scene itself (universe-3d.json, three.js) loads only on #/cosmos.
import type { CSSProperties } from "react";
import { fmt, orderPacks, packColor } from "../../lib/format";
import { Reveal } from "../../lib/motion";
import { href } from "../../lib/router";
import type { PackIndexEntry, SiteIndex } from "../../lib/types";
import { compactTitle } from "./cosmos";
import MiniCosmos from "./MiniCosmos";
import { spellCap, total } from "./words";

/** pill order: the two epics, then śruti, the Gītā, the Upaniṣads, Trika and the three darśana / Śākta texts;
 *  a pack not listed (a contributor's new text) follows in canon order */
const JUMP = ["mahabharata", "ramayana", "vedas", "bhagavad-gita", "upanishads", "kashmiri-shaivism", "yoga-sutras",
  "devi-mahatmya", "ashtavakra-gita"];

export default function Glimpse({ idx }: { idx: SiteIndex | null }) {
  const packs = idx
    ? [...JUMP.map((s) => idx.packs.find((p) => p.slug === s)), ...orderPacks(idx.packs).filter((p) => !JUMP.includes(p.slug))]
      .filter((p): p is PackIndexEntry => !!p)
    : [];
  const n = idx?.packs.length ?? 0;
  return (
    <section className="cg obsidian" aria-labelledby="cg-title">
      <a className="cg-sky" href={href({ view: "observatory" })} aria-label="Open the 3D Cosmos" tabIndex={-1}>
        <MiniCosmos idx={idx} variant="card" className="cg-canvas" />
      </a>
      <div className="cg-body">
        <Reveal className="eyebrow cg-eyebrow">A glimpse of the 3D Cosmos</Reveal>
        <Reveal as="h2" id="cg-title" className="display-2 cg-title" delay={1}>
          {n ? `${spellCap(n)} Sacred Texts, one sky` : "The Sacred Texts, one sky"}
        </Reveal>
        <Reveal as="p" className="cg-lede" delay={2}>
          {idx ? (
            <>All {fmt(total(idx.packs, "entities"))} people, places and ideas as points of light, each Sacred Text its own
              cluster of stars. The {fmt(idx.bridges.hubs_multi_pack)} that several texts share glow gold at the centre. Fly
              through all of it, or start inside one text.</>
          ) : (
            <span className="cg-lede-sk" aria-hidden />
          )}
        </Reveal>
        <Reveal as="nav" className="cg-pills" delay={3} aria-label="Jump into the 3D Cosmos">
          <a className="cg-pill cg-pill-all" href={href({ view: "observatory" })}>
            <span>All {n || ""} Texts</span><span className="cg-pill-arrow" aria-hidden>→</span>
          </a>
          {packs.map((p) => (
            <a key={p.slug} className="cg-pill" href={href({ view: "observatory", slug: p.slug })}
              style={{ "--pk": packColor(p.slug) } as CSSProperties} title={`${p.title.en} in the 3D Cosmos`}>
              <span className="cg-dot" aria-hidden />{compactTitle(p)}
            </a>
          ))}
        </Reveal>
      </div>
    </section>
  );
}
