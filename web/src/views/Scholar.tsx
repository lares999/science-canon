// Scholar – bring-your-own-key GraphRAG. Retrieval runs in this browser over the static shards (search keys → ego
// neighbourhoods → shared hubs → karma chains); only the question and a ≤7k-character subgraph go, with the user's
// key, straight from this browser to Groq or OpenRouter. Nothing is proxied, logged or stored server-side.
// An answer reads top-down for a newcomer: a short plain answer, key points, the verses it rests on (numbered, with
// their English and its translator), a map of the figures and ideas behind it, then links into each Sacred Text.
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type FormEvent, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { EntityChip, Loading, Pill } from "../components/Bits";
import { englishBy, type EnglishBy } from "../lib/attribution";
import { entityTable, loadChains, loadEgo, loadHubs, loadManifest, loadSearch, loadText, packs, readRoute, unitOf, type EntityTable } from "../lib/data";
import { fold, fmt, humanPred, kindNoun, kindVar, layerOf, packColor } from "../lib/format";
import { locusPlace } from "../lib/places";
import { href, navigate } from "../lib/router";
import { useUI } from "../lib/store";
import type { Hub, PackIndexEntry } from "../lib/types";
import { useIndex } from "../lib/useIndex";
import { sacredTexts, shortTitle } from "./home/words";
import "./scholar.css";

// ── providers & local settings ──────────────────────────────────────────────────────────────────────────────
type Provider = "groq" | "openrouter";
const PROVIDERS: Record<Provider, { label: string; endpoint: string; model: string; keyStore: string; modelStore: string; keysUrl: string }> = {
  groq: {
    // Groq shut down llama-3.3-70b-versatile and llama-3.1-8b-instant on 16 August 2026 (console.groq.com/docs/
    // deprecations) and recommends openai/gpt-oss-120b in their place
    label: "Groq", endpoint: "https://api.groq.com/openai/v1/chat/completions", model: "openai/gpt-oss-120b",
    keyStore: "vr-groq-key", modelStore: "vr-groq-model", keysUrl: "https://console.groq.com/keys",
  },
  openrouter: {
    label: "OpenRouter", endpoint: "https://openrouter.ai/api/v1/chat/completions", model: "meta-llama/llama-3.3-70b-instruct",
    keyStore: "vr-openrouter-key", modelStore: "vr-openrouter-model", keysUrl: "https://openrouter.ai/keys",
  },
};
const PROVIDER_STORE = "vr-scholar-provider";

function lsGet(k: string): string {
  try { return localStorage.getItem(k) ?? ""; } catch { return ""; }
}
function lsSet(k: string, v: string): void {
  try { if (v) localStorage.setItem(k, v); else localStorage.removeItem(k); } catch { /* private mode */ }
}

// ── session conversation (memory only – survives closing the panel, not a reload) ─────────────────────────────
interface Hit {
  slug: string; pack: string; packTitle: string; id: string; label: string; kind: string; degree: number; score: number;
  /** the Sacred Text's short name ("Gītā", "Principal Upaniṣads") for map labels and buttons */
  short?: string;
}
/** an entity in the retrieved subgraph (a hit or one of its neighbours) */
interface NodeRef { id: string; label: string; kind: string; slug: string }
/** an entity–entity edge in the retrieved subgraph (raw predicate, so the provenance drawer can open it) */
interface EdgeRec { s: string; t: string; p: string; locus: string | null; review: boolean; slug: string }
interface Grounding {
  entities: Hit[];
  lines: string[];
  loci: string[];
  hubs: { id: string; label: string; members: string[] }[];
  chains: { slug: string; id: string; title: string }[];
  chars: number;
  nodes: Record<string, NodeRef>;
  edges: EdgeRec[];
  /** verse address → what the graph says that verse grounds ("ātman antidote to bhaya") */
  why: Record<string, string>;
}
type Phase = "index" | "retrieve" | "ask" | "done" | "empty" | "error";
interface Turn {
  id: number; q: string; phase: Phase; provider: Provider; model: string; answer?: string; error?: string; grounding?: Grounding; ms?: number;
  /** the configured model was retired and this answer came from another one */
  note?: string;
}

const session = { turns: [] as Turn[], seq: 0, listeners: new Set<() => void>(), inflight: null as AbortController | null };
function setTurns(fn: (t: Turn[]) => Turn[]): void {
  session.turns = fn(session.turns);
  session.listeners.forEach((l) => l());
}
const patchTurn = (id: number, p: Partial<Turn>) => setTurns((ts) => ts.map((t) => (t.id === id ? { ...t, ...p } : t)));
const subscribe = (l: () => void) => { session.listeners.add(l); return () => { session.listeners.delete(l); }; };
const useTurns = () => useSyncExternalStore(subscribe, () => session.turns);
const isBusy = (t: Turn) => t.phase === "index" || t.phase === "retrieve" || t.phase === "ask";

// ── retrieval ───────────────────────────────────────────────────────────────────────────────────────────────
const LOCUS_SRC = String.raw`\b[a-z][a-z-]*:[a-z0-9]+(?:\.[a-z0-9]+)+\b`;
const isLocusStr = (s: string) => new RegExp(`^${LOCUS_SRC}$`).test(s);
const CAP = 7000;
const TOP_K = 8;
const PER_PACK = 4;

