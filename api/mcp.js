// POST/GET/OPTIONS /api/mcp – Viśvarūpa's remote MCP server (stateless Streamable HTTP, no key, read-only).
//   claude mcp add --transport http visvarupa https://visvarupa.vercel.app/api/mcp
// The protocol lives in _lib/mcp.js, the tools in _lib/tools.js, the canon queries in _lib/canon.js.
import { getCanon } from "./_lib/data.js";
import { handleMcp } from "./_lib/mcp.js";

const handle = (request) => handleMcp(request, getCanon);
export const GET = handle;
export const HEAD = handle;
export const POST = handle;
export const OPTIONS = handle;
export const DELETE = handle;
