// First-visit trails: four editorial doors into the canon, between the opening Hero and the Sacred Texts gallery.
// The trails themselves are data (lib/presets.ts TRAILS); the verse total is summed from index.json.
import { fmt } from "../../lib/format";
import { href, type Route } from "../../lib/router";
import { TRAILS } from "../../lib/presets";
import type { SiteIndex } from "../../lib/types";
import "./trails.css";

const NUMERAL = ["I", "II", "III", "IV", "V", "VI"];
const GLYPH: Record<string, string> = { "verse-travels": "∥", "bhishma-vow": "⟿", "maya-evolution": "✺", "ashtavakra-karna": "⌇" };

export default function Trails({ idx }: { idx: SiteIndex | null }) {
  const verses = idx ? idx.packs.reduce((s, p) => s + (p.counts.spine_verses ?? 0), 0) : null;
  return (
    <section className="tr" aria-labelledby="tr-h">
      <header className="tr-hd">
        <span className="eyebrow" id="tr-h">Or follow a guided trail</span>
        <span className="tr-sub">Short tours through {verses ? `${fmt(verses)} verses` : "the canon"}: follow one, then wander.</span>
      </header>
      <ol className="tr-list">
        {TRAILS.map((t, i) => (
          <li key={t.id}>
            <a className="tr-card" href={href(t.route as Route)}>
              <span className="tr-n num" aria-hidden>{NUMERAL[i]}</span>
              <span className="tr-body">
                <span className="tr-kicker"><span className="tr-g" aria-hidden>{GLYPH[t.id] ?? "·"}</span>{t.kicker}</span>
                <span className="tr-title">{t.title}</span>
              </span>
              <span className="tr-go" aria-hidden>→</span>
            </a>
          </li>
        ))}
      </ol>
    </section>
  );
}
