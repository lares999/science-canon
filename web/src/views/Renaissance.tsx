// Open Renaissance – the three layers (two complete, the deep causal layer covering every book and open to deepen),
// then the contributor studio: "Add a new scripture" (clone → pick a text + coding agent → one tailored prompt that
// drives `visvarupa new-text`) and "Deepen an epic chapter" (the parvan/kāṇḍa ledger with a copyable claim-and-extract
// prompt per book, beside the batch-claim card). Below: the Sacred Text packs. Every number is read from
// coverage.json / index.json / bridges/hubs.json.
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { Icon } from "../components/Asset";
import { Loading, Pill, SectionHead } from "../components/Bits";
import { MCP_URL } from "../lib/mcp";
import { loadCoverage, loadHubs, loadIndex } from "../lib/data";
import { fmt, layerVar, PACK_ORDER, packColor, plainLayer } from "../lib/format";
import { Reveal } from "../lib/motion";
import { href } from "../lib/router";
import { useUI } from "../lib/store";
import type { EpicCoverage, EpicCoverageBook, GlobalCoverage, Hub, SiteIndex } from "../lib/types";
import { EditorialBanner } from "./compare/Banner";
import "./renaissance.css";

const EPICS = [
  { slug: "mahabharata", label: "Mahābhārata", short: "Mahābhārata", unit: "Parvan", sa: "महाभारतम्" },
  { slug: "ramayana", label: "Vālmīki Rāmāyaṇa", short: "Rāmāyaṇa", unit: "Kāṇḍa", sa: "रामायणम्" },
] as const;
type EpicSlug = (typeof EPICS)[number]["slug"];
const MECH = ["curse", "boon", "vow", "conflict", "prophecy"] as const;
const LAYER_ORDER = ["structural", "causal", "semantic", "co-cited", "bridge"];
const layerRank = (k: string) => { const i = LAYER_ORDER.indexOf(k); return i < 0 ? 99 : i; };
const pctOf = (a: number, b: number) => (b > 0 ? (100 * a) / b : 0);
const pctLabel = (a: number, b: number) => {
  const p = pctOf(a, b);
  return `${p === 0 ? "0" : p < 10 ? p.toFixed(1) : fmt(p)}%`;
};
const pad2 = (n: number) => String(n).padStart(2, "0");
const WORDS = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve"];
const countWord = (n: number) => WORDS[n] ?? fmt(n);
function fmtDate(d: string | null | undefined): string {
  if (!d) return "–";
  const t = new Date(`${d}T00:00:00`);
  return Number.isNaN(t.getTime()) ? d : t.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
}

