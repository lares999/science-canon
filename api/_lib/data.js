// Shard access for the serverless functions. Locally (node --test, `pnpm dev`, `pnpm preview`) the compiled data is
// read from disk; on Vercel it is fetched from the deployment's own CDN (web/dist/data is served as static files), so
// the function bundle never carries the corpus. One Canon per warm instance, cached at module level.
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Canon, SITE_DEFAULT } from "./canon.js";

const CACHE_MAX = 800; // parsed shards kept per warm instance (FIFO)
const REPO = fileURLToPath(new URL("../..", import.meta.url));
const CANDIDATES = [["web", "public", "data"], ["web", "dist", "data"], ["public", "data"], ["dist", "data"]];

/** Canonical public origin for every link a tool returns (never a preview URL). */
export function siteUrl() {
  const env = process.env.VISVARUPA_SITE_URL
    || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "");
  return (env || SITE_DEFAULT).replace(/\/$/, "");
}

/** directory holding api-index.json on this machine, or null (on Vercel the data lives on the CDN) */
export function localDataDir() {
  const env = process.env.VISVARUPA_DATA_DIR;
  if (env) return existsSync(join(env, "api-index.json")) ? env : null;
  if (process.env.VERCEL) return null;
  for (const base of [process.cwd(), REPO]) {
    for (const segs of CANDIDATES) {
      const dir = join(base, ...segs);
      if (existsSync(join(dir, "api-index.json"))) return dir;
    }
  }
  return null;
}

/** loader(path under data/) → parsed JSON, or null when the shard does not exist */
export function createLoader({ dir = null, origin = null, headers = {} } = {}) {
  const cache = new Map();
  return (rel) => {
    let p = cache.get(rel);
    if (!p) {
      p = dir ? readLocal(dir, rel) : readRemote(origin, rel, headers);
      p.catch(() => cache.delete(rel));
      cache.set(rel, p);
      if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
    }
    return p;
  };
}

async function readLocal(dir, rel) {
  if (rel.split("/").includes("..")) return null;
  try {
    return JSON.parse(await readFile(join(dir, ...rel.split("/")), "utf-8"));
  } catch (e) {
    if (e && e.code === "ENOENT") return null;
    throw e;
  }
}

async function readRemote(origin, rel, headers) {
  const r = await fetch(`${origin}/data/${rel}`, { headers });
  if (r.status === 404) return null;
  const type = r.headers.get("content-type") ?? "";
  if (r.ok && type.includes("text/html")) return null; // a host's SPA fallback, not a shard
  if (!r.ok) throw Object.assign(new Error(`data/${rel}: HTTP ${r.status}`), { status: r.status });
  return r.json();
}

let canonP = null;

/** The Canon for this instance: local data if present, else this deployment's CDN, else (a protected preview with
 *  no bypass secret) the production site's data – every origin serves a self-consistent index + shard set. */
export function getCanon(request) {
  if (!canonP) {
    canonP = (async () => {
      const dir = localDataDir();
      if (dir) {
        const load = createLoader({ dir });
        return new Canon(await mustIndex(load, dir), load, { site: siteUrl() });
      }
      const bypass = process.env.VERCEL_AUTOMATION_BYPASS_SECRET;
      const headers = bypass ? { "x-vercel-protection-bypass": bypass } : {};
      const origins = [process.env.VISVARUPA_DATA_ORIGIN, request ? new URL(request.url).origin : null, siteUrl()]
        .filter(Boolean).map((o) => o.replace(/\/$/, ""));
      let last;
      for (const origin of [...new Set(origins)]) {
        try {
          const load = createLoader({ origin, headers });
          return new Canon(await mustIndex(load, origin), load, { site: siteUrl() });
        } catch (e) {
          last = e;
        }
      }
      throw last ?? new Error("no data origin");
    })();
    canonP.catch(() => { canonP = null; });
  }
  return canonP;
}

async function mustIndex(load, where) {
  const ix = await load("api-index.json");
  if (!ix) throw new Error(`api-index.json not found at ${where}: run \`uv run visvarupa compile\``);
  return ix;
}

/** tests: forget the cached instance */
export function resetCanon() {
  canonP = null;
}
