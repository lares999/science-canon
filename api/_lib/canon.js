// The cross-canon query core behind the remote MCP server (api/mcp.js), the Open Graph cards (api/og.js) and the
// crawler meta tags (api/meta.js). It reads one compiled shard, web/public/data/api-index.json (pipeline/visvarupa/
// apiindex.py), plus the pack shards it already ships (text, books, frames, gloss, ego, chains) through a loader.
// Pure ESM, no Node built-ins: the same module runs in a Vercel function, in `node --test` and in a browser.
//
// Nothing here invents text: Sanskrit and English come verbatim from the compiled shards, every connection carries
// the verse locus it stands on, and names that are merely alike are reported as homonyms, never merged.

export const SITE_DEFAULT = "https://visvarupa.vercel.app";

/** A user-facing tool failure (bad locus, nothing found): the MCP layer returns it as an isError result. */
export class ToolError extends Error {
  constructor(message, hints = []) {
    super(message);
    this.hints = hints;
  }
}

// ---------------------------------------------------------------- folding (port of translit.match_key)
const FOLD = [["ṛ", "r"], ["ṝ", "r"], ["ś", "s"], ["ṣ", "s"], ["sh", "s"], ["ri", "r"], ["ch", "c"], ["ṃ", "m"],
  ["ṁ", "m"], ["ḥ", ""], ["aa", "a"], ["ee", "i"], ["oo", "u"]];

/** Aggressive name key shared with the compiler: Bhīṣma / Bhishma / bhIShma → "bhisma"; Kṛṣṇa / krishna → "krsna". */
export function fold(s) {
  let t = String(s ?? "").normalize("NFC").toLowerCase();
  for (const [a, b] of FOLD) t = t.split(a).join(b);
  return t.normalize("NFKD").replace(/\p{M}/gu, "").replace(/[^a-z0-9]/g, "");
}

const DEV_CONS = {
  क: "k", ख: "kh", ग: "g", घ: "gh", ङ: "ṅ", च: "c", छ: "ch", ज: "j", झ: "jh", ञ: "ñ", ट: "ṭ", ठ: "ṭh", ड: "ḍ",
  ढ: "ḍh", ण: "ṇ", त: "t", थ: "th", द: "d", ध: "dh", न: "n", प: "p", फ: "ph", ब: "b", भ: "bh", म: "m", य: "y",
  र: "r", ल: "l", व: "v", श: "ś", ष: "ṣ", स: "s", ह: "h", ळ: "ḷ",
};
const DEV_VOW = { अ: "a", आ: "ā", इ: "i", ई: "ī", उ: "u", ऊ: "ū", ऋ: "ṛ", ॠ: "ṝ", ऌ: "ḷ", ए: "e", ऐ: "ai", ओ: "o", औ: "au" };
const DEV_SIGN = { "ा": "ā", "ि": "i", "ी": "ī", "ु": "u", "ू": "ū", "ृ": "ṛ", "ॄ": "ṝ", "ॢ": "ḷ", "े": "e", "ै": "ai", "ो": "o", "ौ": "au" };
const DEV_MARK = { "ं": "ṃ", "ः": "ḥ", "ँ": "m", "ऽ": "'", "।": ".", "॥": "." };

/** Minimal Devanāgarī → IAST, enough to let a query typed in Devanāgarī (माया, शक्ति) find its entity. */
export function devToIast(s) {
  const ch = [...String(s ?? "").normalize("NFC")];
  let out = "";
  for (let i = 0; i < ch.length; i++) {
    const c = ch[i];
    if (DEV_CONS[c]) {
      const n = ch[i + 1];
      if (n === "्") { out += DEV_CONS[c]; i++; }
      else if (DEV_SIGN[n]) { out += DEV_CONS[c] + DEV_SIGN[n]; i++; }
      else out += DEV_CONS[c] + "a";
    } else out += DEV_VOW[c] ?? DEV_SIGN[c] ?? DEV_MARK[c] ?? c;
  }
  return out;
}
const hasDev = (s) => /[ऀ-ॿ]/.test(s);
export const queryKey = (s) => fold(hasDev(s) ? devToIast(s) : s);

// ---------------------------------------------------------------- loci
const LOCUS = /^([a-z][a-z0-9-]*):([A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*)$/;

/** "mbh:6.24.47" → {corpus, path, parts, unit: "6.24", verse: "47"}; null when it is not a verse address. */
export function parseLocus(s) {
  const m = LOCUS.exec(String(s ?? "").trim());
  if (!m) return null;
  const parts = m[2].split(".");
  const verse = parts[parts.length - 1];
  if (!/^\d+[a-f]?$/.test(verse)) return null;
  return { locus: `${m[1]}:${m[2]}`, corpus: m[1], path: m[2], parts, unit: parts.slice(0, -1).join(".") || "_", verse };
}
/** chapter path of a locus (mbh:6.24.47 → 6.24, up:katha.1.2.19 → katha.1.2), as the web reader addresses it */
export function unitOf(locus) {
  const path = String(locus).split(":")[1] ?? "";
  return path.replace(/[a-f]+$/, "").split(".").slice(0, -1).join(".") || "_";
}
const sortKey = (locus) => (String(locus).split(":")[1] ?? "").split(".").map((p) => (/^\d+$/.test(p) ? Number(p) : p));
function cmpKey(a, b) {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i], y = b[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    if (x === y) continue;
    if (typeof x === "number" && typeof y === "number") return x - y;
    return String(x) < String(y) ? -1 : 1;
  }
  return 0;
}
function inRange(locus, from, to) {
  const c = locus.split(":")[0];
  if (!from.startsWith(c + ":") || !(to ?? from).startsWith(c + ":")) return false;
  const k = sortKey(locus);
  return cmpKey(sortKey(from), k) <= 0 && cmpKey(k, sortKey(to ?? from)) <= 0;
}

