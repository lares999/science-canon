// Route-aware share metadata. Crawlers do not run the SPA, so vercel.json sends link-preview bots (WhatsApp,
// Twitterbot, LinkedInBot, Discordbot, Slackbot, TelegramBot, facebookexternalhit, …) to /api/meta, which returns the
// real index.html with this route's og:title / og:description / og:image (an /api/og card). People never come here:
// they get the static index.html straight from the CDN.
import { parseLocus } from "./canon.js";
import { conceptIndex, conceptTexts } from "./ogspec.js";
import { cap, PAGES } from "./pages.js";

const fmt = (n) => Number(n ?? 0).toLocaleString("en-US");
const clip = (s, n) => {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1).replace(/\s+\S*$/, "")}…` : t;
};
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export { PAGES } from "./pages.js";

/** {title, description, image, url} for an app path + query (anything unknown → the home card) */
export async function routeMeta(canon, pathname, params) {
  const site = canon.site;
  const seg = String(pathname || "/").split("/").filter(Boolean).map((s) => { try { return decodeURIComponent(s); } catch { return s; } });
  const t = canon.ix.totals;
  const home = {
    title: "Viśvarūpa · The Cosmic Form of Indian Knowledge",
    description: `${t.texts} Sacred Texts · ${fmt(t.verses)} verses · ${fmt(t.connections)} cited connections in one open knowledge graph. Every connection cites the Sanskrit verse it stands on.`,
    image: canon.ogUrl({ type: "home" }), url: `${site}/`,
  };
  const url = `${site}${pathname}${params.toString() ? `?${params}` : ""}`;
  try {
    if (!seg.length) {
      const hub = params.get("hub");
      if (hub && canon.hubIx.has(hub)) return await hubMeta(canon, hub, url);
      return home;
    }
    if (seg[0] === "explore" && seg[1]) {
      const p = canon.packBySlug.get(seg[1]);
      if (!p) return home;
      const v = params.get("v");
      if (v && parseLocus(v)) {
        const d = await canon.getVerse(v);
        const words = d.sanskrit?.iast ?? d.english?.text ?? d.linked_entities.slice(0, 6).map((e) => e.label).join(" · ");
        const who = d.speaker?.speaker ? `${d.speaker.speaker}${d.speaker.addressee ? ` → ${d.speaker.addressee}` : ""}: ` : "";
        return { title: `${d.label} · Viśvarūpa`, description: clip(`${who}${words}${d.parallels.length ? ` · ↔ ${d.parallels.slice(0, 2).map((x) => x.other).join(", ")}` : ""}`, 200),
          image: canon.ogUrl({ type: "verse", locus: d.locus }), url };
      }
      // an entity id is pack:kind/slug; the platform may decode its %2F before the rewrite, so rejoin the two halves
      const fi = seg.indexOf("focus");
      const eid = fi > 0 ? [seg[fi + 1], `${seg[fi + 1]}/${seg[fi + 2]}`].find((x) => x && canon.entIx.has(x)) : undefined;
      if (eid) {
        const e = canon.entity(canon.entIx.get(eid));
        const hub = e.hub ? canon.hubDetail(canon.hubIx.get(e.hub)) : null;
        const also = hub ? [...new Set(hub.members.map((m) => m.text).filter((x) => x && x !== p.title))] : [];
        return { title: `${e.label} · ${p.title} · Viśvarūpa`,
          description: clip(`${e.kind} in the ${p.title} · ${fmt(e.cited_edges)} verse-cited connections${e.first_locus ? ` · first cited ${e.first_locus}` : ""}${also.length ? ` · also in ${also.join(", ")}` : ""}`, 200),
          image: canon.ogUrl({ type: "entity", id: e.id }), url };
      }
      const chain = params.get("chain");
      if (chain) return await chainMeta(canon, `${p.id}:${chain}`, url) ?? packMeta(canon, p, url);
      return packMeta(canon, p, url);
    }
    if (seg[0] === "chains") {
      const p = seg[1] ? canon.packBySlug.get(seg[1]) : null;
      if (p && seg[2]) return await chainMeta(canon, `${p.id}:${seg[2]}`, url) ?? packMeta(canon, p, url);
    }
    if (seg[0] === "paths") {
      const from = params.get("from"), to = params.get("to");
      if (from && to) {
        const p = canon.findPath(from, to);
        if (p.hops.length) {
          return { title: `Sūtra Path: ${cap(p.from.label)} → ${cap(p.to.label)} · Viśvarūpa`,
            description: clip(`${p.hops.length} verse-cited hops across ${(p.texts ?? []).join(", ")}: ${p.nodes.filter((n) => n.type !== "verse").map((n) => n.label).join(" → ")}`, 220),
            image: canon.ogUrl({ type: "path", from, to }), url };
        }
      }
    }
    if (seg[0] === "concepts" && seg[1]) {
      // a hub id whose "/" the platform decoded arrives as two segments: rejoin them
      const i = conceptIndex(canon, seg.length > 2 ? seg.slice(1).join("/") : seg[1]);
      if (i >= 0) {
        const h = canon.hubDetail(i);
        const texts = conceptTexts(canon, h);
        return { title: `${h.label} across ${texts.length} Sacred Texts · Concept Evolution · Viśvarūpa`,
          description: clip(`${canon.hubs[i].dev ? `${canon.hubs[i].dev} · ` : ""}${texts.join(" → ")}${h.note ? ` · ${h.note}` : ""}`, 220),
          image: canon.ogUrl({ type: "concept", hub: canon.hubSlug(h.id) }), url };
      }
    }
    if (seg[0] === "observatory" || seg[0] === "cosmos") seg[0] = "cosmos";
    if (PAGES[seg[0]]) {
      const [title, description] = PAGES[seg[0]];
      return { title, description, image: canon.ogUrl({ type: "page", page: seg[0] }), url };
    }
  } catch {
    /* a stale or malformed deep link still unfurls as the home card */
  }
  return home;
}

function packMeta(canon, p, url) {
  const c = p.counts;
  return { title: `${p.title} · Viśvarūpa`,
    description: clip(`${p.thesis} · ${fmt(c.spine_verses)} verses · ${fmt(c.entities)} entities · ${fmt(c.edges)} cited connections`, 220),
    image: canon.ogUrl({ type: "pack", slug: p.slug }), url };
}
async function hubMeta(canon, id, url) {
  const h = canon.hubDetail(canon.hubIx.get(id));
  const texts = [...new Set(h.members.map((m) => m.text).filter(Boolean))];
  return { title: `${h.label} across ${texts.length} Sacred Texts · Viśvarūpa`,
    description: clip(`${h.note ? `${h.note} · ` : ""}${texts.join(" · ")}`, 220), image: canon.ogUrl({ type: "hub", id }), url };
}
async function chainMeta(canon, id, url) {
  const c = canon.chains.find((x) => x.id === id);
  if (!c) return null;
  return { title: `${clip(canon.chainTitle(c), 90)} · Viśvarūpa`,
    description: `Karma chain · ${canon.packs[c.pack].title} · ${c.links.length} hops, every hop verse-cited (${c.steps[0]?.[2] ?? ""} → ${c.steps[c.steps.length - 1]?.[2] ?? ""}).`,
    image: canon.ogUrl({ type: "chain", id }), url };
}

/** index.html with this route's tags in place of the home-page share tags */
export function injectMeta(html, m) {
  const tags = [
    `<title>${esc(m.title)}</title>`,
    `<meta name="description" content="${esc(m.description)}" />`,
    `<link rel="canonical" href="${esc(m.url)}" />`,
    `<meta property="og:type" content="website" />`, `<meta property="og:site_name" content="Viśvarūpa" />`,
    `<meta property="og:locale" content="en_IN" />`,
    `<meta property="og:url" content="${esc(m.url)}" />`, `<meta property="og:title" content="${esc(m.title)}" />`,
    `<meta property="og:description" content="${esc(m.description)}" />`,
    `<meta property="og:image" content="${esc(m.image)}" />`, `<meta property="og:image:secure_url" content="${esc(m.image)}" />`,
    `<meta property="og:image:type" content="image/png" />`,
    `<meta property="og:image:width" content="1200" />`, `<meta property="og:image:height" content="630" />`,
    `<meta property="og:image:alt" content="${esc(m.title)}" />`,
    `<meta name="twitter:card" content="summary_large_image" />`, `<meta name="twitter:title" content="${esc(m.title)}" />`,
    `<meta name="twitter:description" content="${esc(m.description)}" />`, `<meta name="twitter:image" content="${esc(m.image)}" />`,
    `<meta name="twitter:image:alt" content="${esc(m.title)}" />`,
  ].join("\n    ");
  const cleaned = String(html)
    .replace(/<title>[\s\S]*?<\/title>\s*/i, "")
    .replace(/<meta\s+(?:property|name)="(?:og:[^"]+|twitter:[^"]+|description)"[^>]*>\s*/gi, "")
    .replace(/<link\s+rel="canonical"[^>]*>\s*/i, "")
    .replace(/<!--\s*share card[^>]*-->\s*/i, "");
  return cleaned.includes("</head>") ? cleaned.replace("</head>", `    ${tags}\n  </head>`) : `<!doctype html><html lang="en"><head>${tags}</head><body></body></html>`;
}