/** fold() plus punctuation → spaces and English possessives dropped */
const norm = (s: string) => fold(s.replace(/['’]s\b/gi, "").replace(/[-–—/,.;:!?()[\]"“”‘’]/g, " ")).replace(/\s+/g, " ").trim();
const STOP = new Set([
  "the", "and", "for", "who", "why", "how", "what", "was", "were", "did", "does", "his", "her", "him", "she", "they", "them",
  "with", "from", "that", "this", "which", "when", "where", "into", "about", "after", "before", "there", "their", "then",
  "than", "also", "are", "has", "had", "have", "not", "but", "all", "any", "can", "one", "two", "its", "our", "your", "you",
  "between", "across", "other", "such", "each", "many", "most", "more", "some", "whom", "whose", "tell", "explain",
  "describe", "compare", "text", "texts", "story", "book", "verse", "verses", "graph", "role", "mean", "means", "meaning",
  "does", "doing", "done", "way", "ways", "led", "lead", "leads", "cause", "caused", "causes", "because",
].map((w) => fold(w)));
const PACK_CUES: [string, RegExp][] = [
  ["mbh", /\bmahabharat|\bmbh\b/], ["ram", /\bramayan|\bvalmik/], ["gita", /\bgita\b|\bbhagavad/],
  ["upan", /\bupanisad/], ["veda", /\bveda|\brgved|\batharva|\byajur/], ["trika", /\btrika|\bkasmir|\bsaivism|\bsaiva\b/],
  ["ashta", /\bastavakr/], ["devi", /\bdevi ?mahatm|\bdurga ?saptasat|\bcandi\b|\bsaptasat/], ["yoga", /\byoga ?sutr|\bpatanjal/],
];

interface PackIdx { pack: PackIndexEntry; table: EntityTable; keys: [string, number[]][] }
let indexP: Promise<PackIdx[]> | null = null;
function retrievalIndex(): Promise<PackIdx[]> {
  if (!indexP) {
    indexP = packs().then((ps) => Promise.all(ps.map(async (pack) => {
      const [s, table] = await Promise.all([loadSearch(pack.slug), entityTable(pack.slug)]);
      const keys: [string, number[]][] = [];
      const seen = new Set<string>();
      for (const [k, idxs] of s.keys) {
        const f = norm(k);
        if (f.length < 3 || STOP.has(f) || /^\d/.test(f) || seen.has(f)) continue;
        seen.add(f);
        keys.push([f, idxs]);
      }
      return { pack, table, keys };
    })));
    indexP.catch(() => { indexP = null; });
  }
  return indexP;
}

function matchEntities(q: string, index: PackIdx[]): Hit[] {
  const f = norm(q);
  const toks = f.split(" ").filter(Boolean);
  const hay = ` ${toks.join(" ")} `;
  const hay2 = ` ${toks.map((t) => (t.length > 4 && t.endsWith("s") ? t.slice(0, -1) : t)).join(" ")} `;
  const boost = new Set(PACK_CUES.filter(([, re]) => re.test(f)).map(([id]) => id));
  const best = new Map<string, Hit>();
  for (const P of index) {
    for (const [k, idxs] of P.keys) {
      const kk = ` ${k} `;
      if (!hay.includes(kk) && !hay2.includes(kk)) continue;
      const words = k.split(" ").length;
      for (const i of idxs) {
        const row = P.table.rows[i];
        if (!row || row[2] === "verse") continue;
        const [id, label, kind, , degree] = row;
        const score = k.length * (1 + 0.35 * (words - 1)) + 1.6 * Math.log2(1 + degree)
          + (boost.has(P.pack.id) ? 8 : 0) + (norm(label) === k ? 2 : 0);
        const prev = best.get(id);
        if (!prev || prev.score < score) {
          best.set(id, { slug: P.pack.slug, pack: P.pack.id, packTitle: P.pack.title.en ?? P.pack.slug, short: shortTitle(P.pack), id, label, kind, degree, score });
        }
      }
    }
  }
  const sorted = [...best.values()].sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  const perPack: Record<string, number> = {};
  const out: Hit[] = [];
  for (const h of sorted) {
    if ((perPack[h.pack] ?? 0) >= PER_PACK) continue;
    perPack[h.pack] = (perPack[h.pack] ?? 0) + 1;
    out.push(h);
    if (out.length >= TOP_K) break;
  }
  return out;
}

/** one line of the subgraph text, with what it contributes to the answer map and the sources list */
interface Item { line: string; why?: [string, string][]; edge?: EdgeRec; node?: NodeRef }

async function retrieve(q: string, fallback: Hit[] | undefined, onPhase: (p: Phase) => void): Promise<Grounding> {
  onPhase("index");
  const index = await retrievalIndex();
  onPhase("retrieve");
  const byPack = new Map(index.map((P) => [P.pack.id, P]));
  let hits = matchEntities(q, index);
  if (!hits.length && fallback?.length) hits = fallback; // follow-up questions ("and why?") reuse the previous subgraph
  const qf = ` ${norm(q)} `;
  const labelOf = (id: string) => {
    const P = byPack.get(id.split(":")[0]);
    return P ? P.table.label(id) : id;
  };
  const nodes: Record<string, NodeRef> = {};
  for (const h of hits) nodes[h.id] = { id: h.id, label: h.label, kind: h.kind, slug: h.slug };

  // 1 · ego neighbourhoods (causal / semantic predicates before structural ones)
  const egoBlocks = await Promise.all(hits.map(async (h) => {
    const P = byPack.get(h.pack)!;
    const ego = await loadEgo(h.slug, h.id).catch(() => null);
    const head = `■ ${h.label} (${h.id}) · ${h.packTitle} ${h.kind} · ${fmt(h.degree)} links`;
    if (!ego) return { head, items: [] as Item[] };
    const preds = Object.keys(ego.n).sort((a, b) => (ego.total[b] ?? 0) - (ego.total[a] ?? 0) || a.localeCompare(b));
    const itemOf = (p: string, [t, dir, locus, review]: (typeof ego.n)[string][number]): Item => {
      const pl = humanPred(p);
      const rv = review ? " (review)" : "";
      if (typeof t === "string") {
        const line = dir === ">" ? `${h.label} —${pl}→ [${t}]${rv}` : `[${t}] —${pl}→ ${h.label}${rv}`;
        return isLocusStr(t) ? { line, why: [[t, dir === ">" ? `${h.label} ${pl} this verse` : `this verse ${pl} ${h.label}`]] } : { line };
      }
      const row = P.table.rows[t];
      const other = row?.[1] ?? String(t);
      const cite = locus ? ` [${locus}]` : "";
      const item: Item = { line: dir === ">" ? `${h.label} —${pl}→ ${other}${cite}${rv}` : `${other} —${pl}→ ${h.label}${cite}${rv}` };
      if (locus) item.why = [[locus, dir === ">" ? `${h.label} ${pl} ${other}` : `${other} ${pl} ${h.label}`]];
      if (row && row[2] !== "verse") { // verses are never drawn as map dots
        item.node = { id: row[0], label: row[1], kind: row[2], slug: h.slug };
        item.edge = { s: dir === ">" ? h.id : row[0], t: dir === ">" ? row[0] : h.id, p, locus, review: !!review, slug: h.slug };
      }
      return item;
    };
    // causal / semantic neighbours first, then structural; round-robin across predicates within each layer so one
    // prolific predicate cannot crowd out the rest
    const roundRobin = (ps: string[]) => {
      const queues = ps.map((p) => ego.n[p].map((nb) => itemOf(p, nb)));
      const out: Item[] = [];
      for (let i = 0; queues.some((qq) => i < qq.length); i++) for (const qq of queues) if (i < qq.length) out.push(qq[i]);
      return out;
    };
    const items = [
      ...roundRobin(preds.filter((p) => layerOf(p) !== "structural")),
      ...roundRobin(preds.filter((p) => layerOf(p) === "structural")),
    ];
    return { head, items };
  }));

  // 2 · shared hubs (links across Sacred Texts) containing a retrieved entity or named in the question
  const hitIds = new Set(hits.map((h) => h.id));
  let hubs: Hub[] = [];
  try {
    hubs = (await loadHubs()).filter((hb) => hb.members.some((m) => hitIds.has(m.id)) || qf.includes(` ${norm(hb.label)} `)).slice(0, 8);
  } catch { /* bridges optional */ }
  const hubItems: { hub: Hub; item: Item }[] = hubs.map((hb) => {
    const why: [string, string][] = [];
    const line = `✺ Shared hub ${hb.label} (${hb.id}): ` + hb.members.map((m) => {
      const pt = byPack.get(m.pack)?.pack.title.en ?? m.pack;
      if (m.locus) why.push([m.locus, `${labelOf(m.id)} in the ${pt}, one of the texts that share “${hb.label}”`]);
      return `${pt} – ${labelOf(m.id)}${m.locus ? ` [${m.locus}]` : ""}`;
    }).join("; ");
    return { hub: hb, item: { line, why } };
  });

  // 3 · karma chains whose steps (or casts) include a retrieved entity
  const chainBlocks: { slug: string; id: string; title: string; items: Item[]; steps: NodeRef[] }[] = [];
  const epicHits = hits.filter((h) => (byPack.get(h.pack)?.pack.counts.karma_chains ?? 0) > 0);
  for (const slug of [...new Set(epicHits.map((h) => h.slug))]) {
    const ids = new Set(epicHits.filter((h) => h.slug === slug).map((h) => h.id));
    const data = await loadChains(slug).catch(() => null);
    if (!data) continue;
    const ranked = data.chains
      .map((c) => ({ c, n: c.steps.filter((s) => ids.has(s.id) || s.cast.some((x) => ids.has(x.id))).length }))
      .filter((x) => x.n > 0)
      .sort((a, b) => b.n - a.n || b.c.length - a.c.length || a.c.id.localeCompare(b.c.id))
      .slice(0, 2);
    const packTitle = epicHits.find((h) => h.slug === slug)?.packTitle ?? slug;
    for (const { c } of ranked) {
      const lab = new Map(c.steps.map((s) => [s.id, s.label]));
      chainBlocks.push({
        slug, id: c.id, title: c.title,
        steps: c.steps.map((s) => ({ id: s.id, label: s.label, kind: s.kind, slug })),
        items: [{ line: `⟿ Karma chain ${packTitle} ${c.id} (${c.length} hops, ${Math.round(c.explicit_ratio * 100)}% explicit):` },
          ...c.links.map((l): Item => {
            const a = lab.get(l.from) ?? l.from, b = lab.get(l.to) ?? l.to;
            return {
              line: `  ${a} —${humanPred(l.p)}→ ${b} [${l.locus}] (${l.causal ?? "unmarked"}${l.status === "review" ? ", review" : ""})${l.quote && l.quote.length <= 80 ? ` “${l.quote}”` : ""}`,
              why: l.locus ? [[l.locus, `${a} ${humanPred(l.p)} ${b}`]] : undefined,
              edge: { s: l.from, t: l.to, p: l.p, locus: l.locus || null, review: l.status === "review", slug },
            };
          })],
      });
    }
  }
  chainBlocks.splice(3);

  // 4 · budget: headers → first five lines each → chains → hubs → the rest, round-robin; ≤ CAP characters
  let used = 0;
  const fits = (s: string) => used + s.length + 1 <= CAP;
  const take = (s: string) => { used += s.length + 1; };
  const sel = egoBlocks.map((b) => ({ ...b, on: false, n: 0 }));
  for (const b of sel) if (fits(b.head)) { take(b.head); b.on = true; }
  for (const b of sel) while (b.on && b.n < Math.min(5, b.items.length) && fits(b.items[b.n].line)) take(b.items[b.n++].line);
  const chainSel = chainBlocks.filter((cb) => { const s = cb.items.map((i) => i.line).join("\n"); if (!fits(s)) return false; take(s); return true; });
  const hubSel = hubItems.filter(({ item }) => { if (!fits(item.line)) return false; take(item.line); return true; });
  for (let progress = true; progress;) {
    progress = false;
    for (const b of sel) if (b.on && b.n < b.items.length && fits(b.items[b.n].line)) { take(b.items[b.n++].line); progress = true; }
  }
  const lines: string[] = [];
  const chosen: Item[] = [];
  const use = (it: Item) => { lines.push(it.line); chosen.push(it); };
  for (const b of sel) if (b.on) { lines.push(b.head); b.items.slice(0, b.n).forEach(use); }
  for (const cb of chainSel) {
    cb.items.forEach(use);
    for (const s of cb.steps) nodes[s.id] ??= s;
  }
  hubSel.forEach(({ item }) => use(item));

  const edges: EdgeRec[] = [];
  const seenE = new Set<string>();
  const why: Record<string, string> = {};
  for (const it of chosen) {
    for (const [l, w] of it.why ?? []) why[l] ??= w;
    if (it.node) nodes[it.node.id] ??= it.node;
    if (it.edge) {
      const k = `${it.edge.s}|${it.edge.p}|${it.edge.t}`;
      if (!seenE.has(k)) { seenE.add(k); edges.push(it.edge); }
    }
  }
  const text = lines.join("\n");
  return {
    entities: hits, lines, chars: text.length, nodes, edges, why,
    loci: [...new Set(text.match(new RegExp(LOCUS_SRC, "g")) ?? [])],
    hubs: hubSel.map(({ hub }) => ({ id: hub.id, label: hub.label, members: hub.members.map((m) => m.id) })),
    chains: chainSel.map(({ slug, id, title }) => ({ slug, id, title })),
  };
}

// ── the model call ──────────────────────────────────────────────────────────────────────────────────────────
const SYSTEM = [
  "You are Viśvarūpa Scholar, a careful guide to a verse-cited knowledge graph of classical Indian texts",
  "(Mahābhārata, Vālmīki Rāmāyaṇa, Bhagavad Gītā, principal Upaniṣads, Vedic Saṃhitās, Kashmir Śaivism and more).",
  "Answer ONLY from the subgraph supplied in the user message; do not use outside knowledge.",
  "Never invent, alter or extrapolate a verse address, name or event.",
  "Write for a curious general reader, not a specialist: plain English and short sentences. The first time you use a Sanskrit",
  "term, explain it in a few words in brackets, e.g. ātman (the Self).",
  "Reply in exactly this shape and nothing else:",
  "ANSWER: two to four sentences that directly answer the question, a summary a newcomer understands on its own.",
  "KEY POINTS: three to five bullet lines starting with \"- \", each one specific idea from the subgraph.",
  "NOTE: one sentence, only when needed, on what the graph does not cover or which links are low-confidence.",
  "Every sentence or bullet that states a fact cites one to three verse addresses in square brackets exactly as they",
  "appear in the subgraph, e.g. [bg:2.20] or [bg:2.20; bg:2.23]; choose the most relevant, never list more than three.",
  "Edges marked (review) or (implied) are low-confidence: say so in NOTE when you rely on them.",
  "If the subgraph does not contain the answer, say plainly in ANSWER that the graph does not (yet) answer it, and name what it does contain.",
  "Keep the whole reply under about 230 words. No other headings, no tables.",
].join(" ");

class ScholarError extends Error {}
/** the provider no longer serves this model (retired, renamed, or not on this key's tier) */
class ModelGone extends ScholarError {}

/** current chat models, best first: what the Scholar falls back to when a provider retires the configured one */
const FALLBACK: Record<Provider, string[]> = {
  groq: ["openai/gpt-oss-120b", "openai/gpt-oss-20b", "qwen/qwen3.8-27b"],
  openrouter: ["meta-llama/llama-3.3-70b-instruct", "openai/gpt-oss-120b"],
};
const MODELS_URL: Record<Provider, string> = {
  groq: "https://api.groq.com/openai/v1/models",
  openrouter: "https://openrouter.ai/api/v1/models",
};
const NOT_CHAT = /whisper|tts|orpheus|guard|safeguard|embed|distil|playai/i;

/** the chat models this key can use right now (OpenAI-compatible GET /models); null when the list is unavailable */
async function listModels(provider: Provider, key: string, signal?: AbortSignal): Promise<string[] | null> {
  try {
    const res = await fetch(MODELS_URL[provider], { headers: { Authorization: `Bearer ${key}` }, signal });
    if (!res.ok) return null;
    const j = (await res.json()) as { data?: { id?: string; active?: boolean }[] };
    return (j.data ?? []).filter((m) => m.id && m.active !== false && !NOT_CHAT.test(m.id)).map((m) => m.id!).sort();
  } catch {
    return null;
  }
}
/** the best current model this key can use, other than the one that failed */
const nextModel = (provider: Provider, failed: string, avail: string[]): string | null =>
  FALLBACK[provider].find((m) => m !== failed && avail.includes(m)) ?? avail.find((m) => m !== failed) ?? null;

async function callModel(provider: Provider, key: string, model: string, question: string, g: Grounding, signal: AbortSignal): Promise<string> {
  const P = PROVIDERS[provider];
  const headers: Record<string, string> = { "Content-Type": "application/json", Authorization: `Bearer ${key}` };
  if (provider === "openrouter") {
    headers["HTTP-Referer"] = location.origin;
    headers["X-Title"] = "Visvarupa"; // header values must be ISO-8859-1: "Viśvarūpa" would make fetch() throw
  }
  const user = `Question: ${question}\n\nSubgraph retrieved from the Viśvarūpa graph (${g.lines.length} lines). ` +
    `"A —predicate→ B [address]" is an edge grounded in that verse; ■ heads an entity's neighbourhood; ` +
    `✺ is a hub joining the same figure or concept across Sacred Texts; ⟿ is a karma chain (cause → effect).\n\n${g.lines.join("\n")}`;
  let res: Response;
  try {
    res = await fetch(P.endpoint, {
      method: "POST", headers, signal,
      body: JSON.stringify({ model, temperature: 0.2, messages: [{ role: "system", content: SYSTEM }, { role: "user", content: user }] }),
    });
  } catch (e) {
    if ((e as Error).name === "AbortError") throw new ScholarError("Stopped before the answer arrived.");
    throw new ScholarError(`Could not reach ${P.label}. Check your connection, VPN or content blocker, then ask again.`);
  }
  if (!res.ok) {
    let detail = "";
    try {
      const j = (await res.json()) as { error?: { message?: string } | string; message?: string };
      detail = (typeof j.error === "string" ? j.error : j.error?.message) ?? j.message ?? "";
    } catch { /* not JSON */ }
    const tail = detail ? ` (${detail.slice(0, 220)})` : "";
    if (res.status === 401 || res.status === 403) {
      throw new ScholarError(`${P.label} rejected this key (${res.status}). Check it was copied in full, or create a new one.${tail}`);
    }
    if (res.status === 429) {
      const ra = res.headers.get("retry-after");
      throw new ScholarError(`Rate limit reached (429). Free tiers allow only a few requests per minute${ra ? ` – retry in about ${ra}s` : " – wait a moment"} and ask again.${tail}`);
    }
    if (res.status === 402) throw new ScholarError(`${P.label} reports insufficient credit (402). Pick a free model (on OpenRouter, ids ending “:free”).${tail}`);
    if (res.status === 404 || (res.status === 400 && /model/i.test(detail))) {
      throw new ModelGone(`${P.label} does not recognise the model “${model}”. Check the model id in the settings.${tail}`);
    }
    throw new ScholarError(`${P.label} returned an error (${res.status}).${tail}`);
  }
  const j = (await res.json()) as { choices?: { message?: { content?: string } }[] };
  const text = j.choices?.[0]?.message?.content?.replace(/<think>[\s\S]*?<\/think>/g, "").trim();
  if (!text) throw new ScholarError(`${P.label} returned an empty answer. Try again, or another model.`);
  return text;
}

async function ask(question: string, provider: Provider, key: string, model: string,
  onModel?: (provider: Provider, model: string) => void): Promise<void> {
  const id = ++session.seq;
  const fallback = [...session.turns].reverse().find((t) => t.grounding?.entities.length)?.grounding?.entities;
  setTurns((ts) => [...ts, { id, q: question, phase: "index", provider, model }]);
  const ctl = new AbortController();
  session.inflight?.abort();
  session.inflight = ctl;
  const t0 = performance.now();
  try {
    const g = await retrieve(question, fallback, (phase) => patchTurn(id, { phase }));
    if (ctl.signal.aborted) throw new ScholarError("Stopped.");
    if (!g.entities.length) {
      patchTurn(id, { phase: "empty", grounding: g });
      return;
    }
    patchTurn(id, { phase: "ask", grounding: g });
    let answer: string;
    try {
      answer = await callModel(provider, key, model, question, g, ctl.signal);
    } catch (e) {
      if (!(e instanceof ModelGone)) throw e;
      // the provider retired this model: ask once more with the best one this key can use, and keep it
      const avail = await listModels(provider, key, ctl.signal);
      const next = avail ? nextModel(provider, model, avail) : null;
      if (!next) throw e;
      const label = PROVIDERS[provider].label;
      patchTurn(id, { model: next, note: `${label} no longer serves “${model}”, so this answer used “${next}”, now your model.` });
      onModel?.(provider, next);
      answer = await callModel(provider, key, next, question, g, ctl.signal);
    }
    patchTurn(id, { phase: "done", answer, ms: performance.now() - t0 });
  } catch (e) {
    patchTurn(id, { phase: "error", error: e instanceof ScholarError ? e.message : `Retrieval failed: ${String(e)}` });
  } finally {
    if (session.inflight === ctl) session.inflight = null;
  }
}

// ── where a verse address lives: "bg:2.20" → Bhagavad Gītā 2.20 (from the site index, loaded once) ──────────
interface Place { slug: string; label: string; passages: boolean }
type Places = (locus: string) => Place | null;
let placesFn: Places | null = null;
const placesP = packs().then((ps) => {
  placesFn = (locus) => {
    const p = locusPlace(ps, locus);
    return p ? { slug: p.pack.slug, label: p.label, passages: p.pack.has_passages } : null;
  };
  return placesFn;
}).catch(() => null);
function usePlaces(): Places | null {
  const [f, setF] = useState<Places | null>(() => placesFn);
  useEffect(() => {
    if (!f) void placesP.then((x) => { if (x) setF(() => x); });
  }, [f]);
  return f;
}

/** a verse's English (with who it is by) or its IAST, from the text shard; null when the pack ships no passages */
interface VerseView { en?: string; by?: EnglishBy | null; iast?: string }
const verseCache = new Map<string, Promise<VerseView | null>>();
function loadVerse(slug: string, locus: string): Promise<VerseView | null> {
  const k = `${slug}|${locus}`;
  let p = verseCache.get(k);
  if (!p) {
    p = Promise.all([loadManifest(slug), loadText(slug, locus.split(":")[0], unitOf(locus))]).then(([m, t]) => {
      const v = t[locus] ?? t[locus.replace(/[a-f]+$/, "")];
      if (!v) return null;
      const by = v.en ? englishBy(v.gloss, m.sources) : null;
      // English is shown only with its attribution, so a study rendering is never mistaken for a translator's work
      return { en: by ? v.en : undefined, by, iast: v.sa };
    }).catch(() => null);
    verseCache.set(k, p);
  }
  return p;
}
function useVerse(place: Place | null | undefined, locus: string): VerseView | null {
  const k = place?.passages ? `${place.slug}|${locus}` : null;
  const [v, setV] = useState<{ k: string; v: VerseView | null } | null>(null);
  useEffect(() => {
    if (!k || !place) return;
    let live = true;
    void loadVerse(place.slug, locus).then((x) => { if (live) setV({ k, v: x }); });
    return () => { live = false; };
  }, [k]); // eslint-disable-line react-hooks/exhaustive-deps
  return v && v.k === k ? v.v : null;
}
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n).replace(/\s+\S*$/, "")}…` : s);

// ── answer parsing: ANSWER / KEY POINTS / NOTE (lenient – a model that ignores the shape still renders well) ───
interface Parsed { answer: string; points: string[]; note: string }
const BULLET = /^\s*(?:[-*•]|\d+[.)])\s+/;
const HEAD = /^\s*(#{1,4}\s*)?(\*\*|__)?\s*(short answer|answer|summary|key points|main points|points|details|notes?|caveats?|gaps?|limits?)\s*(\*\*|__)?\s*(:)?\s*(\*\*|__)?\s*(.*)$/i;

function parseAnswer(raw: string): Parsed {
  const sec = { answer: [] as string[], points: [] as string[], note: [] as string[] };
  const push = (where: keyof typeof sec, line: string) => {
    const l = line.trim();
    if (!l) return;
    if (where !== "points") { sec[where].push(l.replace(BULLET, "")); return; }
    if (BULLET.test(l) || !sec.points.length) sec.points.push(l.replace(BULLET, ""));
    else sec.points[sec.points.length - 1] += ` ${l}`;
  };
  const text = raw.replace(/\r/g, "");
  let cur: keyof typeof sec | null = null;
  const pre: string[] = [];
  for (const line of text.split("\n")) {
    const m = HEAD.exec(line);
    // a heading needs a colon, markdown emphasis, or a line of its own ("Note that…" stays prose)
    if (m && (m[1] || m[2] || m[5] || !m[7].trim())) {
      const w = m[3].toLowerCase();
      cur = /answer|summary/.test(w) ? "answer" : /point|detail/.test(w) ? "points" : "note";
      push(cur, m[7].replace(/^\s*(\*\*|__)\s*/, ""));
      continue;
    }
    if (cur) push(cur, line);
    else pre.push(line);
  }
  if (cur === null) {
    // no headings: the first prose paragraph is the answer, bullets are key points, later prose joins the points
    for (const block of text.split(/\n{2,}/)) {
      const ls = block.split("\n").filter((l) => l.trim());
      if (!ls.length) continue;
      const prose = ls.some((l) => !BULLET.test(l));
      for (const l of ls) push(BULLET.test(l) ? "points" : !sec.answer.length || (prose && !sec.points.length && sec.answer.length < 4) ? "answer" : "points", l);
    }
  } else {
    for (const l of pre) push(sec.answer.length ? "points" : "answer", l);
  }
  const strip = (s: string) => s.replace(/^#{1,4}\s+/, "").trim();
  return { answer: strip(sec.answer.join(" ")), points: sec.points.map(strip).filter(Boolean), note: strip(sec.note.join(" ")) };
}
/** the verse addresses an answer cites, in the order a reader meets them */
function citeOrder(p: Parsed): string[] {
  const all = [p.answer, ...p.points, p.note].join("\n").match(new RegExp(LOCUS_SRC, "g")) ?? [];
  return [...new Set(all)];
}

// a citation group: "[bg:2.20; bg:2.23]", "(bg:2.20)" or bare "bg:2.20, bg:2.22" (ranges "bg:2.24–2.25" keep the first)
const ONE = String.raw`${LOCUS_SRC}(?:\s*[–—-]\s*\d+(?:\.\d+)*\b)?`;
const GRP = String.raw`${ONE}(?:\s*(?:[,;&–—-]|\band\b|\bto\b)\s*${ONE})*`;
const CITE_SRC = String.raw`\s*\[\s*(${GRP})\s*\]|\s*\(\s*(${GRP})\s*\)|(${GRP})|\*\*([^*]+)\*\*`;

/** prose with every citation group turned into small numbered markers and **bold** kept */
function Inline({ text, cite }: { text: string; cite: (locus: string, key: number) => ReactNode }) {
  const re = new RegExp(CITE_SRC, "g");
  const out: ReactNode[] = [];
  let last = 0, k = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const grp = m[1] ?? m[2] ?? m[3];
    if (grp) {
      const ls = [...new Set(grp.match(new RegExp(LOCUS_SRC, "g")) ?? [])];
      out.push(<span key={k++} className="sc-cites">{ls.map((l) => cite(l, k++))}</span>);
    } else out.push(<strong key={k++}>{m[4]}</strong>);
    last = re.lastIndex;
  }
  out.push(text.slice(last));
  return <>{out}</>;
}

// ── the answer map: the figures and ideas behind an answer, on a fixed radial layout (no simulation) ─────────
interface MNode { key: string; id: string; label: string; kind: string; slug?: string; hub?: boolean; hit?: boolean; x: number; y: number; sub?: string }
interface MLink { a: string; b: string; edges: EdgeRec[]; hub?: string; cited: boolean }
interface MapLayout { nodes: MNode[]; links: MLink[]; vb: [number, number, number, number] }

function layoutMap(g: Grounding, cited: ReadonlySet<string>): MapLayout | null {
  const hits = g.entities.slice(0, 8);
  if (!hits.length) return null;
  const hitIds = new Set(hits.map((h) => h.id));
  const hubs = g.hubs.map((hb) => ({ ...hb, m: hb.members.filter((id) => hitIds.has(id)) })).filter((hb) => hb.m.length >= 2).slice(0, 2);
  const H = hits.length;
  const per = Math.max(2, Math.min(6, Math.floor(24 / H)));
  const nodes = new Map<string, MNode>();
  // the question's own entities on a ring (one alone sits at the centre); shared hubs join them in the middle
  const R1 = H === 1 ? 0 : 96 + 10 * Math.max(0, H - 4);
  hits.forEach((h, i) => {
    const a = -Math.PI / 2 + (2 * Math.PI * i) / H;
    nodes.set(h.id, { key: h.id, id: h.id, slug: h.slug, label: h.label, kind: h.kind, hit: true, sub: h.short ?? h.packTitle, x: R1 * Math.cos(a), y: R1 * Math.sin(a) });
  });
  hubs.forEach((hb, j) => nodes.set(`hub:${hb.id}`, { key: `hub:${hb.id}`, id: hb.id, label: hb.label, kind: "hub", hub: true, x: 0, y: (j - (hubs.length - 1) / 2) * 44 }));
  // each entity's strongest neighbours fan outwards from it – edges whose verse the answer cites first
  const score = (e: EdgeRec) => (e.locus && cited.has(e.locus) ? 10 : 0) + (layerOf(e.p) === "structural" ? 0 : 2);
  for (const h of hits) {
    const hn = nodes.get(h.id)!;
    const cand = g.edges
      .map((e, j) => ({ e, j, o: e.s === h.id ? e.t : e.s }))
      .filter(({ e }) => (e.s === h.id || e.t === h.id) && e.s !== e.t)
      .sort((a, b) => score(b.e) - score(a.e) || a.j - b.j);
    const mine: string[] = [];
    for (const c of cand) {
      if (mine.length >= per) break;
      if (!nodes.has(c.o) && !mine.includes(c.o) && g.nodes[c.o]) mine.push(c.o);
    }
    const k = mine.length;
    const base = H === 1 ? -Math.PI / 2 : Math.atan2(hn.y, hn.x);
    const span = H === 1 ? 2 * Math.PI * (1 - 1 / Math.max(k, 1)) : Math.min(2.3, ((2 * Math.PI) / H) * 0.9);
    const r = H === 1 ? 118 : 70;
    mine.forEach((o, j) => {
      const a = k === 1 ? base : base - span / 2 + (span * j) / (k - 1);
      const n = g.nodes[o];
      nodes.set(o, { key: o, id: o, slug: n.slug, label: n.label, kind: n.kind, x: hn.x + r * Math.cos(a), y: hn.y + r * Math.sin(a) });
    });
  }
  const pairs = new Map<string, MLink>();
  for (const e of g.edges) {
    if (e.s === e.t || !nodes.has(e.s) || !nodes.has(e.t)) continue;
    const k = [e.s, e.t].sort().join("|");
    const l = pairs.get(k) ?? { a: e.s, b: e.t, edges: [], cited: false };
    l.edges.push(e);
    if (e.locus && cited.has(e.locus)) l.cited = true;
    pairs.set(k, l);
  }
  const links = [...pairs.values()];
  for (const hb of hubs) for (const id of hb.m) links.push({ a: `hub:${hb.id}`, b: id, edges: [], hub: hb.label, cited: false });
  const ns = [...nodes.values()];
  // bounds from each label's approximate width on its side of the dot, so no name is clipped
  const ext = (n: MNode): [number, number] => {
    const chars = Math.max(Math.min(22, n.label.length) * (n.hit || n.hub ? 7 : 6.1), n.sub ? Math.min(22, n.sub.length) * 5.4 : 0) + 14;
    return n.x > 8 ? [n.x - 12, n.x + chars] : n.x < -8 ? [n.x - chars, n.x + 12] : [n.x - chars / 2, n.x + chars / 2];
  };
  const xe = ns.map(ext), ys = ns.map((n) => n.y);
  const x0 = Math.min(...xe.map((e) => e[0])) - 6, x1 = Math.max(...xe.map((e) => e[1])) + 6;
  const y0 = Math.min(...ys) - 34, y1 = Math.max(...ys) + 34;
  return { nodes: ns, links, vb: [x0, y0, x1 - x0, y1 - y0] };
}

const shortLabel = (s: string) => (s.length > 22 ? `${s.slice(0, 21)}…` : s);

function AnswerMap({ g, cited, places }: { g: Grounding; cited: ReadonlySet<string>; places: Places | null }) {
  const { openDrawer } = useUI();
  const L = useMemo(() => layoutMap(g, cited), [g, cited]);
  const [hot, setHot] = useState<{ node?: string; link?: number } | null>(null);
  // a map wider than a phone panel starts centred on its middle
  const wrap = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = wrap.current;
    if (el && el.scrollWidth > el.clientWidth) el.scrollLeft = (el.scrollWidth - el.clientWidth) / 2;
  }, [L]);
  if (!L || L.nodes.length < 2) return null;
  const byKey = new Map(L.nodes.map((n) => [n.key, n]));
  const name = (k: string) => byKey.get(k)?.label ?? k;
  const openNode = (n: MNode) => (n.hub ? openDrawer({ type: "hub", id: n.id }) : n.slug ? openDrawer({ type: "node", slug: n.slug, id: n.id }) : undefined);
  const openLink = (l: MLink) => {
    const e = l.edges[0];
    if (e) openDrawer({ type: "edge", slug: e.slug, s: e.s, p: e.p, t: e.t });
    else if (l.hub) openDrawer({ type: "hub", id: l.a.slice(4) });
  };
  const keyOpen = (fn: () => void) => (e: ReactKeyboardEvent) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); fn(); } };

  let caption: ReactNode = "Tap a dot to see what the graph records about it, or a line to see the verse behind it.";
  if (hot?.node) {
    const n = byKey.get(hot.node);
    if (n) caption = n.hub ? <><b>{n.label}</b>: the same idea, named in several Sacred Texts.</>
      : <><b>{n.label}</b> · {n.kind}{n.hit ? " · found in your question" : ""}</>;
  } else if (hot?.link !== undefined) {
    const l = L.links[hot.link];
    if (l?.hub) caption = <><b>{name(l.b)}</b> belongs to the shared idea <b>{l.hub}</b>.</>;
    else if (l) {
      const e = l.edges[0];
      const at = e.locus ? places?.(e.locus)?.label ?? e.locus : null;
      caption = <><b>{name(e.s)}</b> {humanPred(e.p)} <b>{name(e.t)}</b>{at ? <> · {at}</> : null}{e.review ? " · under review" : ""}</>;
    }
  }

  return (
    <section className="sc-sec sc-map" aria-label="Map of this answer">
      <h3 className="sc-h">Map of this answer</h3>
      <div className="sc-map-wrap" ref={wrap}>
      <svg className="sc-map-svg" viewBox={L.vb.join(" ")} role="group" aria-label={`${L.nodes.length} figures and ideas behind this answer`}
        style={{ ["--vbw" as string]: `${Math.round(L.vb[2])}px` }} onMouseLeave={() => setHot(null)}>
        <g>
          {L.links.map((l, i) => {
            const A = byKey.get(l.a)!, B = byKey.get(l.b)!;
            const on = !hot || (hot.node ? l.a === hot.node || l.b === hot.node : hot.link === i);
            const cls = `sc-ml${l.hub ? " hub" : ""}${l.cited ? " cited" : ""}${l.edges[0]?.review ? " rv" : ""}${on ? "" : " dim"}`;
            return (
              <g key={i} className={cls} onMouseEnter={() => setHot({ link: i })} onClick={() => openLink(l)}>
                <line className="sc-ml-hit" x1={A.x} y1={A.y} x2={B.x} y2={B.y} />
                <line className="sc-ml-vis" x1={A.x} y1={A.y} x2={B.x} y2={B.y} />
              </g>
            );
          })}
        </g>
        <g>
          {L.nodes.map((n) => {
            const on = !hot || hot.node === n.key || (hot.node ? L.links.some((l) => (l.a === hot.node && l.b === n.key) || (l.b === hot.node && l.a === n.key))
              : hot.link !== undefined && (L.links[hot.link]?.a === n.key || L.links[hot.link]?.b === n.key));
            const r = n.hub ? 7 : n.hit ? 7 : 4.2;
            const anchor = n.x > 8 ? "start" : n.x < -8 ? "end" : "middle";
            const lx = anchor === "start" ? r + 5 : anchor === "end" ? -(r + 5) : 0;
            // a question entity carries its Sacred Text on a second line ("Ātman / Principal Upaniṣads")
            const above = anchor === "middle" && !(n.y > 0 || n.hub);
            const ly = anchor === "middle" ? (above ? -(r + 6) - (n.sub ? 12 : 0) : r + 13) : n.sub ? -1 : 4;
            return (
              <g key={n.key} className={`sc-mn${n.hit ? " hit" : ""}${n.hub ? " hub" : ""}${on ? "" : " dim"}`} transform={`translate(${n.x.toFixed(1)},${n.y.toFixed(1)})`}
                role="button" tabIndex={0} aria-label={`${n.label}${n.hub ? ", an idea shared across texts" : `, ${kindNoun(n.kind)}`}. Open details`}
                onMouseEnter={() => setHot({ node: n.key })} onFocus={() => setHot({ node: n.key })} onBlur={() => setHot(null)}
                onClick={() => openNode(n)} onKeyDown={keyOpen(() => openNode(n))}>
                <circle className="sc-mn-hit" r={r + 7} />
                {n.hub ? <rect className="sc-mn-hub" x={-r} y={-r} width={r * 2} height={r * 2} transform="rotate(45)" />
                  : <circle r={r} style={{ fill: kindVar(n.kind), stroke: n.hit && n.slug ? packColor(n.slug) : undefined }} />}
                <text className="sc-mn-t" x={lx} y={ly} textAnchor={anchor}>
                  {shortLabel(n.label)}
                  {n.sub ? <tspan className="sc-mn-sub" x={lx} dy={12}>{shortLabel(n.sub)}</tspan> : null}
                </text>
              </g>
            );
          })}
        </g>
      </svg>
      </div>
      <p className="sc-map-cap" aria-live="polite">{caption}</p>
      <ul className="sc-map-key" aria-label="Key">
        <li><span className="k hit" aria-hidden />From your question</li>
        <li><span className="k nb" aria-hidden />Linked in the graph</li>
        <li><span className="k cited" aria-hidden />Cited above</li>
        {L.links.some((l) => l.hub) ? <li><span className="k hub" aria-hidden />Same idea, another text</li> : null}
      </ul>
    </section>
  );
}

// ── sources: every cited verse, numbered, with its English (or IAST) and what the graph says it grounds ─────
const FIRST_SOURCES = 5;
function Sources({ tid, order, known, why, places, flash }: {
  tid: number; order: string[]; known: ReadonlySet<string>; why: Record<string, string>; places: Places | null; flash: number | null;
}) {
  const [all, setAll] = useState(false);
  useEffect(() => { if (flash !== null && flash > FIRST_SOURCES) setAll(true); }, [flash]);
  const shown = all ? order : order.slice(0, FIRST_SOURCES);
  return (
    <section className="sc-sec sc-sources" aria-label="Sources">
      <h3 className="sc-h">Sources <span className="sc-h-n">{order.length} {order.length === 1 ? "verse" : "verses"}</span></h3>
      <ol className="sc-src-list">
        {shown.map((l, i) => (
          <SourceRow key={l} id={`sc-src-${tid}-${i + 1}`} n={i + 1} locus={l} place={places?.(l)} why={why[l]} unverified={!known.has(l)} flash={flash === i + 1} />
        ))}
      </ol>
      {order.length > FIRST_SOURCES ? (
        <button type="button" className="sc-more" onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${order.length} sources`}</button>
      ) : null}
    </section>
  );
}