// ---------------------------------------------------------------- CRC-32 (zlib) for ego / prov buckets
const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
const ENC = new TextEncoder();
export function crc32(s) {
  let c = 0xffffffff;
  for (const b of ENC.encode(s)) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// ---------------------------------------------------------------- misc
const TRANSLATOR = { "src:kmg-en": "K. M. Ganguli", "src:mnd-ram-en": "M. N. Dutt", "src:mnd-mbh-en": "M. N. Dutt" };
const WEAK = new Set(["CO_OCCURS_WITH", "CO_CITED", "MENTIONS"]);
const fmt = (n) => Number(n ?? 0).toLocaleString("en-US");
const human = (p) => String(p).toLowerCase().replace(/_/g, " ").replace(/^co (occurs|cited)/, "co-$1");
const encSeg = (s) => encodeURIComponent(s).replace(/%3A/gi, ":");
const encQ = (s) => encodeURIComponent(s).replace(/%3A/gi, ":").replace(/%2F/gi, "/");
function excerpt(text, max = 900) {
  const t = String(text ?? "").replace(/\s+/g, " ").trim();
  if (t.length <= max) return { text: t, truncated: false };
  const cut = t.slice(0, max);
  const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("; "), cut.lastIndexOf("' "));
  return { text: (end > max * 0.5 ? cut.slice(0, end + 1) : cut.replace(/\s+\S*$/, "")) + " …", truncated: true };
}

/** binary min-heap of [priority, node] for Dijkstra */
class Heap {
  constructor() { this.p = []; this.n = []; }
  get size() { return this.p.length; }
  push(pri, node) {
    const { p, n } = this;
    let i = p.length;
    p.push(pri); n.push(node);
    while (i > 0) {
      const j = (i - 1) >> 1;
      if (p[j] <= pri) break;
      p[i] = p[j]; n[i] = n[j]; i = j;
    }
    p[i] = pri; n[i] = node;
  }
  pop() {
    const { p, n } = this;
    const top = [p[0], n[0]];
    const lp = p.pop(), ln = n.pop();
    if (p.length) {
      let i = 0;
      const L = p.length;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= L) break;
        if (c + 1 < L && p[c + 1] < p[c]) c++;
        if (p[c] >= lp) break;
        p[i] = p[c]; n[i] = n[c]; i = c;
      }
      p[i] = lp; n[i] = ln;
    }
    return top;
  }
}

// ================================================================ the canon
export class Canon {
  /** @param {any} index parsed api-index.json · @param {(path: string) => Promise<any|null>} loader data/ shard
   *  loader (null on 404) · @param {{site?: string}} [opts] */
  constructor(index, loader, opts = {}) {
    this.ix = index;
    this.load = loader;
    this.site = String(opts.site || index.site || SITE_DEFAULT).replace(/\/$/, "");
    const { packs, ents, hubs, verses, adj } = index;
    this.packs = packs;
    this.kinds = index.kinds;
    this.preds = index.preds;
    this.ents = ents;
    this.hubs = hubs;
    this.verses = verses;
    this.adj = adj;
    this.N = ents.length;
    this.H = hubs.length;
    this.V = verses.length;
    this.T = this.N + this.H + this.V;
    this.packById = new Map(packs.map((p) => [p.id, p]));
    this.packBySlug = new Map(packs.map((p) => [p.slug, p]));
    this.corpusPack = new Map();
    this.corpusTitle = new Map();
    for (const p of packs) for (const c of p.corpora) { this.corpusPack.set(c.id, p); this.corpusTitle.set(c.id, c.title); }
    this.entPack = new Uint16Array(this.N);
    packs.forEach((p, pi) => this.entPack.fill(pi, p.offset, p.offset + p.n));
    this.entIx = new Map(ents.map((e, i) => [e[0], i]));
    this.hubIx = new Map(hubs.map((h, i) => [h.id, i]));
    this.verseIx = new Map(verses.map((v, i) => [v, this.N + this.H + i]));
    this.labelKey = ents.map((e) => fold(e[1]));
    this.labelTok = ents.map((e) => e[1].split(/[\s\-–—,;()/·]+/).map(fold).filter(Boolean));
    this.aka = ents.map((e) => (e[7] ? e[7].split(" ") : []));
    this.hubKey = hubs.map((h) => fold(h.label));
    this.byKey = new Map();
    this.labelKey.forEach((k, i) => { if (k) (this.byKey.get(k) ?? this.byKey.set(k, []).get(k)).push(i); });
    // CSR adjacency over entities · hubs · verses
    const T = this.T;
    const deg = new Int32Array(T);
    for (const r of adj) { deg[r[0]]++; deg[r[1]]++; }
    const off = new Int32Array(T + 1);
    for (let i = 0; i < T; i++) off[i + 1] = off[i] + deg[i];
    const nbr = new Int32Array(off[T]), eix = new Int32Array(off[T]), fill = off.slice(0, T);
    adj.forEach((r, k) => {
      nbr[fill[r[0]]] = r[1]; eix[fill[r[0]]++] = k;
      nbr[fill[r[1]]] = r[0]; eix[fill[r[1]]++] = k;
    });
    Object.assign(this, { deg, off, nbr, eix });
    // hub-penalised node cost: a node that ties everything together (a Kṛṣṇa) costs more to pass through than a
    // specific one, so paths prefer the particular, verse-cited route over "both appear near the most famous name"
    this.pen = new Float64Array(T);
    for (let i = 0; i < T; i++) this.pen[i] = (i < this.N ? 12 : i < this.N + this.H ? 6 : 0) * Math.log1p(deg[i]);
    // textual bridges by verse
    this.textual = index.textual;
    this.textAt = new Map();
    this.textRanges = [];
    for (const t of index.textual) {
      if (t[3] || t[4]) this.textRanges.push(t);
      for (const x of [t[0], t[1]]) (this.textAt.get(x) ?? this.textAt.set(x, []).get(x)).push(t);
    }
    this.chains = index.chains;
    this.chainAt = new Map();
    for (const c of index.chains) for (const l of c.links) if (l[4]) (this.chainAt.get(l[4]) ?? this.chainAt.set(l[4], []).get(l[4])).push(c);
    this.episodes = index.episodes;
  }