/** in-page jump without touching location.hash (the router owns it) */
function scrollToId(id: string): void {
  const el = document.getElementById(id);
  if (!el) return;
  el.scrollIntoView({ block: "start", behavior: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  el.querySelector<HTMLElement>("[role='tab'][aria-selected='true'], button, a, [tabindex]")?.focus({ preventScroll: true });
}

export default function Renaissance() {
  const [cov, setCov] = useState<GlobalCoverage | null>(null);
  const [idx, setIdx] = useState<SiteIndex | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [epic, setEpic] = useState<EpicSlug>("mahabharata");
  const [tab, setTab] = useState<StudioTab>("add");
  useEffect(() => {
    let live = true;
    loadCoverage().then((c) => live && setCov(c)).catch((e: unknown) => live && setErr(String(e)));
    loadIndex().then((i) => live && setIdx(i)).catch(() => {});
    return () => { live = false; };
  }, []);

  const openStudio = (t: StudioTab, e?: EpicSlug) => {
    setTab(t);
    if (e) setEpic(e);
    requestAnimationFrame(() => scrollToId("rn-studio"));
  };

  return (
    <div className="page rn">
      <EditorialBanner
        art="banner-renaissance" className="rn-banner"
        alt="Copperplate engraving: bound palm-leaf manuscripts and a stylus, their lines unwinding into a luminous constellation graph."
        eyebrow="Contribute · open source"
        title={<>Open <i>Renaissance</i></>}
      >
        <p className="rn-banner-sub">Viśvarūpa is built in the open, and anyone can help it grow. Pick the way that suits you below:
          the first two need no coding at all.</p>
      </EditorialBanner>

      <WaysToHelp idx={idx} onAdd={() => openStudio("add")} onDeepen={() => openStudio("deepen")} />

      <ThreeLayers idx={idx} cov={cov} onAdd={() => openStudio("add")} onDeepen={() => openStudio("deepen")} />

      <McpCard idx={idx} />

      {err ? <div className="empty">Could not load coverage.json ({err}).</div> : null}

      <section className="rn-section rn-studio" id="rn-studio" aria-labelledby="rn-studio-h">
        <header className="rn-studio-hd">
          <div className="stack" style={{ gap: 8 }}>
            <span className="eyebrow">For contributors with a coding assistant · open source</span>
            <h2 className="display-2" id="rn-studio-h">Add to the canon</h2>
            <p className="rn-studio-lede">Three steps: copy the project once, choose a scripture, then paste one prompt into Claude Code,
              Cursor, Codex or OpenCode. The assistant does the work and checks it; you review it and open a pull request.</p>
          </div>
          <StudioTabs tab={tab} setTab={setTab} />
        </header>
        <div role="tabpanel" id={`rn-studio-${tab}`} aria-labelledby={`rn-stab-${tab}`}>
          {tab === "add" ? <AddScripture idx={idx} /> : (
            <div className="rn-track">
              <div className="rn-epics">
                {cov ? EPICS.map((e) => {
                  const ec = cov.epics[e.slug];
                  return ec ? <EpicPlate key={e.slug} epic={e} ec={ec} on={epic === e.slug} onClaim={() => { setEpic(e.slug); scrollToId("rn-claim"); }} /> : null;
                }) : !err ? <><Loading h={620} /><Loading h={320} /></> : null}
              </div>
              <div className="rn-claim-col" id="rn-claim">
                <ClaimCard epic={epic} setEpic={setEpic} cov={cov} />
              </div>
            </div>
          )}
        </div>
      </section>

      <Reveal as="section" className="rn-section">
        <SectionHead eyebrow="Every text, in numbers" title={cov ? `${countWord(cov.packs.length)} Sacred Texts, one graph` : "Sacred Texts, one graph"}>
          {idx ? (
            <span className="small muted">
              Shared across texts · {fmt(idx.bridges.hubs)} ideas &amp; figures · {fmt(idx.bridges.hub_links)} threads to them · {fmt(idx.bridges.textual_links)} verses shared between texts
            </span>
          ) : null}
        </SectionHead>
        {cov ? <PacksTable cov={cov} idx={idx} /> : !err ? <Loading h={280} /> : null}
      </Reveal>
    </div>
  );
}

// ── three ways to help, for three kinds of visitor (two need no code) ───────────────────────────────────────────
function WaysToHelp({ idx, onAdd, onDeepen }: { idx: SiteIndex | null; onAdd: () => void; onDeepen: () => void }) {
  const { setMcpOpen } = useUI();
  const repo = (idx?.repo ?? "").replace(/\/$/, "");
  return (
    <section className="rn-ways" aria-labelledby="rn-ways-h">
      <h2 className="eyebrow" id="rn-ways-h">Three ways to help</h2>
      <ol className="rn-ways-grid">
        <li className="rn-way">
          <span className="rn-way-tag">No coding · a few minutes</span>
          <h3 className="rn-way-t">Use it inside your AI assistant</h3>
          <p>Connect Viśvarūpa to Claude, Cursor, Codex or another AI app, so its answers about these texts quote the real verses
            instead of guessing. It is free and needs no key.</p>
          <div className="rn-way-cta"><button type="button" className="btn gilt" onClick={() => setMcpOpen(true)}>Add to your AI</button></div>
        </li>
        <li className="rn-way">
          <span className="rn-way-tag">No coding · needs a GitHub account</span>
          <h3 className="rn-way-t">Suggest a text, or report a mistake</h3>
          <p>Tell us which scripture you would like added next, or point out a link or verse that looks wrong. Every report is read,
            and fixes are made in the open.</p>
          <div className="rn-way-cta">
            {repo ? <a className="btn gilt" href={`${repo}/issues/new`} target="_blank" rel="noopener noreferrer">Write a suggestion ↗</a>
              : <span className="small muted">Suggestions open once the repository link is published.</span>}
          </div>
        </li>
        <li className="rn-way">
          <span className="rn-way-tag">Needs a coding assistant</span>
          <h3 className="rn-way-t">Add a scripture, or read a chapter in depth</h3>
          <p>With Claude Code, Cursor, Codex or OpenCode you can add a whole new text, or trace the causes and consequences in an
            epic chapter. We hand you the exact prompt to paste, and the project checks every result.</p>
          <div className="rn-way-cta">
            <button type="button" className="btn gilt" onClick={onAdd}>Add a scripture</button>
            <button type="button" className="btn" onClick={onDeepen}>Deepen a chapter</button>
          </div>
        </li>
      </ol>
    </section>
  );
}

// ── the remote MCP server: Viśvarūpa as a citation backend for any AI (opens the "Connect" modal) ─────────────────
const MCP_TOOLS: [string, string][] = [
  ["search_canon", "Search every text"], ["get_verse", "Read a verse"], ["get_entity_network", "See who and what a figure is linked to"],
  ["compare_concept", "Compare an idea across texts"], ["trace_karma_chain", "Follow cause and effect"], ["find_sutra_path", "Connect any two names"],
];
function McpCard({ idx }: { idx: SiteIndex | null }) {
  const { setMcpOpen } = useUI();
  const [copied, setCopied] = useState(false);
  const cmd = `claude mcp add --transport http visvarupa ${MCP_URL}`;
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1600);
    return () => clearTimeout(t);
  }, [copied]);
  const texts = idx ? countWord(idx.packs.length).toLowerCase() : "all the";
  return (
    <section className="rn-mcp obsidian" aria-labelledby="rn-mcp-h">
      <div className="rn-mcp-copy">
        <span className="eyebrow">For AI assistants · free · no key needed</span>
        <h2 className="display-2" id="rn-mcp-h">Let your AI quote the real verses</h2>
        <p>
          Connect Viśvarūpa to Claude Desktop, Claude Code, Cursor, Codex, OpenCode or Windsurf through MCP, the standard way to give an
          AI assistant new tools. It can then search {texts} Sacred Texts, read verses, compare ideas, follow cause and effect and connect
          any two figures, and every answer links to the exact verse it comes from.
        </p>
        <div className="rn-mcp-cmd">
          <code className="mono">{cmd}</code>
          <button type="button" className={`btn${copied ? " gilt" : ""}`} onClick={async () => setCopied(await copyText(cmd))}>{copied ? "Copied ✓" : "Copy"}</button>
        </div>
        <div className="row rn-mcp-cta">
          <button type="button" className="btn solid" onClick={() => setMcpOpen(true)}>Step-by-step setup · test it live</button>
          <a className="btn" href="/llms.txt" target="_blank" rel="noopener">llms.txt ↗</a>
        </div>
      </div>
      <ol className="rn-mcp-tools" aria-label={`What your AI can do: ${MCP_TOOLS.length} tools`}>
        {MCP_TOOLS.map(([t, what], i) => (
          <li key={t}><span className="rn-mcp-n">{String(i + 1).padStart(2, "0")}</span>
            <span className="rn-mcp-what">{what}<span className="mono">{t}</span></span></li>
        ))}
      </ol>
    </section>
  );
}

// ── the three layers: what is complete, and where the open frontier is ─────────────────────────────────────────
/** depth of deep reading in one book, relative to the best-read book of that epic (sqrt keeps thin books visible) */
const depthOf = (b: EpicCoverageBook, best: number) => (b.done ? 0.38 + 0.62 * Math.sqrt(b.done / b.batches / best) : 0);

