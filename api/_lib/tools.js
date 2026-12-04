// The six grounded MCP tools: JSON-Schema definitions, argument checks, and the Markdown every answer carries next to
// its structured JSON. Each answer names its verse loci and canonical visvarupa links so an agent can cite them.
import { ToolError } from "./canon.js";

const RO = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const str = (description) => ({ type: "string", description });

export const TOOLS = [
  {
    name: "search_canon",
    title: "Search the Sacred Texts",
    description: "Search all Sacred Texts of Viśvarūpa (Mahābhārata, Rāmāyaṇa, Vedas, Upaniṣads, Bhagavad Gītā, Kashmir Śaivism, "
      + "Aṣṭāvakra Gītā, Devī Māhātmya, Yoga Sūtras) for entities, cross-text hubs, named episodes and karma chains. Matching is "
      + "diacritic- and spelling-insensitive (krishna → Kṛṣṇa, bhishma → Bhīṣma, sakti → Śakti; Devanāgarī also works). Returns ids "
      + "to pass to the other tools, each with its first cited verse and a canonical link.",
    inputSchema: {
      type: "object",
      properties: {
        query: str("A name, epithet, concept, episode or chain words, e.g. \"Bhishma\", \"maya\", \"Karna curse\", \"शक्ति\""),
        text: str("Optional: limit to one Sacred Text by id, slug or name (mbh, ramayana, bhagavad-gita, upan, vedas, trika, ashta, devi, yoga)"),
        kind: str("Optional: person, place, concept, event, group, object, practice, story, … or hub / episode / chain"),
        limit: { type: "integer", minimum: 1, maximum: 50, default: 10, description: "Maximum results (default 10)" },
      },
      required: ["query"],
      additionalProperties: false,
    },
    annotations: { title: "Search the Sacred Texts", ...RO },
  },
  {
    name: "get_verse",
    title: "Get a verse",
    description: "One verse by its address (corpus:path), e.g. bg:2.19, ys:1.2, mbh:6.24.47, vr:2.64.53, up:katha.1.2.19, rv:1.164.20, "
      + "dm:1.1, ag:1.1, ks:ss.1.1. Returns the exact Sanskrit (Devanāgarī + IAST) where the source may be redistributed, the "
      + "Indian public-domain English where one exists (Ganguli, Dutt, Vivekananda; verse- or section-aligned, as labelled), the "
      + "speaker and narrative frame, every entity linked to the verse, cross-text parallels, karma-chain hops standing on it, "
      + "and the canonical reader link. Unknown or out-of-range addresses return a clear error.",
    inputSchema: {
      type: "object",
      properties: { locus: str("Verse address corpus:path ending in a verse number, e.g. \"bg:2.19\"") },
      required: ["locus"],
      additionalProperties: false,
    },
    annotations: { title: "Get a verse", ...RO },
  },
  {
    name: "get_entity_network",
    title: "Entity network",
    description: "Profile and verse-cited network of one entity (figure, place, concept, event…): its first cited verse, its strongest "
      + "connections with the exact verse each stands on, its cross-text hub (the same figure in other Sacred Texts), and homonym "
      + "notes that keep different figures of one name apart (the Vedic Sītā, the Furrow, is not the Rāmāyaṇa's Sītā). Accepts an "
      + "entity id from search_canon (mbh:person/bhishma) or a name.",
    inputSchema: {
      type: "object",
      properties: {
        entity_id: str("Entity id such as \"mbh:person/bhishma\" or \"ram:person/sita\", or a name (\"Bhishma\")"),
        limit: { type: "integer", minimum: 1, maximum: 40, default: 15, description: "Maximum connections (default 15)" },
      },
      required: ["entity_id"],
      additionalProperties: false,
    },
    annotations: { title: "Entity network", ...RO },
  },
  {
    name: "compare_concept",
    title: "Compare a concept across texts",
    description: "Resolve a shared cross-text hub (Māyā, Śakti, Dharma, Ātman, Puruṣa, Yoga, Brahman, Janaka, Śiva, Indra, …) and show "
      + "how each Sacred Text that attests it names it: the entity in that text, the verse it is anchored to (with its Sanskrit "
      + "where redistributable), its strongest verse-cited ties there, doctrinal bridges, verification status and curated notes.",
    inputSchema: {
      type: "object",
      properties: { concept: str("A concept, figure or place name, or a hub id like \"canon:concept/maya\"") },
      required: ["concept"],
      additionalProperties: false,
    },
    annotations: { title: "Compare a concept across texts", ...RO },
  },
  {
    name: "trace_karma_chain",
    title: "Trace a karma chain",
    description: "Find a Karma Chain (curses, boons, vows, dharma conflicts and what they set in motion) by id (mbh:chain-001) or by "
      + "words in it (\"Karna curse\", \"Amba\", \"Dasharatha boon\") and return every step and hop in order, each hop with its "
      + "causal mark (explicit / implied), review status, verse locus and quotation.",
    inputSchema: {
      type: "object",
      properties: { query_or_id: str("A chain id (\"mbh:chain-001\", \"ram:chain-012\") or words from the chain") },
      required: ["query_or_id"],
      additionalProperties: false,
    },
    annotations: { title: "Trace a karma chain", ...RO },
  },
  {
    name: "find_sutra_path",
    title: "Find the thread (sūtra) between two",
    description: "The shortest verse-cited path joining any two figures, places or concepts across all Sacred Texts (e.g. Bhīṣma → "
      + "Naciketas, Arjuna → Śiva). Dijkstra over the compiled graph with a hub penalty, so the path prefers specific ties over "
      + "\"both stand near the most famous name\". Every hop returns its predicate, the verse locus it stands on and whether it "
      + "crosses texts (via a cross-text hub or a parallel verse).",
    inputSchema: {
      type: "object",
      properties: {
        from: str("Start: a name, entity id, hub id (canon:…) or verse locus"),
        to: str("End: a name, entity id, hub id (canon:…) or verse locus"),
      },
      required: ["from", "to"],
      additionalProperties: false,
    },
    annotations: { title: "Find the thread between two", ...RO },
  },
];
export const TOOL_NAMES = new Set(TOOLS.map((t) => t.name));

