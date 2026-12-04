// Voices of the Canon: a verbatim quotation for each figure, taken ONLY from compiled data. Nothing is typed here.
//
//  1. Spoken – the figure's own words, where a Sacred Text ships its passages (has_passages) and a passage names the
//     figure as its speaker. The figure's counterpart in that text is found through the canon hubs
//     (bridges/hubs.json: mbh:person/krishna ⇄ gita:person/krishna). Counterparts without SPOKE edges (ego) are
//     skipped. We take the first verse, in reading order from the counterpart's first cited verse, whose `speaker`
//     is that counterpart (scanning at most MAX_SHARDS text shards).
//  2. Cited – otherwise, the short verbatim Sanskrit `quote` stored in the provenance of one of the figure's own
//     cited edges (ego → prov). Structural edges (co-occurrence, address, narration) carry no quote and are skipped.
//     Candidates are ranked: confident before review, mechanics (curse, boon, vow …) before other relations, then
//     by verse order. Prov shards are large, so we pick the bucket that covers the most figures of a pack first
//     and open at most MAX_BUCKETS per pack.
//  3. Neither – the card shows its role line and first-cited verse only.
import { crc32 } from "../../lib/crc32";
import { cmp, entityTable, loadBooks, loadEgo, loadHubs, loadManifest, loadProv, loadText, sortKey, unitOf } from "../../lib/data";
import { layerKey, MECHANIC_P } from "../../lib/format";
import type { Hub, PackIndexEntry } from "../../lib/types";

export interface Voice {
  kind: "spoken" | "cited";
  /** verbatim from the compiled data (passage `sa`, or prov `quote`) */
  text: string;
  locus: string;
  to?: string;
  /** Sacred Text that owns the verse (for "Read verse") */
  slug: string;
  /** spoken: the speaker's label in that text */
  speaker?: string;
  /** cited: the edge the quote stands on (ids + labels from that text's entity table) */
  edge?: { s: string; p: string; t: string; sLabel: string; tLabel: string };
}

const MAX_SHARDS = 3;
const MAX_BUCKETS = 2;
const byLocus = (a: string | null, b: string | null) => cmp(sortKey(a ?? "~:9999"), sortKey(b ?? "~:9999"));

/** 1 · the figure speaking, in a Sacred Text that ships its passages */
async function spoken(figId: string, packs: PackIndexEntry[], hubs: Hub[]): Promise<Voice | null> {
  const counterparts = hubs.filter((h) => h.members.some((m) => m.id === figId)).flatMap((h) => h.members)
    .filter((m) => m.id !== figId && packs.find((p) => p.id === m.pack)?.has_passages);
  for (const m of counterparts) {
    const pack = packs.find((p) => p.id === m.pack)!;
    try {
      // the counterpart's ego says whether it speaks at all (SPOKE edges) – skip the shards when it never does
      const ego = await loadEgo(pack.slug, m.id).catch(() => null);
      const said = (ego?.n.SPOKE ?? []).map((r) => r[2] ?? (typeof r[0] === "string" ? r[0] : null))
        .filter((l): l is string => !!l).sort(byLocus);
      if (!ego?.total.SPOKE || !said.length) continue;
      const [table, books] = await Promise.all([entityTable(pack.slug), loadBooks(pack.slug)]);
      const i = table.byId.get(m.id);
      const first = (i === undefined ? null : table.rows[i][6]) ?? said[0];
      const corpus = first.split(":")[0];
      const units = books.books.flatMap((b) => b.units.map((u) => u[0]));
      // scan in reading order from the first cited verse up to the unit of the earliest listed spoken verse
      const start = Math.max(0, units.indexOf(unitOf(first)));
      const stop = Math.max(start, units.indexOf(unitOf(said[0])));
      for (const unit of units.slice(start, Math.min(stop + 1, start + MAX_SHARDS))) {
        const shard = await loadText(pack.slug, corpus, unit).catch(() => null);
        if (!shard) continue;
        const locus = Object.keys(shard).sort((a, b) => byLocus(a, b)).find((l) => shard[l].speaker === m.id && shard[l].sa);
        if (locus) return { kind: "spoken", text: shard[locus].sa!, locus, slug: pack.slug, speaker: table.label(m.id) };
      }
    } catch {
      /* this counterpart's shards are unavailable: try the next */
    }
  }
  return null;
}

