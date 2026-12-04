// Clean-path router (History API): /, /cosmos, /explore/<slug>/read/<unit>?v=<locus>, /renaissance, /about …
// Vercel rewrites every app path to index.html (vercel.json) while /api, /data, /assets and /build pass straight
// through. Links stay plain <a href={href(route)}>: one document-level click handler turns same-origin app links
// into pushState navigations, so middle-click / ⌘-click / "copy link" keep working with real URLs.
// Legacy #/… links (every link shared before Phase 10) are rewritten in place before the first paint (index.html)
// and again on hashchange, so they keep landing where they always did.
// A move to another page is a React transition: the current page stays on screen (with a progress hairline in the
// header) until the next one – and its lazy chunk – is ready, so a navigation never flashes an empty placeholder.
// Any path the app does not know is a "notfound" route (the 404 page), never a silent fall-through to the home page.
import { useEffect, useLayoutEffect, useRef, useState, useTransition } from "react";

/** Pack workspace tabs: the 2D studio graph (default), the Sacred Text inside the 3D Cosmos, books & shelf, and
 *  (Mahābhārata / Rāmāyaṇa only) the Karma Chains lens – curses, boons, vows, dharma conflicts traced verse by verse. */
export type PackTab = "graph" | "3d" | "shelf" | "chains";

export type Route =
  | { view: "map"; hub?: string }
  | { view: "explore"; slug?: string; book?: string; focus?: string; read?: string; locus?: string; tab?: PackTab; sel?: string; chain?: string }
  /** the 3D Cosmos (/cosmos; the old /observatory links still parse to it); path = "<from>|<to>" flies a Sūtra Path */
  | { view: "observatory"; slug?: string; focus?: string; path?: string }
  /** the Sūtra Path finder (/paths?from=<id or name>&to=<id or name>) */
  | { view: "paths"; from?: string; to?: string }
  /** a concept's evolution across the Sacred Texts (/concepts/<hub slug>, e.g. /concepts/maya) */
  | { view: "concepts"; hub?: string }
  | { view: "compare" }
  | { view: "chains"; slug?: string; chain?: string }
  | { view: "renaissance" }
  /** the maker's colophon (/about) */
  | { view: "about" }
  /** any path the app does not know (the 404 page) */
  | { view: "notfound"; path: string };

/** Production origin for links that leave the browser (Copy Link, share cards, MCP snippets). */
export const SITE_URL = (import.meta.env.VITE_SITE_URL as string | undefined)?.replace(/\/$/, "") || "https://visvarupa.vercel.app";

/** paths the router never handles: the server owns them (functions, shards, art, hashed bundles, llms.txt) */
const SERVER_PATH = /^\/(?:api|data|assets|build)(?:\/|$)|^\/(?:llms\.txt|og\.jpg|favicon\.png|apple-touch-icon\.png|robots\.txt)$/;

/** "#/explore/x?v=…" → "/explore/x?v=…" (null when the hash is an in-page anchor, not a legacy route) */
export function legacyHashPath(hash: string): string | null {
  return hash.startsWith("#/") ? hash.slice(1) || "/" : null;
}