function need(args, key) {
  const v = args?.[key];
  if (typeof v !== "string" || !v.trim()) throw new ToolError(`Missing required argument “${key}” (a non-empty string).`);
  return v.trim();
}
const optStr = (args, key) => (typeof args?.[key] === "string" && args[key].trim() ? args[key].trim() : undefined);
const optInt = (args, key) => (args?.[key] === undefined || args?.[key] === null ? undefined : Number.parseInt(args[key], 10) || undefined);

/** Run one tool → { data, text } (structured JSON + Markdown). Throws ToolError for user-facing failures. */
export async function runTool(canon, name, args = {}) {
  switch (name) {
    case "search_canon": {
      const query = need(args, "query");
      const results = canon.search(query, { text: optStr(args, "text"), kind: optStr(args, "kind"), limit: optInt(args, "limit") });
      const data = { query, results, count: results.length, site: canon.site };
      return { data, text: mdSearch(data) };
    }
    case "get_verse": {
      const data = await canon.getVerse(need(args, "locus"));
      return { data, text: mdVerse(data) };
    }
    case "get_entity_network": {
      const data = await canon.getEntityNetwork(need(args, "entity_id"), { limit: optInt(args, "limit") });
      return { data, text: data.hub && data.appearances ? mdConcept(data) : data.locus ? mdVerse(data) : mdEntity(data) };
    }
    case "compare_concept": {
      const data = await canon.compareConcept(need(args, "concept"));
      return { data, text: mdConcept(data) };
    }
    case "trace_karma_chain": {
      const data = await canon.traceKarmaChain(need(args, "query_or_id"));
      return { data, text: mdChain(data) };
    }
    case "find_sutra_path": {
      const data = canon.findPath(need(args, "from"), need(args, "to"));
      return { data, text: mdPath(data) };
    }
    default:
      throw new ToolError(`Unknown tool “${name}”.`, [...TOOL_NAMES]);
  }
}

// ---------------------------------------------------------------- markdown
const CITE = "Source: Viśvarūpa · graph data CC BY 4.0 · cite the verse locus and the link.";
const link = (label, url) => (url ? `[${label}](${url})` : label);
const loc = (l, url) => (l ? link(`\`${l}\``, url) : "");
const human = (p) => String(p).toLowerCase().replace(/_/g, " ").replace(/^co (occurs|cited)/, "co-$1");

