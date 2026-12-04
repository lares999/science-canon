// Cross-text connections: wherever an entity or a verse reaches into another Sacred Text, say so first, with one
// click into the other text. Two sources, both compiled from bridges/ (validated: every endpoint is a real node or
// spine verse):
//   · hubs     – the same figure, place or idea in other texts (status: verified · same concept name · review)
//   · textual  – verse ↔ verse parallels found in the Sanskrit, curated quotations, doctrinal bridges (with the
//                verse's own words), and ranges such as "the Gītā is contained in the Bhīṣmaparvan".
import { useEffect, useState } from "react";
import { loadHubs, loadIndex, loadTextual, readRoute } from "../lib/data";
import { humanPred, kindGlyph, kindVar, packColor } from "../lib/format";
import { conceptRoute, multiText } from "../lib/concepts";
import { href, navigate } from "../lib/router";
import type { Hub, PackIndexEntry, SiteIndex, TextualLink } from "../lib/types";
import { LocusBadge, Pill } from "./Bits";
import "./crosstext.css";

interface XItem {
  key: string;
  pack: PackIndexEntry;
  title: string; // what is on the other side ("Viṣṇu", "up:katha.1.2.19")
  relation: string; // "same figure", "identical verse", "doctrinal parallel" …
  locus?: string; // the other side's verse (jump target)
  locusTo?: string;
  entity?: string; // the other side's entity (jump target)
  kind?: string; // entity kind (glyph)
  status?: string;
  why?: string;
  quote?: string;
  rank: number; // ordering: verified identity and identical verses first
}

const isLocus = (x: string) => /^[a-z][a-z0-9-]*:[a-z0-9.]*\d[a-f]?$/.test(x) && !x.includes("/");
const norm = (l: string) => l.replace(/[a-f]+$/, "");
const vkey = (l: string) => norm(l).split(":")[1].split(".").map((x) => (/^\d+$/.test(x) ? Number(x) : x));
function within(l: string, a: string, z: string): boolean {
  if (l.split(":")[0] !== a.split(":")[0]) return false;
  const c = (p: (string | number)[], q: (string | number)[]) => {
    for (let i = 0; i < Math.max(p.length, q.length); i++) {
      const x = p[i] ?? -1, y = q[i] ?? -1;
      if (x !== y) return x < y ? -1 : 1;
    }
    return 0;
  };
  return c(vkey(a), vkey(l)) <= 0 && c(vkey(l), vkey(z)) <= 0;
}

const RELATION: Record<string, string> = {
  identical: "same verse", parallel: "shared passage", variant: "a variant of the verse", echo: "an echo",
  doctrinal: "a similar teaching",
};
function textualRelation(x: TextualLink, inverse: boolean): string {
  const k = typeof x.props?.kind === "string" ? (x.props.kind as string) : "";
  if (x.p === "PARALLEL") return RELATION[k] ?? "shared passage";
  if (x.p === "QUOTES") return inverse ? "quoted in" : "quotes";
  if (x.p === "CONTAINS_TEXT") return inverse ? "part of" : "contains";
  if (x.p === "RETELLS") return inverse ? "retold in" : "retells";
  if (x.p === "COMMENTS_ON") return inverse ? "commented on in" : "comments on";
  if (k === "doctrinal" || x.p === "RESONATES_WITH") return "a similar teaching";
  return humanPred(x.p);
}

async function collect(index: SiteIndex, hubs: Hub[], entity?: string, locus?: string): Promise<XItem[]> {
  const byId = new Map(index.packs.map((p) => [p.id, p]));
  const packOf = (ref: string) => (isLocus(ref)
    ? index.packs.find((p) => p.corpora.some((c) => c.id === ref.split(":")[0]))
    : byId.get(ref.split(":")[0]));
  const home = entity ? byId.get(entity.split(":")[0]) : locus ? packOf(locus) : undefined;
  if (!home) return [];
  const out: XItem[] = [];
  // ---- hubs: the same figure / place / idea elsewhere
  if (entity) {
    for (const h of hubs) {
      const me = h.members.find((m) => m.id === entity);
      if (!me) continue;
      for (const m of h.members) {
        const p = byId.get(m.pack);
        if (!p || m.id === entity || m.pack === home.id) continue;
        const st = m.status ?? "auto";
        out.push({
          key: `h|${h.id}|${m.id}`, pack: p, title: h.label, entity: m.id, kind: h.kind, locus: m.locus ?? undefined,
          relation: st === "approved" ? `same ${h.kind === "concept" ? "idea" : h.kind}` : st === "review" ? "same name" : `same ${h.kind === "concept" ? "idea" : h.kind}`,
          status: st, why: m.why, rank: st === "approved" ? 0 : st === "auto" ? 2 : 4,
        });
      }
    }
  }
  // ---- textual links touching this entity or verse
  const pairs = Object.keys(index.bridges.textual_by_pair).filter((k) => k.split("~").includes(home.id));
  const lists = await Promise.all(pairs.map((k) => loadTextual(k).catch(() => [] as TextualLink[])));
  const here = locus ? norm(locus) : null;
  for (const x of lists.flat()) {
    for (const [mine, mineTo, other, otherTo, inverse] of [[x.s, x.s_to, x.t, x.t_to, false], [x.t, x.t_to, x.s, x.s_to, true]] as const) {
      const hit = entity ? mine === entity
        : here ? (isLocus(mine) && (mineTo ? within(here, mine, mineTo) : norm(mine) === here)) : false;
      if (!hit) continue;
      const p = packOf(other);
      if (!p || p.id === home.id) break;
      const rel = textualRelation(x, inverse);
      const k = typeof x.props?.kind === "string" ? (x.props.kind as string) : "";
      out.push({
        key: `t|${x.s}|${x.p}|${x.t}`, pack: p, title: isLocus(other) ? other : other.split("/").pop() ?? other,
        relation: rel, locus: isLocus(other) ? other : undefined, locusTo: otherTo, entity: isLocus(other) ? undefined : other,
        status: x.status, why: x.why, quote: x.quote,
        rank: k === "identical" ? 1 : x.p === "QUOTES" ? 1 : k === "doctrinal" ? 3 : mineTo ? 5 : 2,
      });
      break;
    }
  }
  const seen = new Set<string>();
  return out.filter((i) => (seen.has(i.key) ? false : (seen.add(i.key), true)))
    .sort((a, b) => a.rank - b.rank || a.pack.slug.localeCompare(b.pack.slug) || a.title.localeCompare(b.title));
}

