// Stateless MCP over Streamable HTTP (https://modelcontextprotocol.io/specification/2025-06-18/basic/transports):
// every POST carries complete JSON-RPC 2.0 messages and gets a complete JSON response, so it runs on a plain
// serverless function with no session, no long-lived SSE stream and no server-initiated messages.
//   POST    JSON-RPC request(s) → application/json (or one SSE event when the client accepts only text/event-stream)
//   GET     health / discovery JSON for people and probes; 405 to a client asking for an SSE stream
//   OPTIONS CORS preflight · DELETE 405 (there is no session to end)
import { ToolError } from "./canon.js";
import { getPrompt, PROMPTS, readResource, RESOURCE_TEMPLATES, resourceList, runTool, TOOL_NAMES, TOOLS } from "./tools.js";

export const PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
export const SERVER_INFO = { name: "visvarupa", title: "Viśvarūpa", version: "1.0.0", websiteUrl: "https://visvarupa.vercel.app" };
const INSTRUCTIONS = "Viśvarūpa is a verse-cited knowledge graph of nine classical Indian Sacred Texts. Every answer carries exact "
  + "verse loci (corpus:path, e.g. bg:2.47, mbh:6.24.47) and canonical visvarupa.vercel.app links: cite them. Quote Sanskrit and English "
  + "only as the tools return them (never reconstruct a verse). English is Indian public domain (Ganguli, Dutt, Vivekananda) and is "
  + "labelled verse- or section-aligned. Homonyms are flagged, never merged. Start with search_canon to find ids; get_verse, "
  + "get_entity_network, compare_concept, trace_karma_chain and find_sutra_path go deeper.";

export const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS, DELETE",
  "access-control-allow-headers": "content-type, accept, authorization, mcp-session-id, mcp-protocol-version, last-event-id",
  "access-control-expose-headers": "mcp-session-id, mcp-protocol-version",
  "access-control-max-age": "86400",
};

const ok = (id, result) => ({ jsonrpc: "2.0", id, result });
const fail = (id, code, message, data) => ({ jsonrpc: "2.0", id: id ?? null, error: data ? { code, message, data } : { code, message } });