function ThreeLayers({ idx, cov, onAdd, onDeepen }: { idx: SiteIndex | null; cov: GlobalCoverage | null; onAdd: () => void; onDeepen: () => void }) {
  if (!idx) return <section className="rn-layers" aria-busy="true"><Loading h={260} /></section>;
  const sum = (k: "spine_verses" | "entities" | "edges" | "karma_chains") => idx.packs.reduce((s, p) => s + (p.counts[k] ?? 0), 0);
  const texts = idx.packs.length;
  const arcs = EPICS.map((e) => {
    const books = cov?.epics[e.slug]?.books ?? [];
    const best = Math.max(1e-9, ...books.map((b) => b.done / Math.max(1, b.batches)));
    return { e, books, best, lit: books.filter((b) => b.done > 0).length };
  });
  const allLit = arcs.length > 0 && arcs.every((a) => a.books.length > 0 && a.lit === a.books.length);
  const done = cov ? Object.values(cov.epics).reduce((s, x) => s + x.totals.done, 0) : 0;
  const batches = cov ? Object.values(cov.epics).reduce((s, x) => s + x.totals.batches, 0) : 0;
  const coverage = arcs.map(({ e, books, lit }) => (allLit ? `${books.length} ${e.unit.toLowerCase()}s` : `${lit} of ${books.length} ${e.unit.toLowerCase()}s`));
  return (
    <section className="rn-layers" aria-labelledby="rn-layers-h">
      <div className="eyebrow" id="rn-layers-h">How far the project has come</div>
      <div className="rn-layer-grid">
        <article className="rn-layer done">
          <header><span className="rn-layer-n">1</span><span className="rn-layer-t">Every verse has an address</span></header>
          <div className="rn-layer-state"><span className="rn-ok" aria-hidden>✓</span> Complete</div>
          <p className="rn-layer-big"><span className="num">{fmt(sum("spine_verses"))}</span> verses indexed</p>
          <p className="rn-layer-sub">Every verse of {countWord(texts).toLowerCase()} Sacred Texts, from the Ṛgveda to the Uttarakāṇḍa, has a
            reference you can cite, like a page number. Every link on this site points to one of them.</p>
        </article>
        <article className="rn-layer done">
          <header><span className="rn-layer-n">2</span><span className="rn-layer-t">People, places &amp; ideas, linked across texts</span></header>
          <div className="rn-layer-state"><span className="rn-ok" aria-hidden>✓</span> Complete</div>
          <p className="rn-layer-big"><span className="num">{fmt(sum("entities"))}</span> people, places &amp; ideas · <span className="num">{fmt(sum("edges"))}</span> verse-cited links</p>
          <p className="rn-layer-sub">
            {fmt(idx.bridges.hubs_multi_pack)} ideas and figures shared between texts, and {fmt(idx.bridges.textual_links)} verses that echo
            one another, found by code straight from the Sanskrit, with no AI guesswork.
          </p>
        </article>
        <article className="rn-layer frontier">
          <header><span className="rn-layer-n">3</span><span className="rn-layer-t">Cause &amp; effect, read in depth</span></header>
          <div className="rn-layer-state frontier">{allLit ? <><span className="rn-ok" aria-hidden>✓</span> Every book covered · open to deepen</> : "Open community frontier"}</div>
          <p className="rn-layer-big">
            <span className="num">{fmt(sum("karma_chains"))}</span> karma chains · {allLit ? "all " : ""}{coverage.join(" & ")} covered
          </p>
          <p className="rn-layer-sub">
            Curses, boons and vows traced from cause to consequence, verse by verse{allLit ? ", in every book" : ""} · {fmt(done)} of {fmt(batches)} chapters
            read in depth so far. Anyone with a coding assistant can take on another.
          </p>
          <div className="rn-arcs">
            {arcs.map(({ e, books, best, lit }) => (
              <div key={e.slug} className="rn-arc">
                <span className="rn-arc-hd">{e.short} <span className="muted">· {lit} of {books.length} {e.unit.toLowerCase()}s</span></span>
                <span className="rn-arc-row" role="img" aria-label={`${e.short}: causal arcs in ${lit} of ${books.length} ${e.unit.toLowerCase()}s; shade shows how much of each is read`}>
                  {books.map((b) => (
                    <span key={b.n} className={`rn-arc-dot${b.done ? " on" : ""}`} style={b.done ? { opacity: depthOf(b, best) } : undefined}
                      title={`${b.name}: ${b.done} of ${b.batches} chapters deep-read (${pctLabel(b.done, b.batches)})`} />
                  ))}
                </span>
              </div>
            ))}
          </div>
          <div className="row rn-layer-cta">
            <button className="btn gilt" onClick={onAdd}>Add a new scripture</button>
            <button className="btn" onClick={onDeepen}>Deepen a chapter</button>
          </div>
        </article>
      </div>
    </section>
  );
}

// ── contributor studio ──────────────────────────────────────────────────────────────────────────────────────────
type StudioTab = "add" | "deepen";
const STUDIO_TABS: { key: StudioTab; label: string }[] = [
  { key: "add", label: "Add a new scripture" },
  { key: "deepen", label: "Deepen an epic chapter" },
];

function StudioTabs({ tab, setTab }: { tab: StudioTab; setTab: (t: StudioTab) => void }) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const i = STUDIO_TABS.findIndex((x) => x.key === tab);
    const j = e.key === "ArrowRight" ? (i + 1) % STUDIO_TABS.length : e.key === "ArrowLeft" ? (i + STUDIO_TABS.length - 1) % STUDIO_TABS.length : -1;
    if (j < 0) return;
    e.preventDefault();
    setTab(STUDIO_TABS[j].key);
    refs.current[j]?.focus();
  };
  return (
    <div className="rn-stabs" role="tablist" aria-label="Contribute" onKeyDown={onKey}>
      {STUDIO_TABS.map((t, i) => (
        <button key={t.key} ref={(el) => { refs.current[i] = el; }} role="tab" id={`rn-stab-${t.key}`} aria-controls={`rn-studio-${t.key}`}
          aria-selected={tab === t.key} tabIndex={tab === t.key ? 0 : -1} className={`rn-stab${tab === t.key ? " on" : ""}`}
          onClick={() => setTab(t.key)}>
          {t.label}
        </button>
      ))}
    </div>
  );
}

