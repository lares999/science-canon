import { existsSync, readFileSync, rmSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig, type Connect, type Plugin } from "vite";

// `pnpm dev` / `pnpm preview` serve the serverless functions of ../api (the MCP server, the OG cards, the crawler
// meta tags) with the very Web-standard handlers Vercel runs, so the MCP modal's live test works locally too.
// The handlers are imported lazily on the first /api request: `vite build` never touches the root node_modules.
const HOP = new Set(["connection", "content-length", "host", "transfer-encoding", "keep-alive", "upgrade", "expect"]);
const localApi = (): Plugin => {
  const mount = (mw: Connect.Server, dataDir: string) => {
    mw.use(async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
      const m = /^\/api\/(mcp|og|meta)(?=[/?]|$)/.exec(req.url ?? "");
      if (!m) return next();
      try {
        process.env.VISVARUPA_DATA_DIR ??= dataDir;
        const mod = await import(pathToFileURL(resolve(__dirname, `../api/${m[1]}.js`)).href);
        const method = (req.method ?? "GET").toUpperCase();
        const handler = mod[method] ?? mod.GET;
        const chunks: Buffer[] = [];
        if (method !== "GET" && method !== "HEAD") for await (const c of req) chunks.push(c as Buffer);
        const headers = new Headers();
        for (const [k, v] of Object.entries(req.headers)) if (v !== undefined && !HOP.has(k)) headers.set(k, Array.isArray(v) ? v.join(", ") : v);
        const response: Response = await handler(new Request(`http://${req.headers.host ?? "localhost"}${req.url}`,
          { method, headers, body: chunks.length ? Buffer.concat(chunks) : undefined }));
        res.statusCode = response.status;
        response.headers.forEach((v, k) => res.setHeader(k, v));
        res.end(Buffer.from(await response.arrayBuffer()));
      } catch (e) {
        res.statusCode = 500;
        res.setHeader("content-type", "text/plain; charset=utf-8");
        res.end(`local /api error: ${e instanceof Error ? e.stack ?? e.message : String(e)}`);
      }
    });
  };
  return {
    name: "visvarupa-local-api",
    configureServer(server) { mount(server.middlewares, resolve(__dirname, "public/data")); },
    configurePreviewServer(server) { mount(server.middlewares, resolve(__dirname, "dist/data")); },
  };
};

// The raw generated artwork (public/images/*.png, ~34 MB) is the *source* for pipeline/scripts/process_assets.py;
// only the optimised WebP in public/assets ships. Vite copies all of public/ into dist/, so drop the originals.
const dropRawImages = (): Plugin => ({
  name: "visvarupa-drop-raw-images",
  apply: "build",
  closeBundle() {
    rmSync(resolve(__dirname, "dist/images"), { recursive: true, force: true });
  },
});

// Absolute site URL for the Open Graph / Twitter tags in index.html (%VITE_SITE_URL%): share cards need absolute image
// URLs. On Vercel this is the project's production domain (a custom domain once one is attached).
process.env.VITE_SITE_URL ??= process.env.VERCEL_PROJECT_PRODUCTION_URL
  ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
  : "https://visvarupa.vercel.app";

// The number of Sacred Texts in the share-card copy (%VITE_SACRED_TEXTS% / %VITE_SACRED_TEXTS_LC%) is read from the
// compiled data, never typed: crawlers do not run the app, so index.html gets it at build time.
const NUM = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve"];
const indexJson = resolve(__dirname, "public/data/index.json");
const nTexts = existsSync(indexJson) ? (JSON.parse(readFileSync(indexJson, "utf-8")).packs?.length ?? 0) : 0;
const textsPhrase = nTexts ? `${NUM[nTexts] ?? String(nTexts)} Sacred Texts` : "The Sacred Texts";
process.env.VITE_SACRED_TEXTS ??= textsPhrase;
process.env.VITE_SACRED_TEXTS_LC ??= nTexts && NUM[nTexts] ? textsPhrase.replace(/^\w/, (c) => c.toLowerCase()) : "the Sacred Texts";

// Static SPA with clean paths (/explore/…, base "/"): the host rewrites app paths to index.html (vercel.json).
// Data lives in public/data (built by `uv run visvarupa compile`) and is fetched lazily, shard by shard.
// three.js is reachable only through dynamic import() from the 3D Observatory, so it lands in its own lazy chunk.
export default defineConfig({
  base: "/",
  plugins: [react(), dropRawImages(), localApi()],
  build: {
    // hashed JS/CSS → dist/build/ (immutable). dist/assets/ holds the un-hashed copperplate WebP (revalidated).
    assetsDir: "build",
    target: "es2022",
    // the only large chunk is the lazy 3D scene (three.js, ~147 KB gz) – fetched only when the Observatory opens
    chunkSizeWarningLimit: 650,
    sourcemap: false,
    cssCodeSplit: true,
    rollupOptions: {
      output: { manualChunks: { react: ["react", "react-dom"] } },
    },
  },
  // the browser imports the MCP server's canon engine (../api/_lib/canon.js): allow exactly that directory, never the
  // repo root (data/raw holds the © BORI text)
  server: { port: 5173, fs: { allow: [__dirname, resolve(__dirname, "../api/_lib")] } },
});