export function parse(loc: { pathname: string; search: string }): Route {
  const seg = loc.pathname.split("/").filter(Boolean).map(safeDecode);
  const q = new URLSearchParams(loc.search);
  switch (seg[0] ?? "") {
    case "explore": {
      const r: Route = { view: "explore", slug: seg[1] };
      for (let i = 2; i + 1 < seg.length; i += 2) {
        const k = seg[i], v = seg[i + 1];
        if (k === "book") r.book = v;
        else if (k === "focus") r.focus = v;
        else if (k === "read") r.read = v;
      }
      if (q.get("v")) r.locus = q.get("v")!;
      const tab = q.get("tab");
      if (tab === "graph" || tab === "3d" || tab === "shelf" || tab === "chains") r.tab = tab;
      if (q.get("sel")) r.sel = q.get("sel")!;
      if (q.get("chain")) r.chain = q.get("chain")!;
      return r;
    }
    case "cosmos":
    case "observatory":
      return { view: "observatory", slug: seg[1], focus: q.get("focus") ?? undefined, path: q.get("path") ?? undefined };
    case "paths":
      return { view: "paths", from: q.get("from") ?? undefined, to: q.get("to") ?? undefined };
    case "concepts":
      // a hub id whose "/" the host decoded arrives as two segments: rejoin them
      return { view: "concepts", hub: seg.length > 2 ? seg.slice(1).join("/") : seg[1] };
    case "compare":
      return { view: "compare" };
    case "chains":
      return { view: "chains", slug: seg[1], chain: seg[2] };
    case "renaissance":
      return { view: "renaissance" };
    case "about":
      return { view: "about" };
    case "":
    case "index.html":
      return q.get("hub") ? { view: "map", hub: q.get("hub")! } : { view: "map" };
    default:
      return { view: "notfound", path: loc.pathname };
  }
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

export function href(r: Route): string {
  const e = encodeURIComponent;
  switch (r.view) {
    case "explore": {
      let h = "/explore";
      if (r.slug) h += `/${e(r.slug)}`;
      if (r.book) h += `/book/${e(r.book)}`;
      if (r.focus) h += `/focus/${e(r.focus)}`;
      if (r.read) h += `/read/${e(r.read)}`;
      const q = new URLSearchParams();
      if (r.locus) q.set("v", r.locus);
      if (r.tab && r.tab !== "graph") q.set("tab", r.tab);
      if (r.sel) q.set("sel", r.sel);
      if (r.chain) q.set("chain", r.chain);
      const qs = q.toString();
      return qs ? `${h}?${qs}` : h;
    }
    case "observatory": {
      const q = new URLSearchParams();
      if (r.focus) q.set("focus", r.focus);
      if (r.path) q.set("path", r.path);
      const qs = q.toString();
      return `/cosmos${r.slug ? `/${e(r.slug)}` : ""}${qs ? `?${qs}` : ""}`;
    }
    case "paths": {
      const q = new URLSearchParams();
      if (r.from) q.set("from", r.from);
      if (r.to) q.set("to", r.to);
      const qs = q.toString();
      return qs ? `/paths?${qs}` : "/paths";
    }
    case "concepts":
      return r.hub ? `/concepts/${e(r.hub)}` : "/concepts";
    case "compare":
      return "/compare";
    case "chains":
      return `/chains${r.slug ? `/${e(r.slug)}` : ""}${r.chain ? `/${e(r.chain)}` : ""}`;
    case "renaissance":
      return "/renaissance";
    case "about":
      return "/about";
    case "notfound":
      return r.path;
    default:
      return r.view === "map" && r.hub ? `/?hub=${e(r.hub)}` : "/";
  }
}

/** Absolute production URL of a route (what Copy Link and share cards carry). */
export const canonicalUrl = (r: Route): string => SITE_URL + href(r);

/** the current app location as href() writes it (path + query) */
export const here = (): string => location.pathname + location.search;

const NAV_EVENT = "vr:navigate";
const notify = () => window.dispatchEvent(new Event(NAV_EVENT));

/** Navigate; `replace` swaps the history entry (selection / tab state that should not pile up in Back). */
export function navigate(r: Route, opts: { replace?: boolean } = {}): void {
  go(href(r), opts.replace);
}

/** Swap the URL without telling the router (views that own a selection and must not re-render or scroll). */
export function replaceQuietly(r: Route): void {
  const h = href(r);
  if (here() !== h) history.replaceState(history.state, "", h);
}

function go(to: string, replace?: boolean): void {
  if (here() === to) return;
  if (replace) history.replaceState(null, "", to);
  else history.pushState(null, "", to);
  notify();
}

/** a same-origin app link the router should take over (not a file, function, new tab or in-page anchor) */
function appTarget(e: MouseEvent): URL | null {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return null;
  const a = (e.target as Element | null)?.closest?.("a");
  const raw = a?.getAttribute("href");
  if (!a || raw == null || (a.target && a.target !== "_self") || a.hasAttribute("download")) return null;
  const legacy = legacyHashPath(raw);
  if (raw.startsWith("#") && !legacy) return null; // in-page anchor
  const url = new URL(legacy ?? raw, location.href);
  if (url.origin !== location.origin || SERVER_PATH.test(url.pathname)) return null;
  return url;
}

/** The current route, and whether a move to another page is still being prepared (its chunk loading). */
export function useRouter(): { route: Route; pending: boolean } {
  const [route, setRoute] = useState<Route>(() => parse(location));
  const [pending, startTransition] = useTransition();
  const shown = useRef(location.pathname); // the path of the page on screen
  useEffect(() => {
    let lastPath = location.pathname;
    const sync = () => {
      const next = parse(location);
      if (location.pathname !== lastPath) {
        lastPath = location.pathname;
        startTransition(() => setRoute(next)); // a new page: keep this one until the next is ready
      } else setRoute(next); // query-only changes (?v=, ?hub=, ?tab=, ?sel=) are immediate and keep scroll
    };
    const onHash = () => {
      const p = legacyHashPath(location.hash);
      if (p) history.replaceState(null, "", p); // a pasted #/… link in an open tab
      sync();
    };
    const onClick = (e: MouseEvent) => {
      const url = appTarget(e);
      if (!url) return;
      e.preventDefault();
      go(url.pathname + url.search);
    };
    window.addEventListener("popstate", sync);
    window.addEventListener(NAV_EVENT, sync);
    window.addEventListener("hashchange", onHash);
    document.addEventListener("click", onClick);
    return () => {
      window.removeEventListener("popstate", sync);
      window.removeEventListener(NAV_EVENT, sync);
      window.removeEventListener("hashchange", onHash);
      document.removeEventListener("click", onClick);
    };
  }, []);
  // a new page starts at the top once it is on screen (before any of its own effects scroll to a verse)
  useLayoutEffect(() => {
    if (location.pathname === shown.current) return;
    shown.current = location.pathname;
    window.scrollTo({ top: 0 });
  }, [route]);
  return { route, pending };
}

export const useRoute = (): Route => useRouter().route;