interface Scripture {
  name: string; slug: string; id: string; tradition: string; hubs: string[]; why: string;
  /** corpus id other packs already cite (index.json bridges.awaiting): the cross-references this text would close */
  awaits?: string; closesWhat?: string;
}
/** Suggested texts and the shared hubs each would join (only hubs that exist are shown, with their live text count).
 *  A text that is already a pack drops out of the list by itself (matched on slug or id against index.json). */
const SCRIPTURES: Scripture[] = [
  { name: "Brahma Sūtras", slug: "brahma-sutras", id: "brahmas", tradition: "vedanta", why: "Bādarāyaṇa's sūtras on the Upaniṣads",
    awaits: "bs", closesWhat: "Upaniṣad cross-references",
    hubs: ["canon:concept/brahman", "canon:concept/atman", "canon:concept/moksha", "canon:person/vyasa", "canon:concept/karman"] },
  { name: "Bhāgavata Purāṇa", slug: "bhagavata", id: "bhag", tradition: "purana", why: "Kṛṣṇa and bhakti beyond the epic",
    hubs: ["canon:person/krishna", "canon:concept/bhakti", "canon:person/vishnu", "canon:person/narada", "canon:person/vyasa"] },
  { name: "Śiva Purāṇa", slug: "shiva-purana", id: "shivap", tradition: "purana", why: "Śiva across every text that names him",
    hubs: ["canon:person/shiva", "canon:place/kailasa", "canon:place/ganga", "canon:concept/shakti", "canon:concept/tapas"] },
  { name: "Kauṭilya's Arthaśāstra", slug: "arthashastra", id: "artha", tradition: "shastra", why: "polity beside the Śāntiparvan",
    hubs: ["canon:concept/rajadharma", "canon:concept/artha", "canon:concept/dharma", "canon:concept/daiva"] },
  { name: "Tirukkuṟaḷ", slug: "tirukkural", id: "kural", tradition: "tamil", why: "aṟam beside dharma, from the Tamil canon",
    hubs: ["canon:concept/dharma", "canon:concept/artha", "canon:concept/kama", "canon:concept/satya", "canon:concept/ahimsa"] },
  { name: "Sāraḷā Dāsa's Odia Mahābhārata", slug: "sarala-mahabharata", id: "sarala", tradition: "itihasa", why: "a regional retelling of the epic",
    hubs: ["canon:person/krishna", "canon:person/vyasa", "canon:concept/dharma", "canon:person/shiva"] },
  { name: "Caraka Saṃhitā", slug: "charaka", id: "caraka", tradition: "ayurveda", why: "prāṇa and the guṇas in medicine",
    hubs: ["canon:concept/prana", "canon:concept/sattva", "canon:concept/rajas", "canon:concept/tamas", "canon:concept/manas"] },
  { name: "Nāṭyaśāstra", slug: "natyashastra", id: "natya", tradition: "shastra", why: "rasa theory, which Abhinavagupta read",
    hubs: ["canon:person/shiva", "canon:person/indra", "canon:concept/manas", "canon:concept/buddhi"] },
  { name: "Harivaṃśa", slug: "harivamsha", id: "hari", tradition: "itihasa", why: "the Mahābhārata's appendix (khila)",
    hubs: ["canon:person/krishna", "canon:person/vishnu", "canon:person/vyasa", "canon:place/ganga"] },
  { name: "Nārada Bhakti Sūtras", slug: "narada-bhakti-sutras", id: "naradab", tradition: "bhakti", why: "bhakti defined, beside the Gītā's",
    hubs: ["canon:concept/bhakti", "canon:person/narada", "canon:concept/moksha", "canon:person/krishna"] },
];
type ToolKey = "claude" | "cursor" | "codex" | "opencode";
const TOOLS: { key: ToolKey; label: string; launch: string; read: string }[] = [
  { key: "claude", label: "Claude Code", launch: "claude", read: "Read CLAUDE.md and skills/add-sacred-text/SKILL.md." },
  { key: "cursor", label: "Cursor", launch: "cursor .", read: "@CLAUDE.md @skills/add-sacred-text/SKILL.md Read both files (Agent mode)." },
  { key: "codex", label: "Codex", launch: "codex", read: "Read AGENTS.md (it points to CLAUDE.md) and skills/add-sacred-text/SKILL.md." },
  { key: "opencode", label: "OpenCode", launch: "opencode", read: "Read AGENTS.md, CLAUDE.md and skills/add-sacred-text/SKILL.md." },
];
const asSlug = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/['’]s\b/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "new-text";
const asId = (slug: string) => (slug.replace(/[^a-z0-9]/g, "").replace(/^[^a-z]+/, "") || "text").slice(0, 10);

function scripturePrompt(tool: (typeof TOOLS)[number], name: string, slug: string, id: string, hubs: number): string {
  const roundHubs = hubs >= 10 ? `${Math.floor(hubs / 10) * 10}+` : String(hubs);
  return [
    tool.read,
    `Scaffold a new Sacred Text pack for ${name} using \`uv run visvarupa new-text ${slug} --id ${id} --title "${name}" --from-text <source>\`,`,
    "fetch authentic Sanskrit (or original-language) and Indian public-domain sources, recording each source's licence and never using Western translations,",
    "build the verse spine and verified entities with strict verse provenance (quotes verbatim, never retyped),",
    `run \`uv run visvarupa build-bridges\` to connect it into Viśvarūpa's ${roundHubs} shared cross-text hubs,`,
    "pass `uv run visvarupa validate packs` and `uv run visvarupa validate bridges` with 0 errors,",
    `compile the site (\`uv run visvarupa compile\`, then \`cd web && pnpm build && pnpm preview\`) so I can preview ${name} live in the 3D Cosmos and the 2D Explorer,`,
    "and summarize the changes for a GitHub PR.",
  ].join(" ");
}

function AddScripture({ idx }: { idx: SiteIndex | null }) {
  const [pick, setPick] = useState<number>(0);
  const [custom, setCustom] = useState("");
  const [tool, setTool] = useState<ToolKey>("claude");
  const [hubs, setHubs] = useState<Hub[] | null>(null);
  const promptRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => { loadHubs().then(setHubs).catch(() => setHubs([])); }, []);
  const hubPacks = useMemo(() => new Map((hubs ?? []).map((h) => [h.id, { label: h.label, n: new Set(h.members.map((m) => m.pack)).size }])), [hubs]);
  const repo = (idx?.repo ?? "").replace(/\/$/, "");
  const clone = repo ? `git clone ${repo}.git && cd visvarupa && uv sync` : "git clone <this repository> && cd visvarupa && uv sync";
  const open = useMemo(() => SCRIPTURES.filter((s) => !idx?.packs.some((p) => p.slug === s.slug || p.id === s.id)), [idx]);
  const chosen = custom.trim() ? null : open[Math.min(pick, open.length - 1)] ?? null;
  const name = custom.trim() || chosen?.name || "a new Sacred Text";
  const slug = chosen?.slug ?? asSlug(name);
  const id = chosen?.id ?? asId(slug);
  const t = TOOLS.find((x) => x.key === tool)!;
  const prompt = scripturePrompt(t, name, slug, id, idx?.bridges.hubs_multi_pack ?? 0);
  return (
    <div className="rn-add">
      <ol className="rn-steps">
        <li className="rn-step">
          <div className="rn-step-hd"><span className="rn-step-n">1</span><span className="rn-step-t">Copy the project to your computer (once)</span>
            <span className="rn-assure">No API keys or payments: the work runs inside your own Claude Code, Cursor, Codex or OpenCode session.</span></div>
          <CodeLine cmd={clone} />
        </li>
        <li className="rn-step">
          <div className="rn-step-hd"><span className="rn-step-n">2</span><span className="rn-step-t">Choose a scripture and your coding assistant</span></div>
          <div className="rn-scrips" role="radiogroup" aria-label="Scripture">
            {open.map((s, i) => {
              const on = !custom.trim() && pick === i;
              const joins = s.hubs.map((h) => [h, hubPacks.get(h)] as const).filter(([, v]) => v);
              const closes = s.awaits ? idx?.bridges.awaiting?.[s.awaits] : undefined;
              return (
                <button key={s.slug} role="radio" aria-checked={on} className={`rn-scrip${on ? " on" : ""}${closes ? " spot" : ""}`}
                  onClick={() => { setPick(i); setCustom(""); }}>
                  <span className="rn-scrip-name serif">{s.name}</span>
                  <span className="rn-scrip-why">{s.why}</span>
                  {closes ? <span className="rn-scrip-closes">closes {fmt(closes)} existing {s.closesWhat ?? "cross-references"}</span> : null}
                  <span className="rn-scrip-hubs">
                    {joins.slice(0, 4).map(([h, v]) => (
                      <span key={h} className="rn-hubchip" title={`${v!.label}: shared by ${v!.n} Sacred ${v!.n === 1 ? "Text" : "Texts"} today`}>
                        {v!.label}<b>{v!.n}</b>
                      </span>
                    ))}
                  </span>
                </button>
              );
            })}
          </div>
          <label className="rn-custom">
            <span className="small muted">Or type any Hindu scripture you love</span>
            <input type="text" value={custom} onChange={(e) => setCustom(e.target.value)} maxLength={80}
              placeholder="Rāmacaritamānasa, Lalitā Sahasranāma, Gītagovinda, Tukārām's Abhaṅgas…" />
          </label>
          <div className="seg rn-tools" role="radiogroup" aria-label="Coding assistant">
            {TOOLS.map((x) => (
              <button key={x.key} role="radio" aria-checked={tool === x.key} className={tool === x.key ? "on" : ""} onClick={() => setTool(x.key)}>{x.label}</button>
            ))}
          </div>
        </li>
        <li className="rn-step">
          <div className="rn-step-hd"><span className="rn-step-n">3</span><span className="rn-step-t">Paste one prompt, then watch it build the text and link it in</span>
            <span className="small muted">Start it with <span className="mono">{t.launch}</span> inside the project folder</span></div>
          <div className="rn-prompt-box">
            <p className="rn-prompt-txt mono" ref={promptRef} aria-live="polite">{prompt}</p>
            <div className="row rn-prompt-act">
              <CopyButton text={prompt} label="Copy prompt" done="Copied" fallbackRef={promptRef} gilt />
              <span className="small muted">pack <span className="mono">packs/{slug}/</span> · id <span className="mono">{id}</span></span>
            </div>
          </div>
        </li>
      </ol>
      <ul className="rn-auto" aria-label="What Viśvarūpa automates for you">
        <li><b>Every verse numbered</b><span>from the source’s own numbering; every link must name a verse and quote it word for word</span></li>
        <li><b>Linked in automatically</b><span>{idx ? fmt(idx.bridges.hubs_multi_pack) : "…"} ideas and figures the texts already share (Dharma, Ātman, Śiva, Śakti, Prāṇa…) tie the new text to the others</span></li>
        <li><b>Ready to explore</b><span>its own cluster in the 3D Cosmos, plus chapters to read and a map of its people and ideas</span></li>
        <li><b>Checked in one command</b><span><span className="mono">visvarupa validate</span> checks every citation, every licence and the size limits before you open a pull request</span></li>
      </ul>
    </div>
  );
}