  // ------------------------------------------------------------ urls
  verseUrl(locus) {
    const p = this.corpusPack.get(String(locus).split(":")[0]);
    return p ? `${this.site}/explore/${p.slug}/read/${encSeg(unitOf(locus))}?v=${encQ(locus)}` : null;
  }
  entityUrl(id) {
    const p = this.packById.get(String(id).split(":")[0]);
    return p ? `${this.site}/explore/${p.slug}/focus/${encSeg(id)}` : `${this.site}/?hub=${encQ(id)}`;
  }
  hubUrl(id) { return `${this.site}/?hub=${encQ(id)}`; }
  /** the Concept Evolution tapestry of a hub: /concepts/<slug> (the full id only when two hubs share a slug) */
  conceptUrl(id) { return `${this.site}/concepts/${encSeg(this.hubSlug(id))}`; }
  hubSlug(id) {
    const slug = String(id).split("/").pop();
    return this.hubs.filter((h) => h.id.endsWith(`/${slug}`)).length > 1 ? id : slug;
  }
  /** "maya" | "canon:concept/maya" | "person:janaka" → hub index (concepts win a shared slug), or -1 */
  hubBySlug(slugOrId) {
    const t = String(slugOrId ?? "").trim();
    if (this.hubIx.has(t)) return this.hubIx.get(t);
    const [kind, slug] = t.includes(":") && !t.startsWith("canon:") ? t.split(":") : [null, t];
    const hits = this.hubs.map((h, i) => [h, i]).filter(([h]) => h.id.endsWith(`/${slug}`) && (!kind || h.kind === kind));
    const order = ["concept", "person", "place", "text"];
    hits.sort((a, b) => order.indexOf(a[0].kind) - order.indexOf(b[0].kind));
    return hits.length ? hits[0][1] : -1;
  }
  chainUrl(c) {
    const p = this.packs[c.pack];
    return `${this.site}/explore/${p.slug}?tab=chains&chain=${encQ(c.id.split(":")[1])}`;
  }
  packUrl(slug) { return `${this.site}/explore/${slug}`; }
  ogUrl(params) { return `${this.site}/api/og?${new URLSearchParams(params).toString()}`; }

  // ------------------------------------------------------------ nodes
  packOfEnt(g) { return this.packs[this.entPack[g]]; }
  verseLabel(locus) {
    const L = parseLocus(locus) ?? { corpus: String(locus).split(":")[0], path: String(locus).split(":")[1] };
    const p = this.corpusPack.get(L.corpus);
    if (!p) return locus;
    const title = p.corpora.length > 1 ? this.corpusTitle.get(L.corpus) ?? p.title : p.title;
    return `${title} ${L.path}`;
  }
  entity(g) {
    const e = this.ents[g];
    const p = this.packOfEnt(g);
    const h = e[5] >= 0 ? this.hubs[e[5]] : null;
    return {
      type: "entity", id: e[0], label: e[1], kind: this.kinds[e[2]], text: p.title, text_id: p.id, rank: e[3],
      first_locus: e[4] ?? null, cited_edges: e[6], hub: h ? h.id : null, url: this.entityUrl(e[0]),
    };
  }
  node(g) {
    if (g < this.N) return this.entity(g);
    if (g < this.N + this.H) {
      const h = this.hubs[g - this.N];
      return { type: "hub", id: h.id, label: h.label, kind: h.kind, texts: h.packs, status: h.status, url: this.hubUrl(h.id) };
    }
    const v = this.verses[g - this.N - this.H];
    return { type: "verse", id: v, label: this.verseLabel(v), url: this.verseUrl(v) };
  }
  /** shard of a pack (null when the file does not exist) */
  packFile(p, file) { return this.load(`${p.slug}/${p.hash}/${file}`); }

  resolvePack(text) {
    const k = fold(text);
    return this.packs.find((p) => [p.id, p.slug, p.title, p.short, p.title_sa, ...p.corpora.map((c) => c.id)]
      .filter(Boolean).some((x) => fold(x) === k))
      ?? this.packs.find((p) => [p.slug, p.title, p.short].filter(Boolean).some((x) => fold(x).startsWith(k) && k.length >= 3))
      ?? null;
  }

  // ------------------------------------------------------------ search
  /** Diacritic-insensitive search over entities, hubs, episodes and karma chains. */
  search(query, { text, kind, limit = 10 } = {}) {
    const q = queryKey(query);
    if (!q) throw new ToolError("The query is empty after folding diacritics; give a name, concept or episode.");
    const pk = text ? this.resolvePack(text) : null;
    if (text && !pk) throw new ToolError(`Unknown Sacred Text “${text}”.`, this.packs.map((p) => `${p.id} · ${p.title}`));
    const kf = kind ? String(kind).trim().toLowerCase() : null; // a kind is a word, not a name: no name folding
    const want = (t) => !kf || kf === t || (t === "entity" && this.kinds.includes(kf));
    const toks = String(hasDev(query) ? devToIast(query) : query).split(/\s+/).map(fold).filter((t) => t.length >= 2);
    const nameScore = (key, words, akas) => {
      if (!key) return 0;
      if (key === q) return 100;
      if (words.includes(q)) return words.length <= 2 ? 84 : 70; // "Śrī Kṛṣṇa" yes; a word inside a long story title less so
      if (akas.includes(q)) return 80;
      if (key.startsWith(q)) return 72 - Math.min(18, key.length - q.length);
      if (akas.some((a) => a.startsWith(q))) return 56;
      if (q.length >= 3 && key.includes(q)) return 42;
      if (q.length >= 4 && akas.some((a) => a.includes(q))) return 30;
      return 0;
    };
    const hits = [];
    if (want("entity")) {
      for (let g = 0; g < this.N; g++) {
        const e = this.ents[g];
        if (pk && this.packOfEnt(g) !== pk) continue;
        if (kf && kf !== "entity" && this.kinds[e[2]] !== kf) continue;
        const s = nameScore(this.labelKey[g], this.labelTok[g], this.aka[g]);
        if (s) hits.push({ s: s + e[3] / 100 + (e[5] >= 0 ? 3 : 0) + Math.log10(1 + e[6]), r: () => this.entity(g) });
      }
    }
    if (want("hub")) {
      this.hubs.forEach((h, i) => {
        if (pk && !h.m.some(([g]) => typeof g === "number" && this.packOfEnt(g) === pk)) return;
        if (kf && kf !== "hub" && h.kind !== kf) return;
        const s = nameScore(this.hubKey[i], h.label.split(/[\s\-–,()]+/).map(fold), []);
        if (s) hits.push({ s: s + 14 + h.packs, r: () => this.hubSummary(i) }); // the cross-text hub leads its namesakes
      });
    }
    if (want("episode")) {
      for (const [pi, name, ekind, from, to] of this.episodes) {
        const p = this.packs[pi];
        if (pk && p !== pk) continue;
        const key = fold(name.replace(/\(upaparvan\)|\(kāṇḍa\)/gi, ""));
        const s = nameScore(key, name.split(/[\s\-–,()]+/).map(fold), []);
        if (s) {
          hits.push({ s: s - 6, r: () => ({ type: "episode", id: `${p.id}:${from}`, label: name, kind: ekind, text: p.title,
            from, to: to ?? null, url: this.verseUrl(from) }) });
        }
      }
    }
    if (want("chain") && toks.length) {
      for (const c of this.chains) {
        if (pk && this.packs[c.pack] !== pk) continue;
        const keys = c.steps.map((s) => fold(s[0]));
        const hit = toks.filter((t) => keys.some((k) => k.includes(t))).length;
        if (hit && hit / toks.length >= 0.5) hits.push({ s: 24 + 30 * (hit / toks.length) + Math.min(6, c.length / 2), r: () => this.chainSummary(c) });
      }
    }
    hits.sort((a, b) => b.s - a.s);
    const lim = Math.max(1, Math.min(50, Number(limit) || 10));
    return hits.slice(0, lim).map((h) => ({ ...h.r(), score: Math.round(h.s) }));
  }

