// Query → card spec for /api/og (the renderer, _lib/ogcard.js, knows nothing about the canon). Every figure and every
// word on a card comes from the compiled data: verse text verbatim from the shards, counts summed by the compiler.
import { parseLocus } from "./canon.js";
import { cap, PAGES } from "./pages.js";

const fmt = (n) => Number(n ?? 0).toLocaleString("en-US");
const host = (site) => site.replace(/^https?:\/\//, "");

export function homeCard(canon) {
  const t = canon.ix.totals;
  return {
    type: "home", eyebrow: "The cosmic form of Indian knowledge", title: "Viśvarūpa",
    subtitle: `${t.texts} Sacred Texts · ${fmt(t.verses)} Verses · ${fmt(t.connections)} Cited Connections`,
    stats: [{ value: fmt(t.texts), label: "Sacred Texts" }, { value: fmt(t.verses), label: "Verses" },
      { value: fmt(t.entities), label: "Entities" }, { value: fmt(t.multi_text_hubs), label: "Cross-text hubs" }],
    footer: `VIŚVARŪPA · ${host(canon.site)}`,
  };
}

/** canonical sequence of the Sacred Texts on the Concept Evolution tapestry */
export const CANON_ORDER = ["veda", "upan", "ram", "mbh", "gita", "yoga", "devi", "ashta", "trika"];

/** a concept slug / id / name → hub index (`/concepts/sakti` finds Śakti), or -1 */
export function conceptIndex(canon, slug) {
  const t = String(slug ?? "").trim();
  if (!t) return -1;
  const i = canon.hubBySlug(t);
  if (i >= 0) return i;
  const hit = canon.search(t.replace(/[-_]/g, " "), { kind: "hub", limit: 1 })[0];
  return hit ? canon.hubIx.get(hit.id) : -1;
}

/** the Sacred Texts a hub spans, in canonical sequence */
export function conceptTexts(canon, detail) {
  const ids = [...new Set(detail.members.map((m) => String(m.id).split(":")[0]))];
  ids.sort((a, b) => (CANON_ORDER.indexOf(a) + 99) % 99 - (CANON_ORDER.indexOf(b) + 99) % 99);
  return ids.map((id) => canon.packById.get(id)?.title).filter(Boolean);
}

/** card spec for the query, or null when the query names nothing that exists (the caller falls back to home) */
export async function cardFor(canon, q) {
  const type = q.get("type") || "home";
  const footer = `VIŚVARŪPA · ${host(canon.site)}`;
  if (type === "home") return homeCard(canon);
  if (type === "verse") {
    const L = parseLocus(q.get("locus"));
    if (!L) return null;
    const d = await canon.getVerse(L.locus);
    const p = canon.packById.get(d.text.id);
    const who = d.speaker?.speaker ? `${d.speaker.speaker}${d.speaker.addressee ? ` → ${d.speaker.addressee}` : ""}` : null;
    const ch = d.chapter.name && d.chapter.name !== d.chapter.book ? d.chapter.name : null;
    return {
      type: "verse", eyebrow: [d.corpus.title ?? d.text.title, ch, who].filter(Boolean).join(" · "), title: d.label,
      dev: d.sanskrit?.devanagari ?? undefined, iast: d.sanskrit?.iast ?? undefined,
      en: d.english?.alignment === "verse" ? d.english.text : undefined,
      enBy: d.english?.alignment === "verse" ? d.english.translator : undefined,
      subtitle: d.sanskrit ? undefined
        : [d.linked_entities.length ? `Linked: ${[...new Set(d.linked_entities.map((e) => e.label))].slice(0, 6).join(" · ")}` : null,
          d.english ? `English: ${d.english.translator}, ${d.english.section || "public domain"}` : null].filter(Boolean).join("  —  ") || undefined,
      // verse ↔ verse bridges only (a containing range such as Bhīṣmaparvan 6.23–40 ⊃ the Gītā is not a parallel)
      locus: d.locus, bridges: [...new Set(d.parallels.filter((x) => !x.via_range && !x.other_to && parseLocus(x.other)).map((x) => x.other))].slice(0, 3),
      accent: p?.accent ?? undefined, footer,
    };
  }
  if (type === "entity") {
    const id = q.get("id");
    if (!id || !canon.entIx.has(id)) return null;
    const e = canon.entity(canon.entIx.get(id));
    const p = canon.packById.get(e.text_id);
    const hub = e.hub ? canon.hubDetail(canon.hubIx.get(e.hub)) : null;
    const also = hub ? [...new Set(hub.members.map((m) => m.text).filter((x) => x && x !== p.title))] : [];
    return {
      type: "entity", eyebrow: `${e.kind} · ${p.title}`, title: e.label,
      subtitle: also.length ? `Also in ${also.join(" · ")}` : undefined, locus: e.first_locus ?? undefined,
      stats: [{ value: fmt(e.cited_edges), label: "Cited edges" }, ...(also.length ? [{ value: fmt(also.length + 1), label: "Sacred Texts" }] : []),
      ],
      accent: p.accent ?? undefined, footer,
    };
  }
  if (type === "hub") {
    const id = q.get("id");
    if (!id || !canon.hubIx.has(id)) return null;
    const h = canon.hubDetail(canon.hubIx.get(id));
    const texts = [...new Set(h.members.map((m) => m.text).filter(Boolean))];
    return {
      type: "hub", eyebrow: `Cross-text ${h.kind} · ${h.status === "verified" ? "identity verified" : h.status}`, title: h.label,
      subtitle: texts.join(" · "), bridges: h.members.map((m) => m.locus).filter(Boolean).slice(0, 4),
      stats: [{ value: fmt(texts.length), label: "Sacred Texts" }, { value: fmt(h.members.length), label: "Members" }], footer,
    };
  }
  if (type === "chain") {
    const id = q.get("id");
    const c = canon.chains.find((x) => x.id === id);
    if (!c) return null;
    const p = canon.packs[c.pack];
    return {
      type: "chain", eyebrow: `Karma chain · ${p.title} · ${c.links.length} hops`,
      title: `${c.steps[0][0]} → ${c.steps[c.steps.length - 1][0]}`,
      steps: c.steps.map((s) => ({ label: s[0], locus: s[2] ?? undefined })),
      stats: [{ value: fmt(c.links.length), label: "Hops" }, { value: `${Math.round((c.explicit_ratio ?? 0) * 100)}%`, label: "Explicit" }],
      accent: p.accent ?? undefined, footer,
    };
  }
  if (type === "pack") {
    const p = canon.packBySlug.get(q.get("slug") ?? "");
    if (!p) return null;
    const c = p.counts;
    return {
      type: "pack", eyebrow: p.title_sa ?? p.tradition ?? "Sacred Text", title: p.title, subtitle: p.thesis,
      stats: [{ value: fmt(c.spine_verses), label: "Verses" }, { value: fmt(c.entities), label: "Entities" },
        { value: fmt(c.edges), label: "Cited connections" }, ...(c.karma_chains ? [{ value: fmt(c.karma_chains), label: "Karma chains" }] : [])],
      accent: p.accent ?? undefined, footer,
    };
  }
  if (type === "path") {
    const from = q.get("from"), to = q.get("to");
    if (!from || !to) return null;
    const p = canon.findPath(from, to);
    if (!p.hops.length) return null;
    // the arc draws the figures, places and concepts; a verse node's address rides on the hop that reaches past it
    const steps = [];
    let carry = null;
    p.nodes.forEach((n, i) => {
      const loc = i ? p.hops[i - 1].locus : n.first_locus ?? null;
      if (n.type === "verse") { carry = carry ?? n.id; return; }
      steps.push({ label: n.type === "hub" ? n.label : `${n.label}${n.text ? ` · ${n.text}` : ""}`, locus: carry ?? loc ?? undefined });
      carry = null;
    });
    return {
      type: "chain", eyebrow: `Sūtra Path · ${p.hops.length} hops · ${(p.texts ?? []).length} Sacred Texts`,
      title: `${cap(p.from.label)} → ${cap(p.to.label)}`, steps,
      stats: [{ value: fmt(p.hops.length), label: "Hops" }, { value: fmt((p.texts ?? []).length), label: "Sacred Texts" }], footer,
    };
  }
  if (type === "concept") {
    const i = conceptIndex(canon, q.get("hub"));
    if (i < 0) return null;
    const h = canon.hubDetail(i);
    const texts = conceptTexts(canon, h);
    return {
      type: "hub", eyebrow: `Concept Evolution · across ${texts.length} Sacred Texts`, title: h.label,
      dev: canon.hubs[i].dev ?? undefined, subtitle: texts.join(" → "),
      stats: [{ value: fmt(texts.length), label: "Sacred Texts" }, { value: fmt(h.members.length), label: "Members" }],
      bridges: h.members.map((m) => m.locus).filter(Boolean).slice(0, 4), footer,
    };
  }
  if (type === "page") {
    const page = PAGES[q.get("page") ?? ""];
    if (!page) return null;
    return { type: "page", eyebrow: "Viśvarūpa", title: page[0].replace(/ · Viśvarūpa$/, ""), subtitle: page[1], footer };
  }
  return null;
}
