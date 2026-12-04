// "Connect Viśvarūpa to your AI": the remote MCP server in one obsidian-and-gold modal – one-click client snippets
// (Claude Code, Cursor, Claude Desktop, Codex / OpenCode, raw HTTP), the six grounded tools with prompts to try, and a
// live tool call against this site's own /api/mcp rendered right here. Opened from the nav pill and Open Renaissance.
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { MCP_URL } from "../lib/mcp";
import { useUI } from "../lib/store";
import { Emblem } from "./Asset";
import "./mcp.css";

export { MCP_URL };

interface Block { caption: string; code: string }
const json = (o: unknown) => JSON.stringify(o, null, 2);
const CURL = `curl -s ${MCP_URL} \\
  -H 'content-type: application/json' \\
  -H 'accept: application/json, text/event-stream' \\
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call",
       "params":{"name":"get_verse","arguments":{"locus":"bg:2.19"}}}'`;

const CLIENTS: { id: string; label: string; blocks: Block[] }[] = [
  // the no-code app first, its easiest route first
  { id: "claude-desktop", label: "Claude app", blocks: [
    { caption: "Easiest: in the Claude app open Settings → Connectors → Add custom connector, name it Viśvarūpa, and paste this address", code: MCP_URL },
    { caption: "Or, for advanced users: claude_desktop_config.json (Settings → Developer → Edit Config), bridged through mcp-remote", code: json({ mcpServers: { visvarupa: { command: "npx", args: ["-y", "mcp-remote", MCP_URL] } } }) },
  ] },
  { id: "claude-code", label: "Claude Code", blocks: [
    { caption: "Run this once in a terminal; every Claude Code session can then use it", code: `claude mcp add --transport http visvarupa ${MCP_URL}` },
    { caption: "Then type this inside Claude Code to check it is connected", code: "/mcp" },
  ] },
  { id: "cursor", label: "Cursor · Windsurf", blocks: [
    { caption: "Cursor: add this to .cursor/mcp.json in a project, or ~/.cursor/mcp.json for every project", code: json({ mcpServers: { visvarupa: { url: MCP_URL } } }) },
    { caption: "Windsurf: add this to ~/.codeium/windsurf/mcp_config.json", code: json({ mcpServers: { visvarupa: { serverUrl: MCP_URL } } }) },
  ] },
  { id: "codex", label: "Codex · OpenCode", blocks: [
    { caption: "Codex · ~/.codex/config.toml", code: `[mcp_servers.visvarupa]\nurl = "${MCP_URL}"` },
    { caption: "OpenCode · opencode.json", code: json({ $schema: "https://opencode.ai/config.json", mcp: { visvarupa: { type: "remote", url: MCP_URL, enabled: true } } }) },
  ] },
  { id: "http", label: "For developers", blocks: [
    { caption: "Endpoint · stateless Streamable HTTP · JSON-RPC 2.0 · no key, read-only", code: MCP_URL },
    { caption: "Call a tool with curl", code: CURL },
  ] },
];

const TOOLS: { name: string; sig: string; what: string; ask: string }[] = [
  { name: "search_canon", sig: "query, text?, kind?, limit?", what: "Search every text, even without accents: “krishna” finds Kṛṣṇa.",
    ask: "Find every figure named Janaka across the Sacred Texts with Viśvarūpa, and say which are the same person." },
  { name: "get_verse", sig: "locus", what: "Read one verse: the Sanskrit, public-domain English, who speaks it, where it repeats, and a link.",
    ask: "Read bg:2.19 with Viśvarūpa: the Sanskrit, Ganguli's English, who speaks, and its Mahābhārata parallel." },
  { name: "get_entity_network", sig: "entity_id, limit?", what: "Who and what a figure is linked to, verse by verse, and whether same-named figures are the same.",
    ask: "Who is Bhīṣma tied to, verse by verse? And is the Vedic Sītā the Rāmāyaṇa's Sītā?" },
  { name: "compare_concept", sig: "concept", what: "Follow one idea through every text that names it, with every verse cited.",
    ask: "Compare how Māyā is treated across the Upaniṣads, Gītā, Devī Māhātmya, and Kashmir Śaivism using Viśvarūpa—cite every verse." },
  { name: "trace_karma_chain", sig: "query_or_id", what: "Follow a curse, boon or vow from cause to consequence, each step with its verse.",
    ask: "Trace the curses on Karṇa hop by hop with Viśvarūpa, quoting the verse of each hop." },
  { name: "find_sutra_path", sig: "from, to", what: "Find how any two people or ideas connect, through a chain of verses.",
    ask: "Find the verse-cited thread from Bhīṣma to Naciketas with Viśvarūpa, and explain every hop." },
];

