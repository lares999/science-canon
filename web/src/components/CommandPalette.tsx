// ⌘K / Ctrl+K – instant search across all packs, hubs and karma chains (search shards load on first open).
import { useEffect, useMemo, useRef, useState } from "react";
import { entityTable, loadChains, loadHubs, loadSearch, packs } from "../lib/data";
import { fold, kindGlyph, kindNoun, kindVar, packColor } from "../lib/format";
import { conceptRoute, multiText } from "../lib/concepts";
import { FLAGSHIP_CONCEPTS } from "../lib/presets";
import { navigate } from "../lib/router";
import { ABOUT_KEYWORDS, CREATOR } from "../lib/siteMeta";
import { useUI } from "../lib/store";

interface Item {
  kind: "entity" | "hub" | "chain" | "locus" | "page";
  key: string;
  label: string;
  meta: string;
  color: string;
  glyph: string;
  glyphColor: string;
  rank: number;
  go: () => void;
}

let corpus: Promise<Item[]> | null = null;

/** Site pages, searchable at once (no shard to wait for): one entry per keyword, collapsed to one result. */
const PAGES: Item[] = [
  ...ABOUT_KEYWORDS.map((k): Item => ({
    kind: "page", key: fold(k), label: `About · ${CREATOR.name}`, meta: "who made this · /about", color: "var(--gilt)",
    glyph: "✦", glyphColor: "var(--gilt)", rank: 950, go: () => navigate({ view: "about" }),
  })),
  ...["Sūtra Path", "Sutra Path", "paths", "path finder", "shortest path", "six degrees", "connect two figures", "find connections",
    "connections"].map((k): Item => ({
    kind: "page", key: fold(k), label: "Find Connections · Sūtra Path", meta: "see how the verses link any two names · /paths", color: "var(--gilt)",
    glyph: "⌇", glyphColor: "var(--gilt)", rank: 960, go: () => navigate({ view: "paths" }),
  })),
  ...["Contribute", "Open Renaissance", "Renaissance", "help", "suggest a text", "report a mistake", "add a scripture", "MCP",
    "add to your AI"].map((k): Item => ({
    kind: "page", key: fold(k), label: "Contribute · Open Renaissance", meta: "use it in your AI, suggest a text, or add one · /renaissance",
    color: "var(--gilt)", glyph: "✦", glyphColor: "var(--gilt)", rank: 955, go: () => navigate({ view: "renaissance" }),
  })),
];

function buildCorpus(openLocus: (l: string) => void): Promise<Item[]> {
  return (async () => {
    const ps = await packs();
    const items: Item[] = [];
    await Promise.all(ps.map(async (p) => {
      const [s, t] = await Promise.all([loadSearch(p.slug), entityTable(p.slug)]);
      const seen = new Set<number>();
      for (const [key, idxs] of s.keys) {
        for (const i of idxs) {
          const r = t.rows[i];
          if (!r) continue;
          const first = !seen.has(i);
          seen.add(i);
          items.push({
            kind: "entity", key: fold(key), label: r[1], meta: `${p.title.en} · ${kindNoun(r[2])}`, color: packColor(p.slug),
            glyph: kindGlyph(r[2]), glyphColor: kindVar(r[2]), rank: r[4] + (first ? 0.5 : 0),
            go: () => navigate({ view: "explore", slug: p.slug, focus: r[0] }),
          });
        }
      }
      if (p.counts.karma_chains) {
        const c = await loadChains(p.slug);
        for (const ch of c.chains) {
          items.push({
            kind: "chain", key: fold(ch.title), label: ch.title, meta: `${p.title.en} · karma chain · ${ch.length} steps`,
            color: packColor(p.slug), glyph: "⟿", glyphColor: "var(--vermilion)", rank: ch.length * 10,
            go: () => navigate({ view: "chains", slug: p.slug, chain: ch.id }),
          });
        }
      }
    }));
    const hubs = await loadHubs();
    for (const h of hubs) {
      if (multiText(h)) {
        const slug = h.id.split("/").pop() ?? "";
        const flagship = FLAGSHIP_CONCEPTS.includes(slug);
        for (const k of [h.label, `${h.label} concept evolution`, ...(flagship ? ["concept evolution", "evolution"] : [])]) {
          items.push({
            kind: "page", key: fold(k), label: `${h.label} · across the texts`,
            meta: `across ${new Set(h.members.map((m) => m.pack)).size} Sacred Texts · /concepts/${slug}`, color: "var(--gilt)",
            glyph: "≋", glyphColor: "var(--gilt)", rank: flagship ? 990 : 940, go: () => navigate(conceptRoute(h.id, hubs)),
          });
        }
      }
    }
    for (const h of hubs) {
      items.push({
        kind: "hub", key: fold(h.label), label: h.label, meta: `shared by ${new Set(h.members.map((m) => m.pack)).size} Sacred Texts`,
        color: "var(--gilt)", glyph: "✺", glyphColor: "var(--gilt)", rank: 1000 + h.members.length,
        go: () => navigate({ view: "map", hub: h.id }),
      });
    }
    void openLocus;
    return items;
  })();
}