function SourceRow({ id, n, locus, place, why, unverified, flash }: {
  id: string; n: number; locus: string; place: Place | null | undefined; why?: string; unverified: boolean; flash: boolean;
}) {
  const v = useVerse(place, locus);
  const ref = useRef<HTMLLIElement>(null);
  useEffect(() => { if (flash) ref.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }); }, [flash]);
  return (
    <li ref={ref} id={id} className={`sc-src${flash ? " flash" : ""}${unverified ? " unv" : ""}`}>
      <span className="sc-src-n" aria-hidden>{n}</span>
      <div className="sc-src-bd">
        <div className="sc-src-hd">
          {place ? (
            <a className="sc-src-t" title="Read this verse" href={href(readRoute(place.slug, locus))}>{place.label}</a>
          ) : <span className="sc-src-t">{locus}</span>}
          <span className="sc-src-code">{locus}</span>
        </div>
        {v?.en ? (
          <p className="sc-src-en">“{clip(v.en, 230)}” {v.by ? <span className={`sc-src-by${v.by.study ? " study" : ""}`} title={v.by.title}>{v.by.label}</span> : null}</p>
        ) : v?.iast ? <p className="sc-src-iast" lang="sa-Latn">{clip(v.iast, 150)}</p> : null}
        {why ? <p className="sc-src-why">In the graph: {why}</p> : null}
        {unverified ? <p className="sc-src-warn">Not among the verses retrieved for this question. Check it before relying on it.</p> : null}
      </div>
    </li>
  );
}