  hubSummary(i) {
    const h = this.hubs[i];
    const texts = [...new Set(h.m.map(([g]) => (typeof g === "number" ? this.packOfEnt(g).title : String(g).split(":")[0])))];
    return { type: "hub", id: h.id, label: h.label, kind: h.kind, status: h.status, texts, members: h.m.length, url: this.hubUrl(h.id) };
  }
  chainSummary(c) {
    const p = this.packs[c.pack];
    return { type: "chain", id: c.id, label: this.chainTitle(c), kind: "karma-chain", text: p.title, hops: c.links.length,
      first_locus: c.steps[0]?.[2] ?? null, url: this.chainUrl(c) };
  }
  chainTitle(c) { return c.title ?? c.steps.map((s) => s[0]).join(" → "); }

  /** an entity / hub / verse node from an id, a locus or a name (hub preferred when it carries the exact name) */
  resolve(term, { prefer = "any" } = {}) {
    const t = String(term ?? "").trim();
    if (!t) throw new ToolError("Give a name, an entity id (mbh:person/bhishma), a hub id (canon:concept/maya) or a verse locus.");
    if (this.entIx.has(t)) return this.entIx.get(t);
    if (this.hubIx.has(t)) return this.N + this.hubIx.get(t);
    if (this.verseIx.has(t)) return this.verseIx.get(t);
    const L = parseLocus(t);
    if (L && this.corpusPack.has(L.corpus)) {
      // a verse that is not a bridge endpoint: start from the best-ranked entity first cited there
      const g = this.ents.findIndex((e) => e[4] === L.locus);
      if (g >= 0) return g;
      throw new ToolError(`No entity is anchored at ${L.locus}; start from a name or entity instead.`);
    }
    const kinds = prefer === "hub" ? "hub" : undefined;
    const hits = this.search(t, { kind: kinds, limit: 5 });
    if (!hits.length) throw new ToolError(`Nothing in the canon matches “${t}”.`, ["Try another spelling (diacritics are optional), or search_canon first."]);
    const top = (prefer === "entity" ? hits.find((h) => h.type === "entity") : null) ?? hits.find((h) => h.type === "entity" || h.type === "hub");
    if (!top) throw new ToolError(`“${t}” matches only episodes or chains; give a figure, place or concept.`);
    if (top.type === "entity" && prefer !== "entity") {
      // the same name as a cross-text hub → the hub joins every text that names it
      const hub = hits.find((h) => h.type === "hub" && fold(h.label) === fold(top.label));
      if (hub) return this.N + this.hubIx.get(hub.id);
      const g = this.entIx.get(top.id);
      if (this.ents[g][5] >= 0 && fold(this.hubs[this.ents[g][5]].label) === fold(top.label)) return this.N + this.ents[g][5];
    }
    return top.type === "hub" ? this.N + this.hubIx.get(top.id) : this.entIx.get(top.id);
  }