export function CommandPalette() {
  const { paletteOpen, setPaletteOpen, openDrawer } = useUI();
  const [q, setQ] = useState("");
  const [items, setItems] = useState<Item[] | null>(null);
  const [sel, setSel] = useState(0);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!paletteOpen) return;
    setQ("");
    setSel(0);
    setTimeout(() => input.current?.focus(), 0);
    corpus ??= buildCorpus((l) => openDrawer({ type: "locus", locus: l }));
    corpus.then(setItems);
  }, [paletteOpen, openDrawer]);

  const results = useMemo<Item[]>(() => {
    const t = q.trim();
    if (!t) return [];
    if (/^[a-z][a-z0-9-]*:[a-z0-9.]+$/i.test(t)) {
      return [{ kind: "locus", key: t, label: t, meta: "open verse", color: "var(--gilt)", glyph: "¶",
        glyphColor: "var(--gilt)", rank: 1e9, go: () => openDrawer({ type: "locus", locus: t.toLowerCase() }) }];
    }
    const f = fold(t);
    const best = new Map<string, Item & { score: number }>();
    for (const it of [...PAGES, ...(items ?? [])]) {
      const pos = it.key.indexOf(f);
      if (pos < 0) continue;
      const score = (pos === 0 ? 2000 : 0) + (it.key.length === f.length ? 3000 : 0) + Math.min(it.rank, 900) - it.key.length;
      const k = `${it.kind}|${it.label}|${it.meta}`;
      const prev = best.get(k);
      if (!prev || prev.score < score) best.set(k, { ...it, score });
    }
    return [...best.values()].sort((a, b) => b.score - a.score).slice(0, 40);
  }, [q, items, openDrawer]);

  if (!paletteOpen) return null;
  const choose = (it: Item) => {
    setPaletteOpen(false);
    it.go();
  };
  return (
    <div className="palette-scrim" onClick={() => setPaletteOpen(false)}>
      <div className="palette" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Search">
        <input ref={input} value={q} placeholder="Search people, places, ideas, karma chains — or a verse like bg:2.47"
          onChange={(e) => { setQ(e.target.value); setSel(0); }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") { e.preventDefault(); setSel((s) => Math.min(s + 1, results.length - 1)); }
            else if (e.key === "ArrowUp") { e.preventDefault(); setSel((s) => Math.max(s - 1, 0)); }
            else if (e.key === "Enter" && results[sel]) choose(results[sel]);
          }} />
        <ul>
          {!items && q && !results.length ? <li className="empty">Loading search shards…</li> : null}
          {items && q && !results.length ? <li className="empty">No match in the Sacred Texts.</li> : null}
          {!q ? <li className="empty small">Try “Bhīṣma”, “dharma”, “Hanumān”, “Kaikeyī”, “ātman” or “mbh:6.24.47”.</li> : null}
          {results.map((r, i) => (
            <li key={`${r.kind}${r.label}${r.meta}`} className={i === sel ? "on" : ""} onMouseEnter={() => setSel(i)} onClick={() => choose(r)}>
              <span className="dot" style={{ background: r.color }} />
              <span style={{ color: r.glyphColor, width: 14, textAlign: "center" }}>{r.glyph}</span>
              <span className="lab">{r.label}</span>
              <span className="meta">{r.meta}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