const TESTS: { id: string; label: string; name: string; args: Record<string, string> }[] = [
  { id: "shakti", label: "compare_concept(\"Śakti\")", name: "compare_concept", args: { concept: "Śakti" } },
  { id: "verse", label: "get_verse(\"bg:2.19\")", name: "get_verse", args: { locus: "bg:2.19" } },
];

/** clipboard with a fallback for http:// previews and old browsers */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.cssText = "position:fixed;top:-1000px;opacity:0";
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand("copy"); } catch { ok = false; }
    ta.remove();
    return ok;
  }
}

function CopyButton({ text, label = "Copy", className = "" }: { text: string; label?: string; className?: string }) {
  const [state, setState] = useState<"idle" | "ok" | "fail">("idle");
  useEffect(() => {
    if (state === "idle") return;
    const t = setTimeout(() => setState("idle"), 1600);
    return () => clearTimeout(t);
  }, [state]);
  return (
    <button type="button" className={`btn mcp-copy ${className}${state === "ok" ? " is-ok" : ""}`} aria-live="polite"
      onClick={async () => setState((await copyText(text)) ? "ok" : "fail")}>
      {state === "ok" ? "Copied ✓" : state === "fail" ? "Select & copy" : label}
    </button>
  );
}

function Code({ block }: { block: Block }) {
  return (
    <figure className="mcp-code">
      <figcaption>
        <span>{block.caption}</span>
        <CopyButton text={block.code} />
      </figcaption>
      <pre tabIndex={0}><code>{block.code}</code></pre>
    </figure>
  );
}

