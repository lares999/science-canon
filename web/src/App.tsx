import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useState } from "react";
import { Emblem } from "./components/Asset";
import { NavProgress, RouteWait } from "./components/Bits";
import { CommandPalette } from "./components/CommandPalette";
import { Drawer } from "./components/Drawer";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { NavSheet } from "./components/NavSheet";
import { SiteAnalytics } from "./lib/analytics";
import { revealApp } from "./lib/boot";
import { loadIndex } from "./lib/data";
import { href, useRouter, type Route } from "./lib/router";
import { HOME_TITLE, setDefaultTitle, titled } from "./lib/title";
import { CREATOR } from "./lib/siteMeta";
import { UIProvider, useUI } from "./lib/store";

const CosmicMap = lazy(() => import("./views/CosmicMap"));
const Explorer = lazy(() => import("./views/Explorer"));
const Observatory = lazy(() => import("./views/Observatory")); // three.js loads only from inside this chunk
const Comparator = lazy(() => import("./views/Comparator"));
const Chains = lazy(() => import("./views/Chains"));
const Renaissance = lazy(() => import("./views/Renaissance"));
const Scholar = lazy(() => import("./views/Scholar"));
const AboutPage = lazy(() => import("./pages/AboutPage"));
const Paths = lazy(() => import("./views/Paths")); // the Sūtra Path finder (/paths)
const Concepts = lazy(() => import("./views/Concepts")); // Concept Evolution tapestry (/concepts/<hub>)
const McpModal = lazy(() => import("./components/McpModal")); // "Connect Viśvarūpa to your AI" (remote MCP server)
const NotFound = lazy(() => import("./pages/NotFound")); // any path the app does not know

/** the tab title of each view (a page that knows a better name – a pack, a chapter, a concept – sets its own) */
const TITLES: Record<Route["view"], string | null> = {
  map: null, observatory: "3D Cosmos", explore: "Sacred Texts", paths: "Find Connections", concepts: "Across the texts",
  compare: "Comparing the two epics", chains: "Karma Chains", renaissance: "Contribute", about: "About", notfound: "Page not found",
};
function defaultTitle(r: Route, packTitle: (slug: string) => string | undefined): string {
  if (r.view === "map") return HOME_TITLE;
  const t = (r.view === "explore" || r.view === "observatory" || r.view === "chains") && r.slug ? packTitle(r.slug) : undefined;
  if (t) return titled(t, r.view === "explore" ? null : TITLES[r.view]);
  return titled(TITLES[r.view]);
}

/** rendered inside the page's Suspense boundary: its first commit means the first page is on screen */
function PageReady() {
  useEffect(() => revealApp(), []);
  return null;
}

// Five pillars and the colophon, named by what a visitor does there (the page itself keeps its own name: Sūtra Path,
// Open Renaissance). The Comparator (/compare) and Karma Chains (/chains/…) stay reachable by link; the chains
// themselves live inside the Mahābhārata / Rāmāyaṇa study workspace (tab "Karma Chains"). `pre` is the part of a label
// a narrow desktop header drops ("3D Cosmos" → "Cosmos"); below 900 px the links move into the ☰ sheet, where `hint`
// says in one line what each page is for (it is also the desktop tooltip).
const NAV: { view: Route["view"]; label: string; pre?: string; route: Route; also?: Route["view"][]; hint: string }[] = [
  { view: "map", label: "Home", route: { view: "map" }, also: ["concepts"], hint: "What Viśvarūpa is, and where to begin" },
  { view: "explore", label: "Texts", pre: "Sacred ", route: { view: "explore" }, also: ["chains", "compare"],
    hint: "Read each scripture chapter by chapter, in Sanskrit with English" },
  { view: "observatory", label: "Cosmos", pre: "3D ", route: { view: "observatory" }, hint: "Fly through every text, figure and idea in 3D" },
  { view: "paths", label: "Connections", pre: "Find ", route: { view: "paths" }, hint: "Pick any two names and see how the verses link them" },
  { view: "renaissance", label: "Contribute", route: { view: "renaissance" }, hint: "Use Viśvarūpa in your AI, suggest a text, or add one" },
  { view: "about", label: "About", route: { view: "about" }, hint: "Who made this, and the sources it rests on" },
];