  // ------------------------------------------------------------ verses
  async getVerse(locusIn) {
    const L = parseLocus(locusIn);
    if (!L) {
      throw new ToolError(`“${locusIn}” is not a verse address. Loci are corpus:path ending in a verse number.`,
        ["bg:2.47", "mbh:6.24.47", "vr:2.64.53", "up:katha.1.2.19", "rv:1.164.20", "ys:1.2", "dm:1.1", "ag:1.1"]);
    }
    const p = this.corpusPack.get(L.corpus);
    if (!p) throw new ToolError(`Unknown corpus “${L.corpus}”.`, [...this.corpusPack.keys()].map((c) => `${c} · ${this.corpusTitle.get(c)}`));
    const [books, manifest] = await Promise.all([this.packFile(p, "books.json"), this.packFile(p, "manifest.json")]);
    const primary = books?.corpus ?? p.corpora[0]?.id;
    const book = books?.books.find((b) => (b.corpus ?? primary) === L.corpus && b.units.some((u) => u[0] === L.unit));
    const urow = book?.units.find((u) => u[0] === L.unit);
    if (books && !urow) {
      throw new ToolError(`${this.corpusTitle.get(L.corpus) ?? p.title} has no chapter “${L.unit}”, so ${L.locus} does not exist.`,
        books.books.filter((b) => (b.corpus ?? primary) === L.corpus).slice(0, 3).flatMap((b) => b.units.slice(0, 2).map((u) => `${L.corpus}:${u[0]}.1`)));
    }
    const vn = parseInt(L.verse, 10);
    if (urow && urow[1] && vn > urow[1]) {
      throw new ToolError(`${this.corpusTitle.get(L.corpus) ?? p.title} ${L.unit} has ${fmt(urow[1])} verses; ${L.locus} does not exist.`,
        [`${L.corpus}:${L.unit}.${urow[1]}`]);
    }
    if (vn < 1) throw new ToolError(`Verse numbers start at 1; ${L.locus} does not exist.`);
    const shard = await this.packFile(p, `text/${L.corpus}/${L.unit}.json`);
    const rec = shard?.[L.locus] ?? null;
    const corpusSources = p.sources.filter((s) => (s.corpora ?? []).includes(L.corpus) && s.role === "primary-text");
    let sanskrit = null;
    if (rec && (rec.dev || rec.sa)) {
      sanskrit = { devanagari: rec.dev ?? null, iast: rec.sa ?? null, source: corpusSources[0]?.title ?? null,
        licence: corpusSources[0]?.licence ?? null, transliteration: rec.quality?.dev === "translit" ? "Devanāgarī transliterated deterministically from the IAST source" : undefined };
    }
    const restricted = corpusSources.find((s) => s.redistribute === false);
    const bno = book ? (book.n.includes(":") ? book.n.slice(book.n.indexOf(":") + 1) : book.n) : L.parts[0];
    const [speaker, section] = await Promise.all([
      this.frameAt(p, manifest, L, bno, rec),
      this.sectionEnglish(p, books, L),
    ]);
    // verse-level English leads; a section-aligned public-domain gloss (Ganguli's Bhīṣmaparvan for a Gītā verse) stays
    // beside it as the epic's English
    const verseEn = this.verseEnglish(p, rec);
    const english = verseEn ?? section;
    const englishSection = verseEn ? section : null;
    const linked = [];
    for (const [pred, li, rv] of rec?.links ?? []) {
      const g = p.offset + li;
      if (g >= p.offset + p.n) continue;
      if (!linked.some((x) => x.id === this.ents[g][0] && x.predicate === pred)) {
        linked.push({ ...pick(this.entity(g), ["id", "label", "kind", "url"]), predicate: pred, review: !!rv });
      }
    }
    const parallels = this.parallelsOf(L.locus);
    const chains = (this.chainAt.get(L.locus) ?? []).map((c) => {
      const l = c.links.find((x) => x[4] === L.locus);
      return { id: c.id, title: this.chainTitle(c), hop: l ? `${c.steps[l[1]]?.[0]} —${human(l[0])}→ ${c.steps[l[2]]?.[0]}` : null,
        causal: l?.[3] ?? null, url: this.chainUrl(c) };
    });
    const firstHere = [];
    for (let g = p.offset; g < p.offset + p.n && firstHere.length < 12; g++) {
      if (this.ents[g][4] === L.locus) firstHere.push(pick(this.entity(g), ["id", "label", "kind", "url"]));
    }
    return {
      locus: L.locus, label: this.verseLabel(L.locus),
      text: { id: p.id, slug: p.slug, title: p.title }, corpus: { id: L.corpus, title: this.corpusTitle.get(L.corpus) },
      chapter: { path: L.unit, name: urow?.[2] ?? null, verses: urow?.[1] ?? null, book: book?.name ?? null }, verse: L.verse,
      sanskrit,
      sanskrit_note: sanskrit ? null : restricted
        ? `${restricted.title} is not redistributable (${restricted.licence ?? "licence restricted"}); the verse is cited by address and short quotation only.`
        : "This verse's Sanskrit is not bundled with the pack; it is cited by address.",
      english, english_section: englishSection, speaker, linked_entities: linked, parallels, karma_chains: chains, first_cited_here: firstHere,
      url: this.verseUrl(L.locus), og_image: this.ogUrl({ type: "verse", locus: L.locus }),
    };
  }

  async frameAt(p, manifest, L, bno, rec) {
    const speakerOf = (x) => (x && x.includes("/") ? this.label(x) : x) ?? null;
    let row = null;
    if (manifest?.frame_books?.includes(bno)) {
      const rows = (await this.packFile(p, `frames/${bno}.json`)) ?? [];
      for (const r of rows) if (inRange(L.locus, r[0], r[1])) row = r;
    }
    if (!row && !rec?.speaker) return null;
    return {
      speaker: row?.[2] ?? speakerOf(rec?.speaker) ?? null, addressee: row?.[4] ?? null,
      narrated_within: row?.[6] ?? null, depth: row?.[5] ?? null, segment: row ? { from: row[0], to: row[1] } : null,
    };
  }

  label(id) {
    const g = this.entIx.get(id);
    return g === undefined ? String(id).split("/").pop().replace(/-/g, " ") : this.ents[g][1];
  }

  /** verse-level English: a public-domain translator, or a study rendering written from the committed Sanskrit
   *  through the gloss workqueue (always labelled as such, status review, CC BY 4.0) */
  verseEnglish(p, rec) {
    if (!rec?.en) return null;
    const src = p.sources.find((s) => s.id === rec.gloss?.src);
    const study = rec.gloss?.kind === "study" || src?.id === "src:visvarupa-study-en";
    return {
      text: rec.en, alignment: "verse", source: rec.gloss?.src ?? null, source_title: src?.title ?? null,
      translator: study ? "Study rendering · Viśvarūpa" : src?.author ?? src?.title ?? "public-domain translation",
      kind: study ? "study" : "translation", licence: src?.licence ?? null,
      status: rec.gloss?.status ?? (study ? "review" : "auto"),
    };
  }

  async englishFor(p, books, L, rec) {
    return this.verseEnglish(p, rec) ?? this.sectionEnglish(p, books, L);
  }

  /** section-level public-domain gloss: the pack's own (Ganguli for the Mahābhārata, Dutt for the Rāmāyaṇa), else
   *  through an identical parallel verse in another pack (the Gītā through Bhīṣmaparvan 6.23–40) */
  async sectionEnglish(p, books, L) {
    const tries = [[p, books, L.locus, null]];
    for (const t of this.textAt.get(L.locus) ?? []) {
      if (t[2] !== this.preds.indexOf("PARALLEL") || t[3] || t[4]) continue;
      const other = t[0] === L.locus ? t[1] : t[0];
      const op = this.corpusPack.get(other.split(":")[0]);
      if (op && op !== p) tries.push([op, null, other, other]);
    }
    for (const [pp, bk, loc, via] of tries) {
      const b = bk ?? (await this.packFile(pp, "books.json"));
      const u = unitOf(loc);
      const corpus = loc.split(":")[0];
      const primary = b?.corpus ?? pp.corpora[0]?.id;
      const book = b?.books.find((x) => (x.corpus ?? primary) === corpus && x.gloss?.[u]?.length);
      const names = book?.gloss[u] ?? [];
      if (!names.length) continue;
      const g = await this.packFile(pp, `gloss/${names[0]}.json`);
      if (!g?.text) continue;
      const ex = excerpt(g.text);
      return {
        translator: TRANSLATOR[g.src] ?? pp.sources.find((s) => s.id === g.src)?.title ?? g.src, source: g.src,
        alignment: "section", note: "Public-domain English aligned by section, not by verse: the excerpt opens the section that contains this verse.",
        section: [g.title, g.upaparvan ? `${g.upaparvan} upaparvan` : null].filter(Boolean).join(" · "), ref: g.ref,
        via: via ? { locus: via, label: this.verseLabel(via) } : null,
        excerpt: ex.text, truncated: ex.truncated, url: this.verseUrl(loc),
      };
    }
    return null;
  }