function mdSearch(d) {
  if (!d.results.length) return `No match for **${d.query}** in the Sacred Texts. Try another spelling (diacritics are optional).\n\n${CITE}`;
  const rows = d.results.map((r, i) => {
    const where = r.type === "hub" ? `cross-text hub · ${r.texts.join(", ")}` : `${r.kind} · ${r.text}`;
    const first = r.first_locus ? ` · first cited ${loc(r.first_locus)}` : r.from ? ` · ${loc(r.from)}${r.to ? `–\`${r.to}\`` : ""}` : "";
    return `${i + 1}. ${link(`**${r.label}**`, r.url)} — ${where}${first} · id \`${r.id}\``;
  });
  return `### Search: “${d.query}”\n\n${rows.join("\n")}\n\n${CITE}`;
}

function mdVerse(d) {
  const out = [`### ${d.label} · ${link(`\`${d.locus}\``, d.url)}`];
  const ch = [d.chapter.book, d.chapter.name].filter(Boolean).filter((x, i, a) => a.indexOf(x) === i).join(" · ");
  if (ch) out.push(`*${ch}*${d.chapter.verses ? ` · verse ${d.verse} of ${d.chapter.verses}` : ""}`);
  if (d.speaker?.speaker) {
    out.push(`**Speaker:** ${d.speaker.speaker}${d.speaker.addressee ? ` → ${d.speaker.addressee}` : ""}`
      + `${d.speaker.narrated_within ? ` (within ${d.speaker.narrated_within}'s narration)` : ""}`);
  }
  if (d.sanskrit) {
    if (d.sanskrit.devanagari) out.push(`> ${d.sanskrit.devanagari.replace(/\n/g, "\n> ")}`);
    if (d.sanskrit.iast) out.push(`> *${d.sanskrit.iast.replace(/\n/g, "*\n> *")}*`);
    if (d.sanskrit.source) out.push(`<sub>Sanskrit: ${d.sanskrit.source}${d.sanskrit.licence ? ` (${d.sanskrit.licence})` : ""}</sub>`);
  } else if (d.sanskrit_note) out.push(`*${d.sanskrit_note}*`);
  const section = (e) => `**English** (${e.translator}, public domain; ${e.note}${e.via ? ` Reached through the parallel ${e.via.label}.` : ""})`
    + `\n${e.section ? `*${e.section}* — ` : ""}${e.excerpt} ${link("read the section", e.url)}`;
  if (d.english) {
    if (d.english.alignment === "verse") {
      const by = d.english.kind === "study"
        ? "Study rendering · Viśvarūpa: written from the Sanskrit above through Viśvarūpa's gloss workqueue, CC BY 4.0, under review"
        : `${d.english.translator}${d.english.licence ? `, ${d.english.licence}` : ", public domain"}`;
      out.push(`**English** (${by}): ${d.english.text}`);
    } else out.push(section(d.english));
  }
  if (d.english_section) out.push(section(d.english_section));
  if (d.linked_entities.length) {
    const by = new Map();
    for (const e of d.linked_entities) (by.get(e.predicate) ?? by.set(e.predicate, []).get(e.predicate)).push(link(e.label, e.url) + (e.review ? " *(review)*" : ""));
    out.push(`**Linked entities:**\n${[...by].map(([p, xs]) => `- ${human(p)}: ${xs.join(", ")}`).join("\n")}`);
  }
  if (d.parallels.length) {
    out.push(`**Across the canon:**\n${d.parallels.slice(0, 12).map((p) => `- ${human(p.predicate)}${p.direction === "incoming" ? " (from)" : ""} `
      + `${link(p.other_label, p.url)} \`${p.other}${p.other_to ? `–${p.other_to}` : ""}\`${p.kind ? ` · ${p.kind}` : ""}${p.why ? ` — ${p.why}` : ""}`).join("\n")}`);
  }
  if (d.karma_chains.length) out.push(`**Karma-chain hops on this verse:**\n${d.karma_chains.slice(0, 6).map((c) => `- ${link(c.hop ?? c.title, c.url)}${c.causal ? ` (${c.causal})` : ""}`).join("\n")}`);
  if (d.first_cited_here.length) out.push(`**First cited here:** ${d.first_cited_here.map((e) => link(e.label, e.url)).join(", ")}`);
  out.push(`${link("Open in the Viśvarūpa reader", d.url)}\n\n${CITE}`);
  return out.join("\n\n");
}

function mdEntity(d) {
  const out = [`### ${link(d.label, d.url)} · ${d.kind} · ${d.text.title}`, `id \`${d.id}\` · ${d.cited_edges.toLocaleString("en-US")} cited edges`
    + (d.first_cited ? ` · first cited ${loc(d.first_cited.locus, d.first_cited.url)} (${d.first_cited.label})` : "")];
  if (d.connections.length) {
    out.push(`**Connections** (strongest first; each stands on the verse shown):\n${d.connections.map((c) => `- ${c.statement}`
      + `${c.locus ? ` — ${loc(c.locus, c.verse_url)}` : ""}${c.review ? " *(review)*" : ""}`).join("\n")}`);
  }
  if (d.hub) {
    const others = d.hub.members.filter((m) => m.id !== d.id);
    out.push(`**Cross-text hub:** ${link(d.hub.label, d.hub.url)} (${d.hub.status})${d.hub.note ? ` — ${d.hub.note}` : ""}`
      + `${d.hub.homonym_note ? `\n*Under review: ${d.hub.homonym_note}.*` : ""}`
      + (others.length ? `\n${others.map((m) => `- ${link(m.label ?? m.id, m.url)} in ${m.text ?? "?"}${m.locus ? ` — ${loc(m.locus, m.verse_url)}` : ""}`).join("\n")}` : ""));
  }
  if (d.homonyms.length) out.push(`**Same name, checked:**\n${d.homonyms.map((h) => `- ${link(h.label, h.url)} (${h.text}, \`${h.id}\`): ${h.note}`).join("\n")}`);
  out.push(CITE);
  return out.join("\n\n");
}

function mdConcept(d) {
  const h = d.hub;
  const out = [`### ${link(h.label, h.url)} across ${h.texts} Sacred Texts`, `Cross-text hub \`${h.id}\` · ${h.kind} · ${h.status}`
    + (h.note ? `\n\n${h.note}` : "") + (h.homonym_note ? `\n\n*Under review — same name, possibly different figures: ${h.homonym_note}.*` : "")];
  for (const a of d.appearances) {
    if (!a.entity) continue;
    const lines = [`#### ${a.text} — ${link(a.entity.label, a.entity.url)}${a.status === "review" ? " *(review)*" : ""}`];
    if (a.locus) lines.push(`Anchored at ${loc(a.locus, a.verse_url)} (${a.verse_label})`);
    if (a.verse?.devanagari) lines.push(`> ${a.verse.devanagari.replace(/\n/g, " ")}`);
    if (a.verse?.iast) lines.push(`> *${a.verse.iast.replace(/\n/g, " ")}*`);
    if (a.verse?.english) lines.push(`> ${a.verse.english}`);
    if (a.connections.length) lines.push(a.connections.map((c) => `- ${c.statement}${c.locus ? ` — ${loc(c.locus, c.verse_url)}` : ""}`).join("\n"));
    out.push(lines.join("\n\n"));
  }
  if (d.doctrinal_bridges.length) {
    out.push(`**Doctrinal and textual bridges:**\n${d.doctrinal_bridges.slice(0, 10).map((b) => `- ${human(b.predicate)} ${link(b.other_label, b.url)}`
      + `${b.why ? ` — ${b.why}` : ""}${b.quote ? ` (“${b.quote}”)` : ""}${b.status === "review" ? " *(review)*" : ""}`).join("\n")}`);
  }
  if (d.kept_apart.length) out.push(`**Kept apart (same name, different figure):**\n${d.kept_apart.map((k) => `- ${link(k.label, k.url)} (${k.text}): ${k.why}`).join("\n")}`);
  out.push(CITE);
  return out.join("\n\n");
}

