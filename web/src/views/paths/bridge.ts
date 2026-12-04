// Tiny, engine-free helpers shared by the Sūtra Path page and the 3D Cosmos path panel (so the Cosmos chunk does not
// pull the canon engine in statically: it is imported on demand when a path is flown).

/** the label each kind of tie carries on a step, in reader's words */
export const BRIDGE_TEXT: Record<string, string> = {
  "shared-hub": "Same idea, another text", "verse-parallel": "Same verse, another text", "doctrinal-resonance": "Similar teaching",
  causal: "Cause & effect", doctrinal: "Teaching", structural: "Named together",
};
/** "https://visvarupa.vercel.app/explore/…" → "/explore/…" (in-app links keep the current origin) */
export const appPath = (url: string | null | undefined): string => (url ? url.replace(/^https?:\/\/[^/]+/, "") || "/" : "/");
/** some labels are lowercase in the data ("dharma", "aṣṭāvakra"): capitalise for display headings only */
export const cap = (s: string): string => (s ? s[0].toLocaleUpperCase() + s.slice(1) : s);
