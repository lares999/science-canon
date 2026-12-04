// The remote MCP endpoint (production origin), shared by the nav modal and the Open Renaissance card without pulling
// the lazily loaded modal chunk into other pages.
import { SITE_URL } from "./router";

export const MCP_URL = `${SITE_URL}/api/mcp`;