  parallelsOf(locus) {
    const out = [];
    for (const t of this.textAt.get(locus) ?? []) {
      const mine = t[0] === locus;
      const other = mine ? t[1] : t[0];
      const otherTo = mine ? t[4] : t[3];
      out.push(this.textualRow(t, other, otherTo, !mine));
    }
    for (const t of this.textRanges) {
      if (t[0] !== locus && t[3] && inRange(locus, t[0], t[3])) out.push(this.textualRow(t, t[1], t[4], false, true));
      else if (t[1] !== locus && inRange(locus, t[1], t[4] ?? t[1])) out.push(this.textualRow(t, t[0], t[3], true, true));
    }
    return out;
  }
  textualRow(t, other, otherTo, inverse, range = false) {
    const op = this.corpusPack.get(String(other).split(":")[0]);
    const hub = other.startsWith("canon:");
    return {
      predicate: this.preds[t[2]], direction: inverse ? "incoming" : "outgoing", other: other, other_to: otherTo ?? null,
      other_label: hub ? (this.hubs[this.hubIx.get(other)]?.label ?? other) : this.entIx.has(other) ? this.label(other) : this.verseLabel(other),
      text: op?.title ?? (hub ? "cross-text hub" : null), kind: t[6] ?? null, status: t[5] ?? null, why: t[7] ?? null,
      quote: t[8] ?? null, cite: t[9] ?? null, hubs: t[10] ?? null, via_range: range || undefined,
      url: hub ? this.hubUrl(other) : this.entIx.has(other) ? this.entityUrl(other) : this.verseUrl(other),
    };
  }

  // ------------------------------------------------------------ entities
  async getEntityNetwork(term, { limit = 15 } = {}) {
    const g = this.resolve(term, { prefer: "entity" });
    if (g >= this.N + this.H) return this.getVerse(this.verses[g - this.N - this.H]);
    if (g >= this.N) return { ...(await this.compareConcept(this.hubs[g - this.N].id)), note: "This is a cross-text hub; it is answered as a concept comparison." };
    const e = this.ents[g];
    const p = this.packOfEnt(g);
    const id = e[0];
    const lim = Math.max(1, Math.min(40, Number(limit) || 15));
    const bucket = await this.packFile(p, `ego/${crc32(id) % (p.ego_buckets || 16)}.json`);
    const ego = bucket?.[id];
    const cands = [];
    for (const [pred, rows] of Object.entries(ego?.n ?? {})) {
      for (const [t, dir, loc, rv] of rows) {
        const isEnt = typeof t === "number";
        const tg = isEnt ? p.offset + t : null;
        const score = (rv ? 0 : 10) + (isEnt ? 5 : 0) + (WEAK.has(pred) ? 0 : 4) + (isEnt ? this.ents[tg][3] / 250 : 0);
        cands.push({ score, pred, t, tg, dir, loc, rv });
      }
    }
    cands.sort((a, b) => b.score - a.score || String(a.loc).localeCompare(String(b.loc)));
    const connections = cands.slice(0, lim).map((c) => {
      const other = c.tg !== null ? pick(this.entity(c.tg), ["id", "label", "kind", "url"]) : { id: c.t, label: this.verseLabel(c.t), kind: "verse", url: this.verseUrl(c.t) };
      return { predicate: c.pred, direction: c.dir === ">" ? "outgoing" : "incoming",
        statement: c.dir === ">" ? `${e[1]} ${human(c.pred)} ${other.label}` : `${other.label} ${human(c.pred)} ${e[1]}`,
        other, locus: c.loc ?? null, verse_url: c.loc ? this.verseUrl(c.loc) : null, review: !!c.rv };
    });
    const hub = e[5] >= 0 ? this.hubDetail(e[5]) : null;
    return {
      ...this.entity(g), text: { id: p.id, slug: p.slug, title: p.title },
      first_cited: e[4] ? { locus: e[4], label: this.verseLabel(e[4]), url: this.verseUrl(e[4]) } : null,
      connections, connection_totals: ego?.total ?? {}, hub, homonyms: this.homonymsOf(g),
      og_image: this.ogUrl({ type: "entity", id }),
    };
  }

  hubDetail(i) {
    const h = this.hubs[i];
    return {
      id: h.id, label: h.label, kind: h.kind, status: h.status, note: h.note ?? null, homonym_note: h.homonym ?? null,
      members: h.m.map(([g, loc, st]) => (typeof g === "number"
        ? { ...pick(this.entity(g), ["id", "label", "kind", "text", "url"]), locus: loc, status: st, verse_url: loc ? this.verseUrl(loc) : null }
        : { id: g, locus: loc, status: st })),
      url: this.hubUrl(h.id),
    };
  }

  /** other entities whose name folds to the same key: the same figure (one hub), a curated split, or unrelated */
  homonymsOf(g) {
    const e = this.ents[g];
    const out = [];
    for (const o of this.byKey.get(this.labelKey[g]) ?? []) {
      if (o === g) continue;
      const oe = this.ents[o];
      const same = e[5] >= 0 && e[5] === oe[5];
      const h = e[5] >= 0 ? this.hubs[e[5]] : oe[5] >= 0 ? this.hubs[oe[5]] : null;
      const split = h?.split?.[oe[0]] ?? h?.split?.[e[0]] ?? null;
      out.push({
        ...pick(this.entity(o), ["id", "label", "kind", "text", "url"]),
        relation: same ? (h.status === "review" ? "same-hub-under-review" : "same-figure") : split ? "different-figure" : "unlinked-namesake",
        note: same
          ? (h.homonym ? `Joined in hub ${h.label} but flagged for review: ${h.homonym}.` : `The same figure, joined by the cross-text hub ${h.label}${h.note ? ` (${h.note})` : ""}.`)
          : split ? `A different figure of the same name: ${split}.`
            : "Same name, not joined by any hub: treat as a different figure unless the verse context says otherwise.",
      });
      if (out.length >= 12) break;
    }
    return out;
  }

