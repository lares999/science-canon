// Concept Evolution (/concepts/<slug>): one cross-text hub read across the Sacred Texts in canonical sequence.
// Links are built without loading the 0.4 MB API index: a hub's slug is the last segment of its id, or the full id
// when two hubs share that segment (canon:concept/svarga vs canon:place/svarga).
import type { Route } from "./router";

/** canonical sequence of the Sacred Texts (pack ids) along the tapestry */
export const CANON_SEQUENCE = ["veda", "upan", "ram", "mbh", "gita", "yoga", "devi", "ashta", "trika"];
export const canonRank = (packId: string): number => {
  const i = CANON_SEQUENCE.indexOf(packId);
  return i < 0 ? CANON_SEQUENCE.length : i;
};

/** URL slug of a hub's Concept Evolution page */
export function conceptSlug(id: string, hubs?: readonly { id: string }[]): string {
  const slug = id.split("/").pop() ?? id;
  return hubs && hubs.filter((h) => h.id.endsWith(`/${slug}`)).length > 1 ? id : slug;
}

export const conceptRoute = (id: string, hubs?: readonly { id: string }[]): Route => ({ view: "concepts", hub: conceptSlug(id, hubs) });

/** a hub joins several Sacred Texts (the only hubs a tapestry is worth drawing for) */
export const multiText = (h: { members: { pack: string }[] }): boolean => new Set(h.members.map((m) => m.pack)).size >= 2;