/** tiny JSON colouring: keys gilt, strings ivory, numbers / booleans slate */
function JsonView({ text }: { text: string }) {
  const nodes = useMemo(() => {
    const out: ReactNode[] = [];
    const re = /("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g;
    let last = 0, k = 0;
    for (let m = re.exec(text); m; m = re.exec(text)) {
      if (m.index > last) out.push(text.slice(last, m.index));
      const cls = m[1] ? (m[2] ? "k" : "s") : m[3] ? "b" : "n";
      out.push(<span key={k++} className={`mcp-j-${cls}`}>{m[1] ?? m[0]}</span>);
      if (m[2]) out.push(m[2]);
      last = re.lastIndex;
    }
    out.push(text.slice(last));
    return out;
  }, [text]);
  return <pre className="mcp-json" tabIndex={0}><code>{nodes}</code></pre>;
}

interface LiveResult { ms: number; status: number; name: string; body?: { result?: { isError?: boolean; structuredContent?: unknown; content?: { text?: string }[] }; error?: { code: number; message: string } }; error?: string }
const MAX_JSON = 14000;

function LiveTest() {
  const [busy, setBusy] = useState<string | null>(null);
  const [res, setRes] = useState<LiveResult | null>(null);
  const [view, setView] = useState<"json" | "md">("json");
  const run = useCallback(async (t: (typeof TESTS)[number]) => {
    setBusy(t.id);
    const t0 = performance.now();
    try {
      const r = await fetch("/api/mcp", {
        method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
        body: JSON.stringify({ jsonrpc: "2.0", id: Date.now(), method: "tools/call", params: { name: t.name, arguments: t.args } }),
      });
      const ms = Math.round(performance.now() - t0);
      if (!(r.headers.get("content-type") ?? "").includes("json")) {
        setRes({ ms, status: r.status, name: t.label, error: `HTTP ${r.status}: /api/mcp is not served from this host (a static preview without the serverless functions?).` });
      } else setRes({ ms, status: r.status, name: t.label, body: await r.json() });
    } catch (e) {
      setRes({ ms: Math.round(performance.now() - t0), status: 0, name: t.label, error: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(null);
    }
  }, []);
  const structured = res?.body?.result?.structuredContent;
  const jsonText = useMemo(() => {
    if (!res?.body) return "";
    const s = json(structured ?? res.body);
    return s.length > MAX_JSON ? `${s.slice(0, MAX_JSON)}\n… (${(s.length - MAX_JSON).toLocaleString("en-US")} more characters)` : s;
  }, [res, structured]);
  const md = res?.body?.result?.content?.map((c) => c.text ?? "").join("\n\n") ?? "";
  const failed = !!res && (!!res.error || !!res.body?.error || !!res.body?.result?.isError);
  return (
    <section className="mcp-live" aria-labelledby="mcp-live-h">
      <div className="mcp-live-hd">
        <div>
          <span className="eyebrow" id="mcp-live-h">Try it here first</span>
          <p className="small muted">Sends a real request to Viśvarūpa, exactly as your AI would, and shows what comes back.</p>
        </div>
        <div className="row mcp-live-btns">
          {TESTS.map((t) => (
            <button key={t.id} type="button" className={`btn gilt mono${busy === t.id ? " is-busy" : ""}`} disabled={!!busy} onClick={() => run(t)}>
              {busy === t.id ? "Calling…" : <>▸ {t.label}</>}
            </button>
          ))}
        </div>
      </div>
      {res ? (
        <div className={`mcp-live-out${failed ? " is-fail" : ""}`}>
          <div className="mcp-live-meta" role="status">
            <span className={`mcp-dot${failed ? " bad" : ""}`} aria-hidden />
            <span className="mono">{res.status || "—"} · {res.ms} ms · tools/call {res.name}</span>
            <span className="spacer" />
            {res.body?.result ? (
              <span className="seg" role="group" aria-label="Response view">
                <button type="button" className={view === "json" ? "on" : ""} aria-pressed={view === "json"} onClick={() => setView("json")}>Raw data</button>
                <button type="button" className={view === "md" ? "on" : ""} aria-pressed={view === "md"} onClick={() => setView("md")}>Readable answer</button>
              </span>
            ) : null}
          </div>
          {res.error ? <p className="mcp-live-err">{res.error}</p>
            : view === "md" && md ? <pre className="mcp-md" tabIndex={0}>{md}</pre>
              : <JsonView text={jsonText} />}
        </div>
      ) : null}
    </section>
  );
}

function Dialog({ onClose }: { onClose: () => void }) {
  const [tab, setTab] = useState(CLIENTS[0].id);
  const panel = useRef<HTMLDivElement>(null);
  const closeBtn = useRef<HTMLButtonElement>(null);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeBtn.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.stopPropagation(); onClose(); return; }
      if (e.key !== "Tab" || !panel.current) return;
      const f = [...panel.current.querySelectorAll<HTMLElement>("button:not([disabled]), a[href], pre[tabindex], [tabindex='0']")].filter((x) => x.offsetParent !== null);
      if (!f.length) return;
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
      opener?.focus?.();
    };
  }, [onClose]);
  const client = CLIENTS.find((c) => c.id === tab) ?? CLIENTS[0];
  const onTabKey = (e: ReactKeyboardEvent) => {
    const i = CLIENTS.findIndex((c) => c.id === tab);
    const j = e.key === "ArrowRight" ? (i + 1) % CLIENTS.length : e.key === "ArrowLeft" ? (i - 1 + CLIENTS.length) % CLIENTS.length
      : e.key === "Home" ? 0 : e.key === "End" ? CLIENTS.length - 1 : -1;
    if (j < 0) return;
    e.preventDefault();
    setTab(CLIENTS[j].id);
    tabs.current[j]?.focus();
  };
  return (
    <div className="mcp-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={panel} className="mcp-modal obsidian" role="dialog" aria-modal="true" aria-labelledby="mcp-title">
        <span className="mcp-tick tl" aria-hidden /><span className="mcp-tick tr" aria-hidden />
        <span className="mcp-tick bl" aria-hidden /><span className="mcp-tick br" aria-hidden />
        <header className="mcp-hd">
          <Emblem size={34} />
          <div className="mcp-hd-t">
            <span className="eyebrow">Free · no key · it only reads, never changes anything</span>
            <h2 className="display-2" id="mcp-title">Add Viśvarūpa to your AI</h2>
          </div>
          <button ref={closeBtn} type="button" className="btn icon mcp-close" onClick={onClose} aria-label="Close">✕</button>
        </header>
        <p className="mcp-lead">
          Give your AI assistant (Claude Desktop, Claude Code, Cursor, Codex, OpenCode or Windsurf) six tools for looking things up in
          the Sacred Texts. It will then quote the exact verse, with a link, instead of guessing. Pick your app below and follow the
          step shown; it uses MCP, the standard way to plug tools into AI apps.
        </p>
        <div className="mcp-endpoint">
          <span className="eyebrow">Server address</span>
          <code className="mono">{MCP_URL}</code>
          <CopyButton text={MCP_URL} label="Copy URL" />
        </div>

        <div className="mcp-tabs" role="tablist" aria-label="Your AI app" onKeyDown={onTabKey}>
          {CLIENTS.map((c, i) => (
            <button key={c.id} ref={(el) => { tabs.current[i] = el; }} type="button" role="tab" id={`mcp-tab-${c.id}`}
              aria-selected={c.id === tab} aria-controls="mcp-tabpanel" tabIndex={c.id === tab ? 0 : -1}
              className={c.id === tab ? "on" : ""} onClick={() => setTab(c.id)}>{c.label}</button>
          ))}
        </div>
        <div className="mcp-tabpanel" role="tabpanel" id="mcp-tabpanel" aria-labelledby={`mcp-tab-${client.id}`}>
          {client.blocks.map((b) => <Code key={b.caption} block={b} />)}
        </div>

        <section className="mcp-tools" aria-labelledby="mcp-tools-h">
          <span className="eyebrow" id="mcp-tools-h">What your AI can then do · try asking</span>
          <ol>
            {TOOLS.map((t) => (
              <li key={t.name}>
                <div className="mcp-tool-hd"><span className="mono mcp-tool-n">{t.name}</span><span className="mono mcp-tool-sig">({t.sig})</span></div>
                <p className="mcp-tool-what">{t.what}</p>
                <p className="mcp-tool-ask">“{t.ask}”</p>
                <CopyButton text={t.ask} label="Copy prompt" className="mcp-copy-sm" />
              </li>
            ))}
          </ol>
        </section>

        <LiveTest />

        <footer className="mcp-ft">
          <span>Stateless Streamable HTTP · JSON-RPC 2.0 · graph data CC BY 4.0</span>
          <span className="spacer" />
          <a href="/llms.txt" target="_blank" rel="noopener">llms.txt ↗</a>
          <a href="/api/mcp" target="_blank" rel="noopener">Server status ↗</a>
        </footer>
      </div>
    </div>
  );
}

export default function McpModal() {
  const { mcpOpen, setMcpOpen } = useUI();
  const close = useCallback(() => setMcpOpen(false), [setMcpOpen]);
  return mcpOpen ? <Dialog onClose={close} /> : null;
}