function mdChain(d) {
  const out = [`### Karma chain ${link(`\`${d.id}\``, d.url)} · ${d.text.title}`, `**${d.title}**`,
    `${d.hops.length} hops · ${Math.round((d.explicit_ratio ?? 0) * 100)}% explicit`];
  out.push(d.steps.map((s) => `${s.n}. **${s.label}** (${s.kind})${s.locus ? ` — ${loc(s.locus, s.verse_url)}` : ""}`).join("\n"));
  out.push(`**Hops:**\n${d.hops.map((h) => `- ${h.from} —*${human(h.predicate)}*→ ${h.to} · ${h.causal ?? "unmarked"}${h.status === "review" ? " · review" : ""}`
    + `${h.locus ? ` — ${loc(h.locus, h.verse_url)}` : ""}${h.quote ? `\n  > *${h.quote}*` : ""}`).join("\n")}`);
  if (d.other_matches?.length) out.push(`Other matching chains: ${d.other_matches.slice(0, 5).map((c) => `\`${c.id}\``).join(", ")}`);
  out.push(CITE);
  return out.join("\n\n");
}

function mdPath(d) {
  if (!d.hops.length) return `### ${d.from.label} → ${d.to.label}\n\n${d.note ?? "No path."}\n\n${CITE}`;
  const out = [`### The thread from ${link(d.from.label, d.from.url)} to ${link(d.to.label, d.to.url)}`,
    `${d.hops.length} hops · texts: ${d.texts.join(", ") || "—"} · cost ${d.cost} · ${d.ms} ms`];
  out.push(d.hops.map((h) => `${h.n}. ${h.statement}${h.locus ? ` — ${loc(h.locus, h.verse_url)}` : ""}${h.cross_text ? " ↔" : ""}${h.review ? " *(review)*" : ""}`).join("\n"));
  out.push(`↔ crosses Sacred Texts (a verified hub or a parallel verse). ${CITE}`);
  return out.join("\n\n");
}