// ── epics ───────────────────────────────────────────────────────────────────────────────────────────────────
function EpicPlate({ epic, ec, on, onClaim }: { epic: (typeof EPICS)[number]; ec: EpicCoverage; on: boolean; onClaim: () => void }) {
  const t = ec.totals;
  const max = Math.max(1, ...ec.books.map((b) => b.batches));
  const causalB = ec.books.reduce((s, b) => s + b.causal_batches, 0);
  const causalD = ec.books.reduce((s, b) => s + b.causal_done, 0);
  return (
    <article className={`rn-epic plate${on ? " on" : ""}`}>
      <header className="rn-epic-hd">
        <div className="stack" style={{ gap: 6 }}>
          <span className="eyebrow">{epic.unit === "Parvan" ? "Books (parvans)" : "Books (kāṇḍas)"} · updated {fmtDate(ec.updated)}</span>
          <h3 className="display-3 row" style={{ gap: 10 }}>
            <span className="dot" style={{ background: packColor(epic.slug) }} />{epic.label}
            <span className="deva rn-sa" lang="sa">{epic.sa}</span>
          </h3>
        </div>
        <div className="row" style={{ gap: 8 }}>
          <a className="btn" href={href({ view: "explore", slug: epic.slug, tab: "chains" })}>Karma chains →</a>
          <button className={`btn gilt${on ? " on" : ""}`} onClick={onClaim} aria-controls="rn-claim">Claim {epic.unit.toLowerCase()} batches</button>
        </div>
      </header>
      <div className="rn-totals">
        <div>
          <span className="eyebrow">chapters read in depth</span>
          <span><span className="num rn-big">{fmt(t.done)}</span><span className="muted"> / {fmt(t.batches)}</span></span>
          <span className="small muted">{pctLabel(t.done, t.batches)} read</span>
        </div>
        <div>
          <span className="eyebrow">cause &amp; effect links</span>
          <span className="num rn-big" style={{ color: "var(--causal)" }}>{fmt(t.causal_edges)}</span>
          <span className="small muted">causal-priority {fmt(causalD)} / {fmt(causalB)}</span>
        </div>
        <div>
          <span className="eyebrow">under review</span>
          <span className="num rn-big" style={{ color: "var(--review)" }}>{fmt(t.review_edges)}</span>
          <span className="small muted">dashed in the graph</span>
        </div>
        <div className="rn-mechs">
          <span className="eyebrow">curses, boons &amp; vows</span>
          <span className="rn-mech-row">
            {MECH.map((m) => (
              <span key={m} className={`rn-mech${(t.mechanics[m] ?? 0) === 0 ? " zero" : ""}`} title={m}>
                <Icon name={m} size={18} /> {m} <b className="mono">{t.mechanics[m] ?? 0}</b>
              </span>
            ))}
          </span>
        </div>
      </div>
      <div className="rn-overall" aria-hidden>
        <span style={{ transform: `scaleX(${pctOf(t.done, t.batches) / 100})` }} />
      </div>
      <div className="rn-table-wrap">
        <table className="rn-table">
          <thead>
            <tr>
              <th scope="col" className="rn-n">#</th>
              <th scope="col">{epic.unit}</th>
              <th scope="col" className="rn-barcol">Progress</th>
              <th scope="col" className="rn-r rn-hide-xs">Cause &amp; effect links</th>
              <th scope="col" className="rn-r rn-hide-sm">Under review</th>
              <th scope="col" className="rn-r"><span className="sr-only">Prompt</span></th>
            </tr>
          </thead>
          <tbody>
            {ec.books.map((b) => <BookRow key={b.n} b={b} max={max} epic={epic} />)}
          </tbody>
        </table>
      </div>
    </article>
  );
}