interface Cand { fig: string; s: string; p: string; t: string; locus: string | null; rank: number; bucket: number }

/** 2 · a quote on one of the figure's own cited edges, for every figure of one Sacred Text */
async function cited(slug: string, figIds: string[]): Promise<Map<string, Voice>> {
  const out = new Map<string, Voice>();
  const [manifest, table] = await Promise.all([loadManifest(slug), entityTable(slug)]);
  const byPred = manifest.layers?.by_predicate;
  const cands = new Map<string, Cand[]>();
  await Promise.all(figIds.map(async (fig) => {
    const ego = await loadEgo(slug, fig).catch(() => null);
    const list: Cand[] = [];
    for (const [p, rows] of Object.entries(ego?.n ?? {})) {
      if (layerKey(p, byPred) === "structural") continue;
      for (const [tgt, dir, locus, review] of rows) {
        if (typeof tgt !== "number") continue;
        const other = table.rows[tgt]?.[0];
        if (!other) continue;
        const [s, t] = dir === ">" ? [fig, other] : [other, fig];
        list.push({ fig, s, p, t, locus, rank: (review ? 2 : 0) + (MECHANIC_P.has(p) ? 0 : 1), bucket: crc32(`${s}|${p}|${t}`) % manifest.prov_buckets });
      }
    }
    list.sort((a, b) => a.rank - b.rank || byLocus(a.locus, b.locus) || (a.p < b.p ? -1 : a.p > b.p ? 1 : 0));
    cands.set(fig, list);
  }));

  const opened = new Set<number>();
  for (let round = 0; round < MAX_BUCKETS; round++) {
    const open = figIds.filter((f) => !out.has(f) && cands.get(f)?.some((c) => !opened.has(c.bucket)));
    if (!open.length) break;
    // the bucket that serves the most unresolved figures (then the most candidates, then the lowest number)
    const score = new Map<number, [number, number]>();
    for (const f of open) {
      const seen = new Set<number>();
      for (const c of cands.get(f)!) {
        if (opened.has(c.bucket)) continue;
        const sc = score.get(c.bucket) ?? [0, 0];
        if (!seen.has(c.bucket)) sc[0]++;
        sc[1]++;
        seen.add(c.bucket);
        score.set(c.bucket, sc);
      }
    }
    const [bucket] = [...score.entries()].sort((a, b) => b[1][0] - a[1][0] || b[1][1] - a[1][1] || a[0] - b[0])[0];
    opened.add(bucket);
    await Promise.all(open.map(async (f) => {
      for (const c of cands.get(f)!) {
        if (c.bucket !== bucket) continue;
        const rec = await loadProv(slug, c.s, c.p, c.t).catch(() => null);
        const item = rec?.prov.find((x) => x.quote && x.locus);
        if (item?.quote && item.locus) {
          out.set(f, { kind: "cited", text: item.quote, locus: item.locus, to: item.to, slug, edge: { s: c.s, p: c.p, t: c.t, sLabel: table.label(c.s), tLabel: table.label(c.t) } });
          return;
        }
      }
    }));
  }
  return out;
}

/** figure id → its voice (or null when the data holds no quotation for it) */
export async function resolveVoices(figures: readonly { id: string; slug: string }[], packs: PackIndexEntry[]): Promise<Record<string, Voice | null>> {
  const res: Record<string, Voice | null> = {};
  const hubs = await loadHubs().catch(() => [] as Hub[]);
  await Promise.all(figures.map(async (f) => {
    res[f.id] = await spoken(f.id, packs, hubs);
  }));
  const rest = new Map<string, string[]>();
  for (const f of figures) if (!res[f.id]) rest.set(f.slug, [...(rest.get(f.slug) ?? []), f.id]);
  await Promise.all([...rest.entries()].map(async ([slug, ids]) => {
    const m = await cited(slug, ids).catch(() => new Map<string, Voice>());
    for (const id of ids) res[id] = m.get(id) ?? null;
  }));
  return res;
}