// ════════════════════════════════════════════════════════════════════════════════════════════════════════════
const SUGGESTIONS = [
  "How is ātman described across the Gītā, the Upaniṣads and the Vedas?",
  "What set Kaikeyī's boons in motion, and what did they cost Daśaratha?",
  "Which curses and vows surround Bhīṣma's birth?",
  "Who cursed Rāvaṇa, and why?",
];

export default function Scholar() {
  const { setScholarOpen, setHighlight, drawer, paletteOpen } = useUI();
  const turns = useTurns();
  const nTexts = useIndex()?.packs.length;
  const [provider, setProviderState] = useState<Provider>(() => (lsGet(PROVIDER_STORE) === "openrouter" ? "openrouter" : "groq"));
  const [keys, setKeys] = useState<Record<Provider, string>>(() => ({ groq: lsGet(PROVIDERS.groq.keyStore), openrouter: lsGet(PROVIDERS.openrouter.keyStore) }));
  const [models, setModels] = useState<Record<Provider, string>>(() => ({
    groq: lsGet(PROVIDERS.groq.modelStore) || PROVIDERS.groq.model,
    openrouter: lsGet(PROVIDERS.openrouter.modelStore) || PROVIDERS.openrouter.model,
  }));
  const [draftKey, setDraftKey] = useState("");
  const [showSettings, setShowSettings] = useState(() => !lsGet(PROVIDERS[lsGet(PROVIDER_STORE) === "openrouter" ? "openrouter" : "groq"].keyStore));
  const [q, setQ] = useState("");
  const P = PROVIDERS[provider];
  const key = keys[provider];
  const model = models[provider].trim() || P.model;
  const busy = turns.some(isBusy);

  const bodyRef = useRef<HTMLDivElement>(null);
  const askRef = useRef<HTMLTextAreaElement>(null);
  const keyRef = useRef<HTMLInputElement>(null);

  const setProvider = (p: Provider) => { setProviderState(p); lsSet(PROVIDER_STORE, p); setDraftKey(""); if (!keys[p]) setShowSettings(true); };
  const saveKey = (e: FormEvent) => {
    e.preventDefault();
    const k = draftKey.trim();
    if (!k) return;
    lsSet(P.keyStore, k);
    setKeys((ks) => ({ ...ks, [provider]: k }));
    setDraftKey("");
    setShowSettings(false);
    setTimeout(() => askRef.current?.focus(), 0);
  };
  const clearKey = () => {
    lsSet(P.keyStore, "");
    setKeys((ks) => ({ ...ks, [provider]: "" }));
    setShowSettings(true);
    setTimeout(() => keyRef.current?.focus(), 0);
  };
  const setModel = (v: string) => {
    setModels((m) => ({ ...m, [provider]: v }));
    lsSet(P.modelStore, v.trim() && v.trim() !== P.model ? v.trim() : "");
  };
  /** a retired model was replaced while answering: keep the replacement (stored only when it is not the default) */
  const switchModel = useCallback((p: Provider, m: string) => {
    setModels((ms) => ({ ...ms, [p]: m }));
    lsSet(PROVIDERS[p].modelStore, m !== PROVIDERS[p].model ? m : "");
  }, []);
  // the model field suggests the chat models this key can use (fetched when the settings open)
  const [avail, setAvail] = useState<Partial<Record<Provider, string[]>>>({});
  useEffect(() => {
    if (!showSettings || !key || avail[provider]) return;
    let live = true;
    void listModels(provider, key).then((l) => { if (live && l?.length) setAvail((a) => ({ ...a, [provider]: l })); });
    return () => { live = false; };
  }, [showSettings, key, provider, avail]);

  const submit = useCallback((text?: string) => {
    const question = (text ?? q).trim();
    if (!question || !key || busy) return;
    setQ("");
    void ask(question, provider, key, model, switchModel);
  }, [q, key, busy, provider, model, switchModel]);

  // focus on open; Esc closes the panel unless the drawer / palette has it
  useEffect(() => {
    (key ? askRef.current : keyRef.current)?.focus();
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !drawer && !paletteOpen) setScholarOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [drawer, paletteOpen, setScholarOpen]);

  // a new question scrolls to its own start (not the bottom: the answer is read top-down)
  const lastId = turns[turns.length - 1]?.id;
  useEffect(() => {
    if (lastId === undefined) return;
    bodyRef.current?.querySelector<HTMLElement>(`[data-turn="${lastId}"]`)?.scrollIntoView({ block: "start", behavior: "smooth" });
  }, [lastId]);

  /** gold-ring the answer's entities in one Sacred Text's map, and step aside so the map and its inspector show */
  const showInMap = (g: Grounding, slug: string) => {
    setHighlight(g.entities.map((h) => h.id));
    const first = g.entities.find((h) => h.slug === slug);
    setScholarOpen(false);
    navigate({ view: "explore", slug, sel: first?.id });
  };

  return (
    <aside className="sc-panel" aria-label="Scholar – ask the Sacred Texts">
      <header className="sc-hd">
        <div className="stack" style={{ gap: 4 }}>
          <span className="eyebrow">Scholar · every answer cites its verses</span>
          <h2 className="display-3">Ask the {sacredTexts(nTexts)}</h2>
        </div>
        <div className="row" style={{ gap: 6 }}>
          {turns.length ? <button className="btn" onClick={() => setTurns(() => [])} disabled={busy} title="Clear this session's conversation">Clear</button> : null}
          <button className="btn icon" onClick={() => setScholarOpen(false)} aria-label="Close Scholar">✕</button>
        </div>
      </header>

      <div className="sc-body" ref={bodyRef}>
        <details className="sc-settings" open={showSettings} onToggle={(e) => setShowSettings(e.currentTarget.open)}>
          <summary>
            <span className="eyebrow">AI key &amp; model</span>
            <span className="small muted">{P.label} · {key ? <>key ••••{key.slice(-4)}</> : "no key yet"} · <span className="mono">{model}</span></span>
          </summary>
          <div className="sc-settings-bd">
            <div className="seg" role="group" aria-label="Provider">
              {(Object.keys(PROVIDERS) as Provider[]).map((p) => (
                <button key={p} className={p === provider ? "on" : ""} aria-pressed={p === provider} onClick={() => setProvider(p)}>
                  {PROVIDERS[p].label}{keys[p] ? " ✓" : ""}
                </button>
              ))}
            </div>
            {key ? (
              <div className="sc-keyrow">
                <span className="small">Key saved in this browser <span className="mono muted">••••{key.slice(-4)}</span></span>
                <button className="btn" onClick={clearKey}>Clear key</button>
              </div>
            ) : (
              <form className="sc-keyrow" onSubmit={saveKey}>
                <label className="sr-only" htmlFor="sc-key">{P.label} API key</label>
                <input id="sc-key" ref={keyRef} className="field" type="password" autoComplete="off" spellCheck={false}
                  placeholder={`Paste your ${P.label} key here`} value={draftKey} onChange={(e) => setDraftKey(e.target.value)} />
                <button className="btn gilt" type="submit" disabled={!draftKey.trim()}>Save</button>
              </form>
            )}
            <label className="stack" style={{ gap: 6 }}>
              <span className="eyebrow">Model</span>
              <span className="sc-keyrow">
                <input className="field mono" value={models[provider]} spellCheck={false} onChange={(e) => setModel(e.target.value)}
                  list={avail[provider]?.length ? `sc-models-${provider}` : undefined} />
                {avail[provider]?.length ? (
                  <datalist id={`sc-models-${provider}`}>{avail[provider]!.map((m) => <option key={m} value={m} />)}</datalist>
                ) : null}
                {models[provider].trim() !== P.model ? <button className="btn" type="button" onClick={() => setModel(P.model)}>Default</button> : null}
              </span>
            </label>
            <p className="sc-privacy">
              Your key is stored only in this browser’s localStorage and is sent only from this browser to {P.label}.
              Nothing is proxied, logged or stored on a Viśvarūpa server. Retrieval runs locally; only your question and a
              compact, verse-cited subgraph (≤ {fmt(CAP)} characters) leave the page.
            </p>
          </div>
        </details>

        {!key ? (
          <div className="sc-empty plate bookplate">
            <span className="eyebrow">One-time setup · about a minute · free</span>
            <p className="serif">Scholar writes its answers with an AI model you choose. To use it, add a free key once:</p>
            <ol className="sc-steps">
              <li>Open <a href={P.keysUrl} target="_blank" rel="noopener noreferrer">{P.keysUrl.replace(/^https:\/\//, "")}</a> and sign in.</li>
              <li>Create a key and copy it.</li>
              <li>Paste it in the box above and press <b>Save</b>.</li>
            </ol>
            <p className="small muted">The key stays in this browser. Everything else on the site (reading, maps, search) works without it.</p>
          </div>
        ) : null}

        {key && !turns.length ? (
          <div className="sc-intro">
            <p className="serif muted">Ask in plain English. You get a short answer first, then the verses it rests on and a map of
              the figures and ideas behind it. Try one:</p>
            <div className="sc-sugg">
              {SUGGESTIONS.map((s) => <button key={s} className="sc-sugg-btn" onClick={() => submit(s)} disabled={busy}>{s}</button>)}
            </div>
          </div>
        ) : null}

        {turns.map((t) => (
          <TurnView key={t.id} t={t} onShowMap={showInMap} />
        ))}
      </div>

      <form className="sc-composer" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <label className="sr-only" htmlFor="sc-q">Question</label>
        <textarea id="sc-q" ref={askRef} className="field" rows={2} value={q} disabled={!key}
          placeholder={key ? "Ask a question, e.g. Who is Karṇa?" : "Add a key above to ask"}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); } }} />
        {busy ? (
          <button type="button" className="btn" onClick={() => session.inflight?.abort()}>Stop</button>
        ) : (
          <button type="submit" className="btn solid" disabled={!key || !q.trim()}>Ask</button>
        )}
        <span className="sc-hint small muted">Enter to ask · Shift+Enter new line · Esc closes</span>
      </form>
    </aside>
  );
}

