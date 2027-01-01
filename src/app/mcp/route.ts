import { createMcpHandler, withMcpAuth } from "mcp-handler";
import type { AuthInfo } from "@modelcontextprotocol/sdk/server/auth/types.js";

import { readBody } from "@/lib/body-limit";
import { MCP_INSTRUCTIONS, MCP_SERVER_INFO, registerTools } from "@/lib/mcp/server";
import { getBaseUrl, OAUTH_CONSTANTS } from "@/lib/oauth/config";
import { verifyAccessToken } from "@/lib/oauth/verify-token";
import { clientIp, rateLimit } from "@/lib/rate-limit";

/**
 * Where AI assistants talk to the CRM: MCP over Streamable HTTP. Every request
 * carries an access token from /oauth/token. One without gets a 401 that says
 * where to ask for one (RFC 9728), and each tool is told whose token it was.
 */

/** Room for a long email or a pasted call transcript, and not for much more. */
const MAX_BODY_BYTES = 512 * 1024;
/** A batch counts as one request towards the limits below, so it cannot hold thousands. */
const MAX_BATCH = 20;
const PER_MINUTE = 60;

const serverOptions = {
  serverInfo: MCP_SERVER_INFO,
  instructions: MCP_INSTRUCTIONS,
  // Lists in a tool's input are checked item by item before anything else
  // looks at them, so a very long one is turned away by its length alone.
  maxToolInputElements: 2_000,
};

const handler = createMcpHandler((server) => registerTools(server), serverOptions, {
  disableSse: true,
  maxDuration: 60,
  verboseLogs: false,
});

function refuse(status: number, message: string, headers?: HeadersInit) {
  return Response.json({ jsonrpc: "2.0", error: { code: -32000, message }, id: null }, { status, headers });
}

/** Why a request cannot be handled. The handler would wait for ever on a body that is not JSON. */
function whatIsWrong(body: string): Response | null {
  try {
    const message: unknown = JSON.parse(body);
    const isLong = Array.isArray(message) && message.length > MAX_BATCH;
    return isLong ? refuse(413, `Send at most ${MAX_BATCH} calls at once.`) : null;
  } catch {
    return refuse(400, "That request is not JSON.");
  }
}

const tooMany = (retryAfter: number) =>
  refuse(429, "Too many requests. Wait a little and try again.", { "Retry-After": String(retryAfter) });

async function verify(_: Request, token?: string): Promise<AuthInfo | undefined> {
  const verified = token ? await verifyAccessToken(token) : null;
  if (!token || !verified) return undefined;
  return {
    token,
    clientId: verified.clientId,
    scopes: [verified.scope],
    expiresAt: Math.floor(verified.expiresAt.getTime() / 1000),
    extra: { userId: verified.userId, workspaceId: verified.workspaceId },
  };
}

/** What happens once we know whose token it is. */
async function forKnownCaller(request: Request, wrong: Response | null): Promise<Response> {
  const auth = (request as Request & { auth?: AuthInfo }).auth;
  const limit = await rateLimit(`mcp:${auth?.extra?.userId}`, { limit: 240, windowSeconds: PER_MINUTE });
  if (!limit.ok) return tooMany(limit.retryAfter);
  return wrong ?? handler(request);
}

async function respond(request: Request): Promise<Response> {
  const limit = await rateLimit(`mcp-ip:${clientIp(request.headers)}`, { limit: 600, windowSeconds: PER_MINUTE });
  if (!limit.ok) return tooMany(limit.retryAfter);

  let checked = request;
  let wrong: Response | null = null;
  if (request.method === "POST") {
    const body = await readBody(request, MAX_BODY_BYTES);
    if (body === null) return refuse(413, "That request is too large.");
    wrong = whatIsWrong(body);
    checked = new Request(request.url, { method: "POST", headers: request.headers, body });
  }
  const authed = withMcpAuth((known) => forKnownCaller(known, wrong), verify, {
    required: true,
    requiredScopes: [OAUTH_CONSTANTS.SCOPE],
    resourceUrl: await getBaseUrl(),
  });
  return authed(checked);
}

export { respond as GET, respond as POST, respond as DELETE };