/** One copyable brief per book: claim that book's next causal-priority chapters and extract them under the spec. */
function deepenPrompt(epic: (typeof EPICS)[number], b: EpicCoverageBook): string {
  return [
    `Read CLAUDE.md and workqueue/EXTRACTION_SPEC.md.`,
    `Claim 2 open ${epic.label} batches from ${b.name} (${epic.unit.toLowerCase()} ${b.n}):`,
    `uv run visvarupa queue claim ${epic.slug} --n 2 --book ${b.n} --priority causal --agent <your-name>.`,
    `For each batch, read only its file, write workqueue/${epic.slug}/out/<id>.json under the spec (verbatim quotes, verse loci),`,
    `and gate it with uv run visvarupa queue complete ${epic.slug} <id>; fix anything marked needs-fix.`,
    `Then run uv run visvarupa promote ${epic.slug}, uv run visvarupa expand-itihasa ${epic.slug}, uv run visvarupa build-bridges,`,
    `uv run visvarupa validate packs bridges, and summarize the new karma chains for a GitHub PR. No external LLM APIs.`,
  ].join(" ");
}

function BookRow({ b, max, epic }: { b: EpicCoverageBook; max: number; epic: (typeof EPICS)[number] }) {
  const w = (100 * b.batches) / max;
  const cw = (100 * b.causal_batches) / max;
  const title = `${b.name}: ${b.done} of ${b.batches} batches done (${pctLabel(b.done, b.batches)}); causal-priority ${b.causal_done} of ${b.causal_batches}`;
  return (
    <tr className={b.done ? "live" : ""}>
      <td className="rn-n mono">{pad2(b.n)}</td>
      <td className="rn-name">
        <span className="serif">{b.name}</span>
        {b.claimed ? <Pill kind="bridge">{b.claimed} claimed</Pill> : null}
        {b.needs_fix ? <Pill kind="review">{b.needs_fix} needs fix</Pill> : null}
      </td>
      <td className="rn-barcol">
        <div className="rn-bar" title={title} role="img" aria-label={title}>
          <div className="rn-trk" style={{ width: `${w}%` }}>
            <span className="rn-fill" style={{ width: `${pctOf(b.done, b.batches)}%`, minWidth: b.done ? 2 : 0 }} />
          </div>
          <div className="rn-ctrack" style={{ width: `${cw}%` }}>
            <span style={{ width: `${pctOf(b.causal_done, b.causal_batches)}%`, minWidth: b.causal_done ? 2 : 0 }} />
          </div>
        </div>
        <span className="rn-frac mono">{b.done}/{b.batches}</span>
      </td>
      <td className="rn-r num rn-ce rn-hide-xs">{b.causal_edges ? fmt(b.causal_edges) : <span className="muted">–</span>}</td>
      <td className="rn-r rn-hide-sm">{b.review_edges ? <Pill kind="review">{fmt(b.review_edges)}</Pill> : <span className="muted">–</span>}</td>
      <td className="rn-r rn-rowcopy">
        {b.done < b.batches ? <CopyButton text={deepenPrompt(epic, b)} label="Copy prompt" done="Copied" /> : <span className="muted small">read</span>}
      </td>
    </tr>
  );
}