  // ------------------------------------------------------------ concepts
  async compareConcept(term) {
    const t = String(term ?? "").trim();
    let hi = this.hubIx.get(t);
    if (hi === undefined) {
      const hits = this.search(t, { kind: "hub", limit: 3 });
      if (hits.length) hi = this.hubIx.get(hits[0].id);
    }
    if (hi === undefined) {
      const ents = this.search(t, { limit: 8 }).filter((h) => h.type === "entity");
      throw new ToolError(`No cross-text hub joins “${t}” across the Sacred Texts.`,
        ents.length ? ents.map((x) => `${x.label} (${x.text}) · ${x.id} → get_entity_network`) : ["search_canon to find the name first"]);
    }
    const h = this.hubs[hi];
    const appearances = await Promise.all(h.m.map(async ([g, loc, st]) => {
      if (typeof g !== "number") return { id: g, locus: loc, status: st };
      const p = this.packOfEnt(g);
      const e = this.ents[g];
      const at = loc ?? e[4];
      let verse = null;
      if (at && p.has_passages) {
        const L = parseLocus(at);
        const rec = L ? (await this.packFile(p, `text/${L.corpus}/${L.unit}.json`))?.[at] : null;
        if (rec && (rec.dev || rec.sa)) verse = { devanagari: rec.dev ?? null, iast: rec.sa ?? null, english: rec.en ?? null };
      }
      return {
        text: p.title, text_id: p.id, entity: pick(this.entity(g), ["id", "label", "kind", "url"]), status: st,
        locus: at ?? null, verse_label: at ? this.verseLabel(at) : null, verse_url: at ? this.verseUrl(at) : null, verse,
        split_note: h.split?.[e[0]] ?? null, connections: this.strongest(g, 3),
      };
    }));
    const memberIds = new Set(h.m.map(([g]) => (typeof g === "number" ? this.ents[g][0] : g)));
    const doctrinal = this.textual.filter((x) => memberIds.has(x[0]) || memberIds.has(x[1]) || x[0] === h.id || x[1] === h.id)
      .map((x) => this.textualRow(x, memberIds.has(x[0]) || x[0] === h.id ? x[1] : x[0], null, !(memberIds.has(x[0]) || x[0] === h.id)));
    const split = Object.entries(h.split ?? {}).map(([id, why]) => ({ id, label: this.label(id), text: this.packById.get(id.split(":")[0])?.title ?? null, why, url: this.entityUrl(id) }));
    // curated doctrinal resonances (verse ↔ verse) that the curator tagged with this hub
    const resonances = this.textual.filter((x) => (x[10] ?? []).includes(h.id)).map((x) => this.resonanceRow(x));
    return {
      hub: { id: h.id, label: h.label, kind: h.kind, status: h.status, origin: h.origin, note: h.note ?? null,
        homonym_note: h.homonym ?? null, texts: h.packs, url: this.hubUrl(h.id), concept_url: this.conceptUrl(h.id) },
      appearances, doctrinal_bridges: doctrinal, resonances, kept_apart: split,
      og_image: this.ogUrl({ type: "hub", id: h.id }),
    };
  }

  /** a node's strongest verse-cited ties inside its own text (cheapest edges; co-citation only as a last resort) */
  strongest(g, k = 3) {
    const out = [];
    for (let j = this.off[g]; j < this.off[g + 1]; j++) {
      const v = this.nbr[j];
      if (v >= this.N) continue;
      const r = this.adj[this.eix[j]];
      out.push({ r, v, weak: WEAK.has(this.preds[r[2]]) });
    }
    out.sort((a, b) => Number(a.weak) - Number(b.weak) || a.r[3] - b.r[3] || this.ents[b.v][3] - this.ents[a.v][3]);
    return out.slice(0, k).map(({ r }) => ({
      statement: `${this.ents[r[0]][1]} ${human(this.preds[r[2]])} ${this.ents[r[1]][1]}`, predicate: this.preds[r[2]],
      subject: this.ents[r[0]][0], object: this.ents[r[1]][0], locus: r[4] || null, verse_url: r[4] ? this.verseUrl(r[4]) : null,
      review: !!(r[5] & 1),
    }));
  }

  // ------------------------------------------------------------ karma chains
  async traceKarmaChain(term) {
    const t = String(term ?? "").trim();
    if (!t) throw new ToolError("Give a chain id (mbh:chain-001) or words from it (Karṇa curse, Ambā vow, Daśaratha).");
    let c = this.chains.find((x) => x.id === t);
    let others = [];
    if (!c && /^chain-\d+$/.test(t)) {
      const all = this.chains.filter((x) => x.id.endsWith(`:${t}`));
      c = all[0];
      others = all.slice(1).map((x) => this.chainSummary(x));
    }
    if (!c) {
      const hits = this.search(t, { kind: "chain", limit: 6 });
      if (!hits.length) {
        throw new ToolError(`No karma chain mentions “${t}”.`, this.chains.slice(0, 4).map((x) => `${x.id} · ${this.chainTitle(x).slice(0, 80)}`));
      }
      c = this.chains.find((x) => x.id === hits[0].id);
      others = hits.slice(1);
    }
    const p = this.packs[c.pack];
    const full = (await this.packFile(p, "chains.json"))?.chains?.find((x) => `${p.id}:${x.id}` === c.id);
    const steps = c.steps.map(([label, kind, locus, id], i) => ({
      n: i + 1, label, kind, id, locus: locus ?? null, verse_url: locus ? this.verseUrl(locus) : null,
      cast: full?.steps?.[i]?.cast?.map((x) => ({ role: x.role, id: x.id, label: x.label })) ?? [],
    }));
    const hops = c.links.map(([pred, a, b, causal, locus, status], i) => ({
      n: i + 1, from: c.steps[a]?.[0] ?? null, to: c.steps[b]?.[0] ?? null, predicate: pred, causal: causal ?? null,
      status: status ?? null, locus: locus ?? null, verse_url: locus ? this.verseUrl(locus) : null,
      quote: full?.links?.[i]?.quote ?? null,
    }));
    return {
      id: c.id, title: this.chainTitle(c), text: { id: p.id, slug: p.slug, title: p.title }, books: c.books,
      length: c.length, explicit_ratio: c.explicit_ratio, steps, hops, url: this.chainUrl(c), other_matches: others,
      og_image: this.ogUrl({ type: "chain", id: c.id }),
    };
  }