function Shell() {
  const { route, pending } = useRouter();
  const { setPaletteOpen, scholarOpen, setScholarOpen, mcpOpen, setMcpOpen, theme, toggleTheme } = useUI();
  const fullBleed = route.view === "observatory";
  const [menuOpen, setMenuOpen] = useState(false);
  const closeMenu = useCallback(() => setMenuOpen(false), []);
  useEffect(() => setMenuOpen(false), [route]);
  const isOn = (n: (typeof NAV)[number]) => route.view === n.view || !!n.also?.includes(route.view);
  // the path of the page on screen (not location: during a transition the URL is already the next page's)
  const pathKey = href(route).split("?")[0];
  const [packTitles, setPackTitles] = useState<ReadonlyMap<string, string>>(() => new Map());
  useEffect(() => {
    loadIndex().then((i) => setPackTitles(new Map(i.packs.map((p) => [p.slug, p.title.en ?? p.slug])))).catch(() => {});
  }, []);
  useLayoutEffect(() => setDefaultTitle(defaultTitle(route, (s) => packTitles.get(s))), [pathKey, packTitles]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      <nav className="topnav">
        <NavProgress pending={pending} />
        <a className="wordmark" href="/"><Emblem size={28} /><b>Viśvarūpa</b><span>The cosmic form of Indian knowledge</span></a>
        <div className="navlinks">
          {NAV.map((n) => (
            <a key={n.view} href={href(n.route)} className={isOn(n) ? "on" : ""} aria-current={isOn(n) ? "page" : undefined} title={n.hint}>
              {n.pre ? <span className="nav-long">{n.pre}</span> : null}{n.label}
            </a>
          ))}
        </div>
        <div className="navactions">
          <button className="btn nav-search" onClick={() => setPaletteOpen(true)} title="Search (Ctrl/⌘ K)" aria-label="Search">
            <svg className="nav-search-ico" viewBox="0 0 16 16" width="14" height="14" aria-hidden>
              <circle cx="6.8" cy="6.8" r="4.6" fill="none" stroke="currentColor" strokeWidth="1.5" />
              <path d="M10.3 10.3 14 14" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
            <span className="nav-search-t">Search</span> <span className="kbd">⌘K</span>
          </button>
          <button className={`btn nav-wide ${scholarOpen ? "solid" : "gilt"}`} onClick={() => setScholarOpen(!scholarOpen)}
            title="Scholar: ask in plain English, get a short answer with the verses it rests on"><span>Ask<span className="nav-long"> a question</span></span></button>
          <button className={`btn nav-wide nav-xwide ${mcpOpen ? "solid" : ""}`} onClick={() => setMcpOpen(true)}
            title="Use Viśvarūpa inside Claude, Cursor, Codex and other AI apps (remote MCP server)" aria-haspopup="dialog">Add to your AI</button>
          <button className="btn icon nav-theme" onClick={toggleTheme} title="Toggle ink / parchment"
            aria-label={theme === "dark" ? "Switch to parchment (light) theme" : "Switch to ink (dark) theme"}>{theme === "dark" ? "☾" : "☼"}</button>
          <button className={`btn icon nav-menu${menuOpen ? " on" : ""}`} onClick={() => setMenuOpen(true)}
            aria-label="Open menu" aria-haspopup="dialog" aria-expanded={menuOpen} aria-controls="site-menu">
            <svg viewBox="0 0 18 18" width="18" height="18" aria-hidden>
              <path d="M2.5 5h13M2.5 9h13M2.5 13h13" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
          </button>
        </div>
      </nav>
      {menuOpen ? (
        <NavSheet onClose={closeMenu} scholarOpen={scholarOpen} onScholar={() => setScholarOpen(!scholarOpen)} onMcp={() => setMcpOpen(true)}
          items={NAV.map((n) => ({ label: (n.pre ?? "") + n.label, hint: n.hint, href: href(n.route), on: isOn(n) }))} />
      ) : null}
      <ErrorBoundary resetKey={pathKey}>
        {/* page and footer wait together: a page still loading never shows the footer jumped up under a placeholder */}
        <Suspense fallback={<RouteWait view={route.view} />}>
          <main>
            {route.view === "map" && <CosmicMap route={route} />}
            {route.view === "explore" && <Explorer route={route} />}
            {route.view === "observatory" && <Observatory route={route} />}
            {route.view === "compare" && <Comparator />}
            {route.view === "chains" && <Chains route={route} />}
            {route.view === "renaissance" && <Renaissance />}
            {route.view === "about" && <AboutPage />}
            {route.view === "paths" && <Paths route={route} />}
            {route.view === "concepts" && <Concepts route={route} />}
            {route.view === "notfound" && <NotFound path={route.path} />}
          </main>
          {fullBleed ? null : (
            <footer className="footer">
              <Emblem size={18} />
              <span>Every link names the verse it comes from. Sources: BORI Critical Edition (Mahābhārata) · RSVP / IIT Kanpur (Rāmāyaṇa) · Sanskrit Wikisource · public-domain English by K.M. Ganguli, M.N. Dutt & Swami Vivekananda.</span>
              <span className="spacer" />
              <span className="footer-links">
                <a href={href({ view: "about" })}>About</a>
                <a href={CREATOR.website} target="_blank" rel="noopener noreferrer">{CREATOR.websiteLabel} ↗</a>
                <span>Code MIT · Graph data CC BY 4.0</span>
              </span>
            </footer>
          )}
          <PageReady />
        </Suspense>
      </ErrorBoundary>
      {scholarOpen ? <Suspense fallback={null}><Scholar /></Suspense> : null}
      <Drawer />
      <CommandPalette />
      {mcpOpen ? <Suspense fallback={null}><McpModal /></Suspense> : null}
      <SiteAnalytics route={route} />
    </>
  );
}

export default function App() {
  return (
    <UIProvider>
      <Shell />
    </UIProvider>
  );
}