// ── packs ───────────────────────────────────────────────────────────────────────────────────────────────────
function PacksTable({ cov, idx }: { cov: GlobalCoverage; idx: SiteIndex | null }) {
  const rows = [...cov.packs].sort((a, b) => {
    const ia = PACK_ORDER.indexOf(a.slug), ib = PACK_ORDER.indexOf(b.slug);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.slug.localeCompare(b.slug);
  });
  return (
    <div className="rn-table-wrap plate">
      <table className="rn-table rn-packs">
        <thead>
          <tr>
            <th scope="col">Sacred Text</th>
            <th scope="col">Status</th>
            <th scope="col" className="rn-r">People &amp; ideas</th>
            <th scope="col" className="rn-r">Verse-cited links</th>
            <th scope="col" className="rn-layercol">Kinds of link</th>
            <th scope="col" className="rn-r rn-hide-sm">Karma chains</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((p) => {
            const entry = idx?.packs.find((x) => x.slug === p.slug);
            const total = Object.values(p.by_layer).reduce((s, v) => s + v, 0) || 1;
            // the index says what each layer is called in this pack (Vedas: Anukramaṇī; Gītā/Upaniṣads/Trika: Doctrinal)
            const keys = Object.keys(p.by_layer).filter((k) => p.by_layer[k] > 0)
              .sort((a, b) => layerRank(a) - layerRank(b) || a.localeCompare(b));
            const layers = keys.map((k) => ({ key: k, label: plainLayer(k, entry?.layers), color: layerVar(k) }));
            const extracting = p.status === "extracting";
            return (
              <tr key={p.slug}>
                <td>
                  <a className="rn-pack" href={href({ view: "explore", slug: p.slug })}>
                    <span className="dot" style={{ background: packColor(p.slug) }} />
                    <span className="stack" style={{ gap: 2 }}>
                      <span className="serif">{p.title}</span>
                      {entry ? <span className="small muted rn-thesis">{entry.tradition.replace(/-/g, " ")}</span> : null}
                    </span>
                  </a>
                </td>
                <td><Pill kind={extracting ? "causal" : "structural"}>{extracting ? "extracting" : p.status}</Pill></td>
                <td className="rn-r num">{fmt(p.entities)}</td>
                <td className="rn-r num">{fmt(p.edges)}</td>
                <td className="rn-layercol">
                  <div className="rn-stack" role="img" aria-label={layers.map((l) => `${l.label} ${fmt(p.by_layer[l.key])}`).join(", ")}>
                    {layers.map((l) => <span key={l.key} style={{ width: `${(100 * p.by_layer[l.key]) / total}%`, background: l.color }} />)}
                  </div>
                  <div className="rn-stack-lg small muted">
                    {layers.map((l) => (
                      <span key={l.key}><i style={{ background: l.color }} />{l.label} <span className="mono">{fmt(p.by_layer[l.key])}</span></span>
                    ))}
                  </div>
                </td>
                <td className="rn-r rn-hide-sm">
                  {entry?.counts.karma_chains
                    ? <a className="rn-link" href={href({ view: "explore", slug: p.slug, tab: "chains" })}>{fmt(entry.counts.karma_chains)}</a>
                    : <span className="muted">–</span>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}


// ── contribute: one tab per coding agent, three commands each ────────────────────────────────────────────────
type AgentKey = "claude" | "cursor" | "codex";
const AGENTS: { key: AgentKey; label: string; launch: string; where: ReactNode; subagents: boolean }[] = [
  { key: "claude", label: "Claude Code", launch: "claude", where: <>at the repository root (it reads <span className="mono">CLAUDE.md</span>)</>, subagents: true },
  { key: "cursor", label: "Cursor", launch: "cursor .", where: <>opens the repository; start a chat in Agent mode</>, subagents: false },
  { key: "codex", label: "Codex", launch: "codex", where: <>at the repository root (it reads <span className="mono">AGENTS.md</span>)</>, subagents: false },
];

function ClaimCard({ epic, setEpic, cov }: { epic: EpicSlug; setEpic: (e: EpicSlug) => void; cov: GlobalCoverage | null }) {
  const [agent, setAgent] = useState<AgentKey>("claude");
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const meta = EPICS.find((e) => e.slug === epic)!;
  const ec = cov?.epics[epic];
  const next = ec?.books.find((b) => b.causal_done < b.causal_batches) ?? ec?.books.find((b) => b.done < b.batches);
  const open = ec ? ec.totals.batches - ec.totals.done : null;
  const a = AGENTS.find((x) => x.key === agent)!;

  const brief = [
    `Read CLAUDE.md (AGENTS.md points to it) and workqueue/EXTRACTION_SPEC.md.`,
    `Claim 4 causal-priority ${meta.label} batches: uv run visvarupa queue claim ${epic} --n 4 --agent <your-name> --priority causal`,
    a.subagents
      ? `For each claimed batch, spawn one subagent that reads only that batch file and writes workqueue/${epic}/out/<id>.json under the spec;`
      : `Take the claimed batches one at a time: read only that batch file and write workqueue/${epic}/out/<id>.json under the spec;`,
    `then gate it with: uv run visvarupa queue complete ${epic} <id>. Fix any batch marked needs-fix.`,
    `No external LLM APIs; never retype scripture – quotes must be verbatim.`,
  ].join("\n");
  const land = `uv run visvarupa promote ${epic}; uv run visvarupa build-bridges; uv run visvarupa validate packs bridges`;
  const byHand = [
    { k: "status", note: `per-${meta.unit.toLowerCase()} progress`, cmd: `uv run visvarupa queue status ${epic}` },
    { k: "claim", note: "pilot, then curse/boon/vow cues", cmd: `uv run visvarupa queue claim ${epic} --n 4 --agent <your-name> --priority causal` },
    { k: "gate", note: "schema, loci, verbatim quotes", cmd: `uv run visvarupa queue complete ${epic} <batch-id>` },
  ];

  // roving focus for the tablist (← → Home End), as the ARIA tabs pattern expects
  const onTabKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const i = AGENTS.findIndex((x) => x.key === agent);
    const j = e.key === "ArrowRight" ? (i + 1) % AGENTS.length : e.key === "ArrowLeft" ? (i + AGENTS.length - 1) % AGENTS.length
      : e.key === "Home" ? 0 : e.key === "End" ? AGENTS.length - 1 : -1;
    if (j < 0) return;
    e.preventDefault();
    setAgent(AGENTS[j].key);
    tabs.current[j]?.focus();
  };

  return (
    <article className="rn-claim plate bookplate">
      <header className="rn-claim-hd">
        <div className="stack" style={{ gap: 6, minWidth: 0 }}>
          <span className="eyebrow">For coding assistants · no API keys, nothing to pay</span>
          <h2 className="rn-claim-title">Take a batch of chapters</h2>
        </div>
        <div className="seg" role="group" aria-label="Which epic">
          {EPICS.map((e) => (
            <button key={e.slug} className={epic === e.slug ? "on" : ""} aria-pressed={epic === e.slug} onClick={() => setEpic(e.slug)}>
              <span className="dot" style={{ background: packColor(e.slug), marginRight: 7 }} />{e.short}
            </button>
          ))}
        </div>
      </header>
      <p className="rn-claim-next small">
        {ec ? (
          <>
            <b className="num">{fmt(open)}</b> {meta.short} batches open
            {next ? <> · start with <b>{next.name}</b>, where the most curses, boons and vows wait</> : null}
          </>
        ) : <span className="muted">Checking what is left to read…</span>}
      </p>

      <div className="rn-atabs" role="tablist" aria-label="Coding assistant" onKeyDown={onTabKey}>
        {AGENTS.map((x, i) => (
          <button key={x.key} ref={(el) => { tabs.current[i] = el; }} role="tab" id={`rn-tab-${x.key}`} aria-controls="rn-apanel"
            aria-selected={agent === x.key} tabIndex={agent === x.key ? 0 : -1}
            className={`rn-atab${agent === x.key ? " on" : ""}`} onClick={() => setAgent(x.key)}>
            {x.label}
          </button>
        ))}
      </div>
      <div className="rn-apanel" role="tabpanel" id="rn-apanel" aria-labelledby={`rn-tab-${agent}`}>
        <ol className="rn-cmds">
          <li>
            <span className="rn-cmd-n num" aria-hidden>1</span>
            <div className="rn-cmd-b">
              <span className="rn-cmd-k">Open <span className="muted">· {a.where}</span></span>
              <CodeLine cmd={a.launch} />
            </div>
          </li>
          <li>
            <span className="rn-cmd-n num" aria-hidden>2</span>
            <div className="rn-cmd-b">
              <span className="rn-cmd-k">Paste these instructions <span className="muted">· takes 4 batches, reads them, checks each one</span></span>
              <CodeLine cmd={brief} prompt={false} clamp label="Copy instructions" />
            </div>
          </li>
          <li>
            <span className="rn-cmd-n num" aria-hidden>3</span>
            <div className="rn-cmd-b">
              <span className="rn-cmd-k">Publish the results <span className="muted">· then open a pull request and list anything under review</span></span>
              <CodeLine cmd={land} />
            </div>
          </li>
        </ol>
      </div>

      <details className="rn-more">
        <summary><span>Do it step by step instead</span><span className="muted small">check · take · verify</span></summary>
        <ul className="rn-cmds rn-cmds-plain">
          {byHand.map((c) => (
            <li key={c.k}>
              <div className="rn-cmd-b">
                <span className="rn-cmd-k">{c.k} <span className="muted">· {c.note}</span></span>
                <CodeLine cmd={c.cmd} />
              </div>
            </li>
          ))}
        </ul>
      </details>
      <details className="rn-more">
        <summary><span>First time on this computer?</span><span className="muted small">a one-time setup</span></summary>
        <div className="rn-cmd-b rn-setup">
          <span className="rn-cmd-k muted">
            Batches embed staged source text, so the workqueue is gitignored and rebuilt locally
            (see <span className="mono">workqueue/README.md</span>).
          </span>
          <CodeLine cmd="uv sync; uv run visvarupa fetch; uv run visvarupa stage; uv run visvarupa align; uv run visvarupa tag; uv run visvarupa queue build" />
        </div>
      </details>
    </article>
  );
}

function CodeLine({ cmd, prompt = true, clamp = false, label = "Copy" }: { cmd: string; prompt?: boolean; clamp?: boolean; label?: string }) {
  const ref = useRef<HTMLElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <div className={`rn-code${prompt ? "" : " block"}${clamp && !open ? " clamped" : ""}`}>
      <code ref={ref}>{prompt ? <span className="rn-prompt" aria-hidden>$ </span> : null}{cmd}</code>
      <div className="rn-code-act">
        <CopyButton text={cmd} label={label} done="Copied" fallbackRef={ref} />
        {clamp ? (
          <button className="btn rn-expand" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Less" : "Show all"}</button>
        ) : null}
      </div>
    </div>
  );
}

/** copy via the async Clipboard API; fall back to a hidden textarea + execCommand (works without permission inside a
 *  click); as a last resort select the text so Ctrl+C works */
function copyText(text: string): Promise<boolean> {
  const legacy = () => {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.cssText = "position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  };
  if (navigator.clipboard?.writeText && window.isSecureContext) {
    return navigator.clipboard.writeText(text).then(() => true, () => legacy());
  }
  return Promise.resolve(legacy());
}

function CopyButton({ text, label, done, fallbackRef, gilt = false }: {
  text: string; label: string; done: string; fallbackRef?: RefObject<HTMLElement | null>; gilt?: boolean;
}) {
  const [state, setState] = useState<"idle" | "ok" | "manual">("idle");
  useEffect(() => {
    if (state === "idle") return;
    const t = setTimeout(() => setState("idle"), 2200);
    return () => clearTimeout(t);
  }, [state]);
  const copy = async () => {
    if (await copyText(text)) return setState("ok");
    const el = fallbackRef?.current;
    if (el) {
      const range = document.createRange();
      range.selectNodeContents(el);
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
    }
    setState("manual");
  };
  return (
    <button className={`btn rn-copy${gilt ? " gilt" : ""}${state === "ok" ? " ok" : ""}`} onClick={copy} aria-live="polite">
      {state === "ok" ? `${done} ✓` : state === "manual" ? (fallbackRef ? "Press Ctrl+C" : "Clipboard blocked") : label}
    </button>
  );
}