function TurnView({ t, onShowMap }: { t: Turn; onShowMap: (g: Grounding, slug: string) => void }) {
  const g = t.grounding;
  const places = usePlaces();
  const known = useMemo(() => new Set(g?.loci ?? []), [g]);
  const parsed = useMemo(() => (t.answer ? parseAnswer(t.answer) : null), [t.answer]);
  const order = useMemo(() => (parsed ? citeOrder(parsed) : []), [parsed]);
  const cited = useMemo(() => new Set(order), [order]);
  const [flash, setFlash] = useState<number | null>(null);
  useEffect(() => {
    if (flash === null) return;
    const x = setTimeout(() => setFlash(null), 1800);
    return () => clearTimeout(x);
  }, [flash]);
  // one "show on the map" door per Sacred Text the answer's entities come from
  const byText = useMemo(() => {
    const m = new Map<string, { slug: string; title: string; short: string; n: number }>();
    for (const h of g?.entities ?? []) {
      const x = m.get(h.slug) ?? { slug: h.slug, title: h.packTitle, short: h.short ?? h.packTitle, n: 0 };
      x.n++;
      m.set(h.slug, x);
    }
    return [...m.values()];
  }, [g]);
  const cite = (l: string, k: number) => {
    const n = order.indexOf(l) + 1;
    const unv = !known.has(l);
    const where = places?.(l)?.label ?? l;
    return (
      <button key={k} type="button" className={`sc-cite${unv ? " unv" : ""}`} onClick={() => setFlash(n)}
        title={`${where}${unv ? " · not among the retrieved verses, verify it" : ""}`} aria-label={`Source ${n}: ${where}`}>{n}</button>
    );
  };
  const status = t.phase === "index" ? "Opening every Sacred Text…"
    : t.phase === "retrieve" ? "Finding the figures, ideas and verses your question touches…"
      : t.phase === "ask" ? `Writing the answer with ${PROVIDERS[t.provider].label}…` : null;
  const finished = t.phase === "done" || t.phase === "error";

  return (
    <article className="sc-turn" data-turn={t.id}>
      <div className="sc-q">
        <span className="eyebrow">Your question</span>
        <p>{t.q}</p>
      </div>
      {status ? (
        <div className="stack" style={{ gap: 8 }} aria-live="polite">
          <span className="small muted">{status}</span>
          <Loading h={54} />
        </div>
      ) : null}

      {parsed ? (
        <div className="sc-answer">
          {parsed.answer ? (
            <div className="sc-summary">
              <h3 className="sc-h">Answer</h3>
              <p><Inline text={parsed.answer} cite={cite} /></p>
            </div>
          ) : null}
          {parsed.points.length ? (
            <div className="sc-points">
              <h3 className="sc-h">Key points</h3>
              <ul>{parsed.points.map((p, i) => <li key={i}><Inline text={p} cite={cite} /></li>)}</ul>
            </div>
          ) : null}
          {parsed.note ? <p className="sc-caveat"><Inline text={parsed.note} cite={cite} /></p> : null}
        </div>
      ) : null}
      {t.note ? <p className="small muted sc-note" role="status">{t.note}</p> : null}
      {t.phase === "empty" ? (
        <p className="empty">No figure, place or idea in the Sacred Texts matched this question. Try naming one, such as Bhīṣma, Kaikeyī,
          dharma, ātman or Indra, or a text such as the Gītā.</p>
      ) : null}
      {t.error ? <p className="sc-error" role="alert">{t.error}</p> : null}

      {g && order.length ? <Sources tid={t.id} order={order} known={known} why={g.why} places={places} flash={flash} /> : null}
      {g && t.phase === "done" ? <AnswerMap g={g} cited={cited} places={places} /> : null}

      {finished && g?.entities.length ? (
        <section className="sc-sec sc-explore" aria-label="Explore further">
          <h3 className="sc-h">Explore further</h3>
          <p className="sc-explore-lede">See them ringed in gold on the map of:</p>
          <div className="sc-explore-row">
            {byText.map((x) => (
              <button key={x.slug} className="btn gilt sc-go sc-go-pk" onClick={() => onShowMap(g, x.slug)}
                title={`Open the ${x.title} map with ${x.n === 1 ? "this one" : `these ${x.n}`} ringed in gold`}>
                {x.short} <span className="sc-go-n">{x.n}</span>
              </button>
            ))}
          </div>
          <div className="sc-explore-row">
            {g.hubs.map((h) => (
              <button key={h.id} className="btn sc-go" onClick={() => navigate({ view: "map", hub: h.id })} title="See this idea across every Sacred Text">
                ✺ {h.label} across the texts
              </button>
            ))}
            {g.chains.map((c) => (
              <button key={`${c.slug}/${c.id}`} className="btn sc-go" title={c.title}
                onClick={() => navigate({ view: "explore", slug: c.slug, tab: "chains", chain: c.id })}>⟿ Cause and effect: {c.title}</button>
            ))}
          </div>
        </section>
      ) : null}

      {g && g.entities.length ? (
        <details className="sc-ground">
          <summary>
            <span className="eyebrow">How this answer was found</span>
            <span className="small muted">{g.entities.length} entities · {g.lines.length} graph lines sent to the model</span>
          </summary>
          <div className="sc-ground-bd">
            <div className="row" style={{ gap: 6 }}>
              {g.entities.map((h) => <EntityChip key={h.id} slug={h.slug} id={h.id} label={h.label} kind={h.kind} pack />)}
            </div>
            <ol className="sc-lines">{g.lines.map((l, i) => <li key={i} className={l.startsWith("■") || l.startsWith("⟿") ? "hd" : ""}>{l}</li>)}</ol>
            <div className="row" style={{ gap: 6 }}>
              {t.answer ? <Pill>{PROVIDERS[t.provider].label} · {t.model}{t.ms ? ` · ${(t.ms / 1000).toFixed(1)}s` : ""}</Pill> : null}
              <Pill>{fmt(g.chars)} characters</Pill>
            </div>
          </div>
        </details>
      ) : null}
    </article>
  );
}