// ---------------------------------------------------------------- resources (read-only Markdown views)
export function resourceList(canon) {
  return [
    { uri: "visvarupa://canon", name: "canon", title: "Viśvarūpa: the canon", mimeType: "text/markdown",
      description: "Every Sacred Text with live counts, the tools and the citation licence" },
    { uri: "visvarupa://hubs", name: "hubs", title: "Cross-text hubs", mimeType: "text/markdown",
      description: `All ${canon.hubs.length} hubs that join one figure, place or concept across texts` },
    ...canon.packs.map((p) => ({ uri: `visvarupa://text/${p.slug}`, name: p.slug, title: p.title, mimeType: "text/markdown",
      description: `${p.title}: corpora, counts, sources and licences` })),
  ];
}
export const RESOURCE_TEMPLATES = [
  { uriTemplate: "visvarupa://verse/{locus}", name: "verse", title: "A verse by locus", mimeType: "text/markdown", description: "Same as get_verse" },
  { uriTemplate: "visvarupa://entity/{id}", name: "entity", title: "An entity network", mimeType: "text/markdown", description: "Same as get_entity_network" },
  { uriTemplate: "visvarupa://concept/{concept}", name: "concept", title: "A concept across texts", mimeType: "text/markdown", description: "Same as compare_concept" },
  { uriTemplate: "visvarupa://chain/{id}", name: "chain", title: "A karma chain", mimeType: "text/markdown", description: "Same as trace_karma_chain" },
];