  // ------------------------------------------------------------ paths
  /** Shortest hub-penalised, verse-cited path between two nodes (Dijkstra over the compiled adjacency). */
  findPath(fromTerm, toTerm) {
    const a = this.resolve(fromTerm);
    const b = this.resolve(toTerm);
    const t0 = Date.now();
    if (a === b) return { from: this.node(a), to: this.node(b), nodes: [this.node(a)], hops: [], cost: 0, ms: 0, note: "Both ends resolve to the same node." };
    const { T, off, nbr, eix, adj, pen } = this;
    const dist = new Float64Array(T).fill(Infinity);
    const prevE = new Int32Array(T).fill(-1);
    const prevN = new Int32Array(T).fill(-1);
    const heap = new Heap();
    dist[a] = 0;
    heap.push(0, a);
    let settled = 0;
    while (heap.size) {
      const [d, u] = heap.pop();
      if (d > dist[u]) continue;
      settled++;
      if (u === b) break;
      for (let j = off[u]; j < off[u + 1]; j++) {
        const v = nbr[j];
        const nd = d + adj[eix[j]][3] + (v === b ? 0 : pen[v]);
        if (nd < dist[v]) { dist[v] = nd; prevE[v] = eix[j]; prevN[v] = u; heap.push(nd, v); }
      }
    }
    const ms = Date.now() - t0;
    if (!Number.isFinite(dist[b])) {
      return { from: this.node(a), to: this.node(b), nodes: [], hops: [], cost: null, ms, settled,
        note: "No verse-cited path joins these two in the compiled graph." };
    }
    const seq = [];
    for (let v = b; v !== a; v = prevN[v]) seq.push([prevN[v], v, prevE[v]]);
    seq.reverse();
    const nodes = [this.node(a), ...seq.map(([, v]) => this.node(v))];
    const hops = seq.map(([u, v, k], i) => {
      const res = this.preds[adj[k][2]] === "RESONATES_WITH"
        ? this.textual.find((x) => x[2] === adj[k][2] && x[0] === this.node(adj[k][0]).id && x[1] === this.node(adj[k][1]).id)
        : null;
      const r = adj[k];
      const s = this.node(r[0]), o = this.node(r[1]);
      const pred = this.preds[r[2]];
      const loc = r[4] || (s.type === "verse" ? s.id : null);
      // a name as a sentence shows it (data labels such as "dharma" or the Aṣṭāvakra Gītā's "aṣṭāvakra" keep their case)
      const up = (t) => (t ? t.charAt(0).toUpperCase() + t.slice(1) : t);
      const nm = (x) => (x.type === "entity" ? `${up(x.label)} (${x.text})` : x.type === "hub" ? `${up(x.label)} (cross-text hub)` : x.label);
      return {
        n: i + 1, from: nodes[i].label, to: nodes[i + 1].label, subject: s.id, predicate: pred, object: o.id,
        forward: r[0] === u && r[1] === v,
        statement: pred === "CO_CITED" ? `${nm(s)} and ${nm(o)} are named together in ${this.verseLabel(loc)}`
          : pred === "SAME_AS" ? `${nm(s)} is the same figure as ${nm(o)}`
            : pred === "INSTANCE_OF" ? `${nm(s)} is an instance of ${nm(o)}`
              : pred === "AUTHOR_OF" ? `${nm(s)} composed ${nm(o)}`
            : `${nm(s)} ${human(pred)} ${nm(o)}`,
        locus: loc, verse_url: loc ? this.verseUrl(loc) : null, cross_text: !!(r[5] & 2), review: !!(r[5] & 1),
        bridge: this.bridgeOf(r, s, o),
        ...(res ? { resonance: this.resonanceRow(res) } : {}),
      };
    });
    const texts = [...new Set(nodes.flatMap((n) => (n.type === "entity" ? [n.text] : n.type === "verse" ? [this.corpusPack.get(n.id.split(":")[0])?.title] : [])))].filter(Boolean);
    return { from: nodes[0], to: nodes[nodes.length - 1], nodes, hops, cost: Math.round(dist[b]) / 10, texts, ms, settled };
  }
}

const HUB_PREDS = new Set(["SAME_AS", "INSTANCE_OF", "AUTHOR_OF"]);
const TEXTUAL_PREDS = new Set(["PARALLEL", "QUOTES", "CONTAINS_TEXT", "RETELLS", "CITES", "DERIVED_FROM"]);

/** what kind of tie a hop is: the labels the Sūtra Path shows */
Canon.prototype.bridgeOf = function bridgeOf(r, s, o) {
  const pred = this.preds[r[2]];
  if (HUB_PREDS.has(pred)) return "shared-hub";
  if (pred === "RESONATES_WITH") return "doctrinal-resonance";
  if (TEXTUAL_PREDS.has(pred)) return "verse-parallel";
  if (r[5] & 4) return "causal";
  if (r[5] & 16) return "doctrinal";
  return "structural";
};

/** a curated doctrinal resonance as a reader sees it: both verses (or ranges), their texts, words and the reading */
Canon.prototype.resonanceRow = function resonanceRow(x) {
  const side = (from, to) => ({
    locus: from, to: to ?? null, label: this.verseLabel(from) + (to ? `–${String(to).split(".").pop()}` : ""),
    text: this.corpusPack.get(String(from).split(":")[0])?.title ?? null, url: this.verseUrl(from),
  });
  const quotes = {};
  for (const part of String(x[8] ?? "").split(" | ").filter(Boolean)) {
    const i = part.indexOf(": ");
    if (i > 0) quotes[part.slice(0, i)] = part.slice(i + 2);
  }
  return { relation: "doctrinal_resonance", a: side(x[0], x[3]), b: side(x[1], x[4]), why: x[7] ?? null, quotes,
    hubs: x[10] ?? [], status: x[5] ?? "review" };
};

function pick(o, keys) {
  const r = {};
  for (const k of keys) if (o[k] !== undefined) r[k] = o[k];
  return r;
}
