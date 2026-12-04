// The cross-canon engine in the browser: the same canon.js the MCP server runs (api/_lib/canon.js), over the same
// compiled data/api-index.json (~0.4 MB gz, fetched only by the pages that need it: /paths, /concepts, the Cosmos path
// flight). Search, Sūtra Paths and concept comparisons run locally in a few milliseconds; shards load lazily.
import { Canon } from "../../../api/_lib/canon.js";
import { SITE_URL } from "./router";

export type { BridgeType, ConceptResult, NodeRef, PathHop, PathResult, Resonance, SearchHit } from "../../../api/_lib/canon.js";
export { fold } from "../../../api/_lib/canon.js";

const BASE = `${import.meta.env.BASE_URL}data/`;
const shards = new Map<string, Promise<unknown | null>>();

/** data/ shard → JSON, or null when it does not exist (404, or a host's HTML fallback) */
function load(rel: string): Promise<unknown | null> {
  let p = shards.get(rel);
  if (!p) {
    p = fetch(BASE + rel, { cache: /^[^/]+\/[0-9a-f]{8,}\//.test(rel) ? "force-cache" : "no-cache" }).then((r) => {
      const type = r.headers.get("content-type") ?? "";
      if (r.status === 404 || type.includes("text/html")) return null;
      if (!r.ok) throw new Error(`${r.status} data/${rel}`);
      return r.json();
    });
    p.catch(() => shards.delete(rel));
    shards.set(rel, p);
  }
  return p;
}

let canonP: Promise<Canon> | null = null;
/** the one Canon of this tab (canonical links point at the production site) */
export function loadCanon(): Promise<Canon> {
  if (!canonP) {
    canonP = load("api-index.json").then((ix) => {
      if (!ix) throw new Error("data/api-index.json is missing: run `uv run visvarupa compile`");
      return new Canon(ix, load, { site: SITE_URL });
    });
    canonP.catch(() => { canonP = null; });
  }
  return canonP;
}
export type { Canon };

/** "https://visvarupa.vercel.app/explore/…" → "/explore/…" (in-app links keep the current origin) */
export const localPath = (url: string | null | undefined): string => (url ? url.replace(/^https?:\/\/[^/]+/, "") || "/" : "/");

/** the labels a hop's bridge type carries on the Sūtra Path */
export const BRIDGE_LABEL: Record<string, string> = {
  "shared-hub": "Shared hub", "verse-parallel": "Verse parallel", "doctrinal-resonance": "Doctrinal resonance",
  causal: "Causal", doctrinal: "Doctrinal", structural: "Structural",
};