export async function readResource(canon, uri) {
  const u = String(uri ?? "");
  const m = /^visvarupa:\/\/([a-z]+)(?:\/(.+))?$/.exec(u);
  if (!m) throw new ToolError(`Unknown resource “${u}”.`);
  const [, kind, raw] = m;
  const arg = raw ? decodeURIComponent(raw) : "";
  const fmt = (n) => Number(n ?? 0).toLocaleString("en-US");
  if (kind === "canon") {
    const t = canon.ix.totals;
    return `# Viśvarūpa\n\n${t.texts} Sacred Texts · ${fmt(t.verses)} verses · ${fmt(t.entities)} entities · ${fmt(t.connections)} cited connections · `
      + `${fmt(t.multi_text_hubs)} multi-text hubs · ${fmt(t.karma_chains)} karma chains\n\n`
      + canon.packs.map((p) => `- **${p.title}** (\`${p.id}\`, corpora ${p.corpora.map((c) => `\`${c.id}\``).join(", ")}): `
        + `${fmt(p.counts.spine_verses)} verses, ${fmt(p.counts.entities)} entities — ${canon.packUrl(p.slug)}`).join("\n")
      + `\n\nTools: ${TOOLS.map((x) => `\`${x.name}\``).join(", ")}.\n\n${CITE}`;
  }
  if (kind === "hubs") {
    return `# Cross-text hubs (${canon.hubs.length})\n\n` + canon.hubs.map((h) => `- \`${h.id}\` **${h.label}** · ${h.kind} · ${h.packs} texts · ${h.status}`).join("\n");
  }
  if (kind === "text") {
    const p = canon.packBySlug.get(arg) ?? canon.resolvePack(arg);
    if (!p) throw new ToolError(`Unknown Sacred Text “${arg}”.`);
    return `# ${p.title}\n\n${p.thesis}\n\n- id \`${p.id}\` · ${p.tradition ?? ""}\n- corpora: ${p.corpora.map((c) => `\`${c.id}\` ${c.title} (${c.levels.join(" › ")})`).join("; ")}`
      + `\n- ${fmt(p.counts.spine_verses)} verses, ${fmt(p.counts.cited_verses)} cited, ${fmt(p.counts.entities)} entities, ${fmt(p.counts.edges)} connections`
      + `${p.counts.karma_chains ? `, ${fmt(p.counts.karma_chains)} karma chains` : ""}\n\n## Sources\n\n`
      + p.sources.map((s) => `- ${s.title}${s.licence ? ` — ${s.licence}` : ""}${s.redistribute === false ? " (not redistributed: cited by address only)" : ""}${s.url ? ` — ${s.url}` : ""}`).join("\n")
      + `\n\n${canon.packUrl(p.slug)}`;
  }
  const tool = { verse: ["get_verse", "locus"], entity: ["get_entity_network", "entity_id"], concept: ["compare_concept", "concept"],
    chain: ["trace_karma_chain", "query_or_id"] }[kind];
  if (!tool || !arg) throw new ToolError(`Unknown resource “${u}”.`);
  return (await runTool(canon, tool[0], { [tool[1]]: arg })).text;
}

// ---------------------------------------------------------------- prompts (slash commands in MCP clients)
export const PROMPTS = [
  { name: "compare_across_texts", title: "Compare a concept across the Sacred Texts",
    description: "Ask how one concept is treated across every Sacred Text, citing every verse",
    arguments: [{ name: "concept", description: "e.g. Māyā, Śakti, Dharma, Ātman", required: true }] },
  { name: "explain_verse", title: "Explain a verse with its parallels",
    description: "Read one verse with its Sanskrit, public-domain English, speaker and parallels",
    arguments: [{ name: "locus", description: "e.g. bg:2.19", required: true }] },
  { name: "thread_between", title: "Find the thread between two figures",
    description: "Trace the verse-cited path between two figures or concepts",
    arguments: [{ name: "from", description: "e.g. Bhīṣma", required: true }, { name: "to", description: "e.g. Naciketas", required: true }] },
];
export function getPrompt(name, args = {}) {
  const a = (k) => String(args?.[k] ?? "").trim() || `<${k}>`;
  const text = {
    compare_across_texts: `Using the Viśvarūpa tools (compare_concept first, then get_verse for the key loci), compare how ${a("concept")} is treated across the Sacred Texts that attest it. Cite every verse by its locus and Viśvarūpa link, quote only what the tools return, and note any homonyms the tools flag.`,
    explain_verse: `Using Viśvarūpa's get_verse, read ${a("locus")}: give the Sanskrit, the public-domain English (say whether it is verse- or section-aligned), the speaker and frame, and its cross-text parallels. Cite every locus with its link.`,
    thread_between: `Using Viśvarūpa's find_sutra_path, trace the verse-cited thread from ${a("from")} to ${a("to")}. Explain each hop and cite the verse it stands on; open key verses with get_verse.`,
  }[name];
  if (!text) throw new ToolError(`Unknown prompt “${name}”.`);
  return { description: PROMPTS.find((p) => p.name === name).description, messages: [{ role: "user", content: { type: "text", text } }] };
}
