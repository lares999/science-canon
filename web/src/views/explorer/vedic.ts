// The Vedic verse ledger, read deterministically from a verse's own links (`[PRED, entityIdx, review]`): the one-line
// Anukramaṇī summary (devatā · ṛṣi · chandas · concepts) and the folding of one seer recorded under two names
// (yv:1.1 "Parameṣṭhī Prajāpati (ṛṣi, VS)" = "Prajāpatiḥ (parameṣṭhī-)"). Nothing here is inferred beyond the links
// and the entity labels.
import type { EntityTable } from "../../lib/data";
import { fold } from "../../lib/format";

type Link = [string, number, number];

/** qualifier words that only say what the entity is or which saṃhitā recorded it */
const GENERIC = new Set(["rsi", "rsih", "rishi", "vs", "av", "rv", "sv", "metre", "meter", "devata", "deity"]);

/** a label's name and its parenthetical qualifiers */
function parts(label: string): { main: string; quals: string[] } {
  const quals: string[] = [];
  const main = label.replace(/\s*\(([^()]*)\)/g, (_m, q: string) => { quals.push(q.trim()); return ""; }).replace(/\s+/g, " ").trim();
  return { main: main || label, quals };
}

/** a qualifier carrying no name: generic words only, an id-disambiguation suffix ("bharadvaja-fa83"), or the name again */
function noise(q: string, main: string): boolean {
  if (/^[a-z]+(?:-[a-z]+)*-[0-9a-f]{4}$/.test(q)) return true;
  const words = q.split(/[\s,]+/).map(fold).filter(Boolean);
  return !words.length || words.every((w) => GENERIC.has(w)) || fold(q) === fold(main);
}

/** the label without its noise qualifiers: "Parameṣṭhī Prajāpati (ṛṣi, VS)" → "Parameṣṭhī Prajāpati";
 *  "Prajāpatiḥ (parameṣṭhī-)" keeps its qualifier (it is part of the name) */
export function cleanLabel(label: string): string {
  const { main, quals } = parts(label);
  const keep = quals.filter((q) => !noise(q, main));
  return keep.length ? `${main} ${keep.map((q) => `(${q})`).join(" ")}` : main;
}

/** the bare name: every qualifier dropped ("agni (fire)" → "agni") */
const bareLabel = (label: string): string => parts(label).main;

/** the forms a name token takes in a compound or after sandhi: folded, final visarga dropped (Prajāpatiḥ → prajapati)
 *  or voiced to -r (Satyadhṛtiḥ → satyadhrtir-), final -o read as -a (Autathyo = Autathyaḥ) or kept (Luśo-dhānāka) */
function forms(w: string): string[] {
  const t = fold(w).replace(/\s+/g, "");
  const base = t.replace(/h$/, "");
  return [...new Set([base, base.replace(/o$/, "a"), t.endsWith("h") ? `${base}r` : base])].filter(Boolean);
}

function permutations<T>(xs: T[]): T[][] {
  if (xs.length <= 1) return [xs];
  return xs.flatMap((x, i) => permutations([...xs.slice(0, i), ...xs.slice(i + 1)]).map((p) => [x, ...p]));
}
/** every way of spelling a sequence of tokens, one form per token */
const spellings = (ts: string[][]): string[] =>
  ts.reduce<string[]>((acc, f) => acc.flatMap((a) => f.map((x) => a + x)), [""]);

/** every spelling of a seer's name as one string, the name and its qualifiers in any order, doubled letters collapsed:
 *  "Prajāpatiḥ (parameṣṭhī-)" and "Parameṣṭhī Prajāpati (ṛṣi, VS)" share "paramesthiprajapati"; "Hāritaḥ (kumāra-)"
 *  and "Kumārahārita" share "kumaraharita" */
function seerKeys(label: string): Set<string> {
  const { main, quals } = parts(label);
  const words = [main, ...quals.filter((q) => !noise(q, main))].flatMap((s) => s.split(/[\s:]+/)).filter((w) => fold(w));
  const orders = words.length <= 4 ? permutations(words) : [words];
  return new Set(orders.flatMap((o) => spellings(o.map(forms))).map((s) => s.replace(/(.)\1+/g, "$1")));
}

export interface Seer {
  /** the entity shown (the better-ranked one) */
  i: number;
  /** the other entities recorded as the same seer in this verse */
  also: number[];
}

