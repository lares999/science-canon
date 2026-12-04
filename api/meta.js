// GET /api/meta?path=/explore/… – reached only through vercel.json's crawler rewrite (link-preview bots). Returns the
// deployed index.html with route-specific Open Graph / Twitter tags; the SPA itself is untouched, so a visitor whose
// browser happens to match still gets the full app.
import { getCanon, siteUrl } from "./_lib/data.js";
import { injectMeta, routeMeta } from "./_lib/meta.js";

let shellP = null;

/** the deployed index.html (this deployment first, then the production site); a bare shell if neither answers */
function shell(request) {
  if (!shellP) {
    shellP = (async () => {
      const bypass = process.env.VERCEL_AUTOMATION_BYPASS_SECRET;
      const headers = { accept: "text/html", "user-agent": "visvarupa-meta/1", ...(bypass ? { "x-vercel-protection-bypass": bypass } : {}) };
      for (const origin of new Set([new URL(request.url).origin, siteUrl()])) {
        try {
          const r = await fetch(`${origin}/index.html`, { headers });
          const html = r.ok ? await r.text() : "";
          if (html.includes("<head")) return html;
        } catch {
          /* next origin */
        }
      }
      return "";
    })();
    shellP.then((h) => { if (!h) shellP = null; }, () => { shellP = null; });
  }
  return shellP;
}

export async function GET(request) {
  const u = new URL(request.url);
  const path = (u.searchParams.get("path") || "/").replace(/^\/*/, "/");
  const params = new URLSearchParams(u.searchParams);
  params.delete("path");
  const [canon, html] = await Promise.all([getCanon(request), shell(request)]);
  const meta = await routeMeta(canon, path, params);
  return new Response(injectMeta(html, meta), {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "public, max-age=0, s-maxage=3600, stale-while-revalidate=86400",
      "x-robots-tag": "all",
    },
  });
}
export const HEAD = GET;
