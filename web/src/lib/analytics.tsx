// Vercel Web Analytics: cookieless, anonymous pageviews, production builds only (never in `pnpm dev`).
// The insights script cannot see hash routes, so every view is reported by hand as a clean path
// (/explore/mahabharata) plus a route pattern (/explore/[slug]) that groups like pages in the dashboard.
// Only the view's path is sent: no query (?v=, ?sel=, ?hub=), no Scholar input, no key.
import { Analytics } from "@vercel/analytics/react";
import type { Route } from "./router";

export function pageOf(r: Route): { route: string; path: string } {
  switch (r.view) {
    case "explore": {
      let route = "/explore";
      let path = "/explore";
      if (r.slug) { route += "/[slug]"; path += `/${r.slug}`; }
      if (r.book) { route += "/book/[book]"; path += `/book/${r.book}`; }
      if (r.focus) { route += "/focus/[entity]"; path += `/focus/${r.focus}`; }
      if (r.read) { route += "/read/[unit]"; path += `/read/${r.read}`; }
      // the pack workspace tabs are distinct pages (2D graph is the default)
      if (r.slug && r.tab && r.tab !== "graph" && !r.book && !r.focus && !r.read) { route += `/${r.tab}`; path += `/${r.tab}`; }
      return { route, path };
    }
    case "observatory":
      return r.slug ? { route: "/cosmos/[slug]", path: `/cosmos/${r.slug}` } : { route: "/cosmos", path: "/cosmos" };
    case "chains":
      if (r.slug && r.chain) return { route: "/chains/[slug]/[chain]", path: `/chains/${r.slug}/${r.chain}` };
      return r.slug ? { route: "/chains/[slug]", path: `/chains/${r.slug}` } : { route: "/chains", path: "/chains" };
    case "paths":
      return { route: "/paths", path: "/paths" };
    case "concepts":
      return r.hub ? { route: "/concepts/[hub]", path: `/concepts/${r.hub}` } : { route: "/concepts", path: "/concepts" };
    case "notfound": // never the mistyped path itself: it may hold anything
      return { route: "/404", path: "/404" };
    case "compare":
    case "renaissance":
    case "about":
      return { route: `/${r.view}`, path: `/${r.view}` };
    default:
      return { route: "/", path: "/" };
  }
}

export function SiteAnalytics({ route }: { route: Route }) {
  if (!import.meta.env.PROD) return null;
  const p = pageOf(route);
  return <Analytics route={p.route} path={p.path} />;
}