/** fold the ṛṣis of one verse recorded under two spellings into one, keeping the better-ranked entity (higher degree,
 *  then the label with no qualifier of its own, then the earlier row) */
export function dedupeSeers(ids: readonly number[], table: EntityTable): Seer[] {
  const uniq = [...new Set(ids)].filter((i) => table.rows[i]);
  if (uniq.length < 2) return uniq.map((i) => ({ i, also: [] }));
  const keys = uniq.map((i) => seerKeys(table.rows[i][1]));
  const parent = uniq.map((_, k) => k);
  const find = (k: number): number => (parent[k] === k ? k : (parent[k] = find(parent[k])));
  for (let a = 0; a < uniq.length; a++) for (let b = a + 1; b < uniq.length; b++) {
    if ([...keys[a]].some((x) => keys[b].has(x))) parent[find(b)] = find(a);
  }
  const groups = new Map<number, number[]>();
  uniq.forEach((i, k) => { const r = find(k); groups.set(r, [...(groups.get(r) ?? []), i]); });
  const own = (i: number) => (cleanLabel(table.rows[i][1]) === bareLabel(table.rows[i][1]) ? 0 : 1);
  const better = (a: number, b: number) => (table.rows[b][4] ?? 0) - (table.rows[a][4] ?? 0) || own(a) - own(b) || a - b;
  return [...groups.values()].map((g) => {
    const s = [...g].sort(better);
    return { i: s[0], also: s.slice(1) };
  });
}

/** tooltip of a folded seer chip: every id it stands for stays reachable */
export function seerTitle(s: Seer, table: EntityTable): string | undefined {
  if (!s.also.length) return undefined;
  return [s.i, ...s.also].map((i) => `${table.rows[i][1]} · ${table.rows[i][0]}`).join("\n")
    + "\n(one seer, recorded under two names)";
}

/** one part of the Anukramaṇī line: a lead ("Hymn to"), names, a tail ("metre") */
export interface AnukPart { key: string; lead?: string; names: string[]; tail?: string; italic?: boolean }

const cap = (s: string) => s.charAt(0).toLocaleUpperCase() + s.slice(1);
const uniqBy = (xs: string[]) => { const seen = new Set<string>(); return xs.filter((x) => { const k = fold(x); if (seen.has(k)) return false; seen.add(k); return true; }); };

/** the Anukramaṇī summary of a verse – "Hymn to Agni · Seen by Vaiśvāmitro Madhucchandāḥ · Gāyatrī metre · on yajña,
 *  hotṛ" – from its HAS_DEVATA / HAS_DEVATA_ASCRIPTION / HAS_RISHI / HAS_CHANDAS / ABOUT_CONCEPT links; null when the
 *  verse carries no index fact (devatā, ṛṣi or chandas) */
export function anukramani(links: readonly Link[] | undefined, table: EntityTable): AnukPart[] | null {
  const by = (p: string) => [...new Set((links ?? []).filter(([q, i]) => q === p && table.rows[i]).map(([, i]) => i))];
  const lab = (i: number) => table.rows[i][1];
  const devata = uniqBy(by("HAS_DEVATA").map((i) => cleanLabel(lab(i))));
  const ascription = uniqBy(by("HAS_DEVATA_ASCRIPTION").map((i) => cleanLabel(lab(i))));
  const seers = dedupeSeers(by("HAS_RISHI"), table).map((s) => cleanLabel(lab(s.i)));
  const chandas = uniqBy(by("HAS_CHANDAS").map((i) => cap(cleanLabel(lab(i)))));
  if (!devata.length && !ascription.length && !seers.length && !chandas.length) return null;
  const gods = new Set(devata.map((d) => fold(bareLabel(d))));
  const concepts = uniqBy(by("ABOUT_CONCEPT").map((i) => bareLabel(lab(i)))).filter((c) => !gods.has(fold(c))).slice(0, 3);
  const out: AnukPart[] = [];
  if (devata.length) out.push({ key: "d", lead: "Hymn to", names: devata });
  else if (ascription.length) out.push({ key: "d", lead: "Devatā", names: ascription, italic: true });
  if (seers.length) out.push({ key: "r", lead: "Seen by", names: seers });
  if (chandas.length) out.push({ key: "c", names: chandas, tail: chandas.length > 1 ? "metres" : "metre" });
  if (concepts.length) out.push({ key: "a", lead: "on", names: concepts, italic: true });
  return out;
}