/** One JSON-RPC message → its response (null for notifications and stray responses). */
export async function dispatch(msg, getCanon, request) {
  if (!msg || typeof msg !== "object" || Array.isArray(msg) || msg.jsonrpc !== "2.0") {
    return fail(msg?.id, -32600, "Invalid Request: expected a JSON-RPC 2.0 object");
  }
  const isRequest = "id" in msg && msg.id !== null && msg.id !== undefined;
  if (typeof msg.method !== "string") return isRequest ? fail(msg.id, -32600, "Invalid Request: no method") : null;
  if (!isRequest) return null; // notifications/initialized, notifications/cancelled, …: nothing to answer
  const { id, method } = msg;
  const params = msg.params ?? {};
  try {
    switch (method) {
      case "initialize": {
        const want = params.protocolVersion;
        return ok(id, {
          protocolVersion: PROTOCOL_VERSIONS.includes(want) ? want : PROTOCOL_VERSIONS[1],
          capabilities: { tools: { listChanged: false }, resources: { listChanged: false, subscribe: false },
            prompts: { listChanged: false }, logging: {} },
          serverInfo: SERVER_INFO,
          instructions: INSTRUCTIONS,
        });
      }
      case "ping":
        return ok(id, {});
      case "logging/setLevel":
        return ok(id, {});
      case "tools/list":
        return ok(id, { tools: TOOLS });
      case "tools/call": {
        const name = params.name;
        if (!TOOL_NAMES.has(name)) return fail(id, -32602, `Unknown tool: ${name}`, { tools: [...TOOL_NAMES] });
        const canon = await getCanon(request);
        try {
          const { data, text } = await runTool(canon, name, params.arguments ?? {});
          return ok(id, { content: [{ type: "text", text }], structuredContent: data, isError: false });
        } catch (e) {
          if (!(e instanceof ToolError)) throw e;
          const hints = e.hints?.length ? `\n\nTry: ${e.hints.slice(0, 12).map((h) => `\`${h}\``).join(", ")}` : "";
          return ok(id, { content: [{ type: "text", text: `${e.message}${hints}` }], structuredContent: { error: e.message, hints: e.hints ?? [] }, isError: true });
        }
      }
      case "resources/list":
        return ok(id, { resources: resourceList(await getCanon(request)) });
      case "resources/templates/list":
        return ok(id, { resourceTemplates: RESOURCE_TEMPLATES });
      case "resources/read": {
        const canon = await getCanon(request);
        try {
          return ok(id, { contents: [{ uri: params.uri, mimeType: "text/markdown", text: await readResource(canon, params.uri) }] });
        } catch (e) {
          if (e instanceof ToolError) return fail(id, -32002, e.message, { uri: params.uri, hints: e.hints });
          throw e;
        }
      }
      case "prompts/list":
        return ok(id, { prompts: PROMPTS });
      case "prompts/get":
        try {
          return ok(id, getPrompt(params.name, params.arguments));
        } catch (e) {
          if (e instanceof ToolError) return fail(id, -32602, e.message);
          throw e;
        }
      default:
        return fail(id, -32601, `Method not found: ${method}`);
    }
  } catch (e) {
    return fail(id, -32603, `Internal error: ${e?.message ?? e}`);
  }
}

function json(body, status = 200, extra = {}) {
  return new Response(JSON.stringify(body), {
    status, headers: { ...CORS, "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...extra },
  });
}

/** The whole HTTP surface of /api/mcp (Web-standard Request → Response). */
export async function handleMcp(request, getCanon) {
  const method = request.method.toUpperCase();
  if (method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (method === "GET" || method === "HEAD") {
    const accept = request.headers.get("accept") ?? "";
    if (accept.includes("text/event-stream") && !accept.includes("text/html")) {
      return json({ error: "This MCP server is stateless: it opens no server-to-client stream. POST JSON-RPC messages instead." }, 405,
        { allow: "POST, OPTIONS" });
    }
    return json(await discovery(getCanon, request));
  }
  if (method === "DELETE") return json({ error: "No session to terminate: this server is stateless." }, 405, { allow: "GET, POST, OPTIONS" });
  if (method !== "POST") return json({ error: `Method ${method} not allowed` }, 405, { allow: "GET, POST, OPTIONS" });

  let body;
  try {
    body = JSON.parse(await request.text());
  } catch {
    return json(fail(null, -32700, "Parse error: the body is not JSON"), 400);
  }
  if (Array.isArray(body) && !body.length) return json(fail(null, -32600, "Invalid Request: empty batch"), 400);
  const msgs = Array.isArray(body) ? body : [body];
  const out = (await Promise.all(msgs.map((m) => dispatch(m, getCanon, request)))).filter(Boolean);
  if (!out.length) return new Response(null, { status: 202, headers: CORS });
  const payload = Array.isArray(body) ? out : out[0];
  const accept = request.headers.get("accept") ?? "";
  if (accept.includes("text/event-stream") && !accept.includes("application/json") && !accept.includes("*/*")) {
    const events = (Array.isArray(payload) ? payload : [payload]).map((m) => `event: message\ndata: ${JSON.stringify(m)}\n\n`).join("");
    return new Response(events, { status: 200, headers: { ...CORS, "content-type": "text/event-stream", "cache-control": "no-store" } });
  }
  return json(payload);
}

async function discovery(getCanon, request) {
  let canon = null;
  let error = null;
  try {
    canon = await getCanon(request);
  } catch (e) {
    error = String(e?.message ?? e);
  }
  const site = canon?.site ?? SERVER_INFO.websiteUrl;
  const endpoint = `${site}/api/mcp`;
  return {
    status: canon ? "ok" : "degraded", ...(error ? { error } : {}),
    server: SERVER_INFO, protocol: { versions: PROTOCOL_VERSIONS, transport: "streamable-http", stateless: true, auth: "none" },
    endpoint, llms_txt: `${site}/llms.txt`,
    canon: canon ? canon.ix.totals : null,
    tools: TOOLS.map((t) => ({ name: t.name, title: t.title, description: t.description })),
    connect: {
      claude_code: `claude mcp add --transport http visvarupa ${endpoint}`,
      cursor: { mcpServers: { visvarupa: { url: endpoint } } },
      claude_desktop: { mcpServers: { visvarupa: { command: "npx", args: ["-y", "mcp-remote", endpoint] } } },
      codex: `[mcp_servers.visvarupa]\nurl = "${endpoint}"`,
      opencode: { mcp: { visvarupa: { type: "remote", url: endpoint, enabled: true } } },
      windsurf: { mcpServers: { visvarupa: { serverUrl: endpoint } } },
    },
    example: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "get_verse", arguments: { locus: "bg:2.19" } } },
    licence: "Graph data CC BY 4.0 · code MIT",
  };
}