/** The spotlight. Renders nothing while loading or when nothing crosses into another Sacred Text. */
export function CrossText({ entity, locus, max = 8, title = "In other Sacred Texts" }: {
  entity?: string; locus?: string; max?: number; title?: string;
}) {
  const [items, setItems] = useState<XItem[] | null>(null);
  const [all, setAll] = useState(false);
  // the multi-text hubs this entity belongs to: each has a Concept Evolution page
  const [evo, setEvo] = useState<{ hub: Hub; hubs: Hub[] }[]>([]);
  useEffect(() => {
    let live = true;
    setItems(null);
    setAll(false);
    setEvo([]);
    Promise.all([loadIndex(), loadHubs().catch(() => [] as Hub[])])
      .then(([index, hubs]) => {
        if (live && entity) setEvo(hubs.filter((h) => multiText(h) && h.members.some((m) => m.id === entity)).map((hub) => ({ hub, hubs })));
        return collect(index, hubs, entity, locus);
      })
      .then((xs) => { if (live) setItems(xs); })
      .catch(() => { if (live) setItems([]); });
    return () => { live = false; };
  }, [entity, locus]);
  if (!items || !items.length) return null;
  const texts = new Set(items.map((i) => i.pack.id)).size;
  const shown = all ? items : items.slice(0, max);
  const go = (i: XItem) => {
    if (i.locus && !i.entity) navigate(readRoute(i.pack.slug, i.locus));
    else if (i.entity) navigate({ view: "explore", slug: i.pack.slug, focus: i.entity });
  };
  return (
    <section className="xt" aria-label={title}>
      <header className="xt-hd">
        <span className="eyebrow"><span className="gilt" aria-hidden>∥</span> {title}</span>
        <span className="xt-n">{items.length} {items.length === 1 ? "match" : "matches"} in {texts} other {texts === 1 ? "text" : "texts"}</span>
      </header>
      {evo.length ? (
        <div className="xt-evo">
          {evo.map(({ hub, hubs }) => (
            <a key={hub.id} className="xt-evo-a" href={href(conceptRoute(hub.id, hubs))}>
              <span className="gilt" aria-hidden>✺</span> {hub.label} · {new Set(hub.members.map((m) => m.pack)).size} Sacred Texts
              <span className="xt-evo-go">See it across the texts →</span>
            </a>
          ))}
        </div>
      ) : null}
      <ul className="xt-list">
        {shown.map((i) => (
          <li key={i.key} className={`xt-item${i.status === "review" ? " rv" : ""}`}>
            <span className="xt-pk" style={{ background: packColor(i.pack.slug) }} aria-hidden />
            <div className="xt-body">
              <div className="xt-line">
                <span className="xt-rel">{i.relation}</span>
                {i.entity ? (
                  <span className="xt-ent"><span style={{ color: kindVar(i.kind ?? "concept") }}>{kindGlyph(i.kind ?? "concept")}</span> {i.title}</span>
                ) : i.locus ? <LocusBadge locus={i.locus} to={i.locusTo} /> : null}
                <span className="xt-pack">{i.pack.title.en}</span>
                {i.status === "approved" ? <Pill kind="bridge">verified</Pill> : i.status === "review" ? <Pill kind="review">under review</Pill> : null}
              </div>
              {i.quote ? <div className="xt-quote iast" lang="sa-Latn">“{i.quote}”</div> : null}
              {i.why ? <div className="xt-why">{i.why}</div> : null}
            </div>
            <button className="btn xt-go" onClick={() => go(i)} title={i.entity ? `Open in ${i.pack.title.en}` : `Read in ${i.pack.title.en}`}>
              {i.entity ? "Open" : "Read"} →
            </button>
          </li>
        ))}
      </ul>
      {items.length > max ? (
        <button className="ex-linkbtn xt-more" onClick={() => setAll((v) => !v)}>
          {all ? "Show fewer" : `Show all ${items.length}`}
        </button>
      ) : null}
    </section>
  );
}
