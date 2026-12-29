import {
  createMcpHandler,
  hostHeaderValidationResponse,
  localhostAllowedHostnames,
  originValidationResponse,
} from '@modelcontextprotocol/server';
import { Hono, type MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import type { ServerConfig } from '../config.js';
import { findTokenOwner, type TokenOwner } from '../db/mcp-tokens.js';
import { createScopedServiceClient } from '../db/scoped-client.js';
import { fail } from '../http.js';
import { rateLimit } from '../middleware/rate-limit.js';
import { createToolServer } from './tools.js';

const MAX_BODY_BYTES = 128 * 1024;
const REQUESTS_PER_MINUTE = 120;
/** For each address. Only these count: everybody who uses the Claude app comes from the same few addresses. */
const WRONG_TOKENS_PER_MINUTE = 60;

interface McpEnv {
  Variables: { owner: TokenOwner };
}

/** A name that a page made point to this server does not get through, nor does a page of another site. */
function requireKnownHost(config: ServerConfig): MiddlewareHandler {
  const names = [...localhostAllowedHostnames(), ...(config.publicHost ? [config.publicHost] : [])];
  return async (c, next) => {
    const refused = hostHeaderValidationResponse(c.req.raw, names) ?? originValidationResponse(c.req.raw, names);
    return refused ?? next();
  };
}

function requireAccessToken(config: ServerConfig): MiddlewareHandler<McpEnv> {
  // Only for the wrong ones: others behind the same address keep working.
  const countWrong = rateLimit<McpEnv>(WRONG_TOKENS_PER_MINUTE, 60_000);
  return async (c, next) => {
    const secret = /^Bearer ([^\s]+)$/i.exec(c.req.header('Authorization') ?? '')?.[1];
    const owner = secret ? await findTokenOwner(config, secret) : null;
    if (!owner) {
      // Throws when there were too many.
      await countWrong(c, async () => {});
      // RFC 6750: without a token no error code, only how to come in.
      c.header('WWW-Authenticate', `Bearer realm="Subtext"${secret ? ', error="invalid_token"' : ''}`);
      return fail(401, 'This needs an access token from the Settings page of Subtext, as "Authorization: Bearer stx_..."');
    }
    c.set('owner', owner);
    return next();
  };
}

/** A list of calls in one request would count as one for the limit. The protocol has not had it since June 2025. */
const refuseLists: MiddlewareHandler = async (c, next) =>
  (await c.req.raw.clone().text()).trimStart().startsWith('[')
    ? fail(400, 'Send one JSON-RPC message per request, not a list')
    : next();

/** The MCP server for the user's own AI. It keeps nothing between two requests. */
export function mcpRoutes(config: ServerConfig) {
  const handler = createMcpHandler(
    ({ authInfo }) => createToolServer(createScopedServiceClient(config, authInfo!.clientId)),
    // Nothing here ever changes its list of tools, so there is nothing to subscribe to.
    { maxSubscriptions: 0, maxRequestBodySize: MAX_BODY_BYTES },
  );
  const routes = new Hono<McpEnv>();
  routes.use(
    requireKnownHost(config),
    requireAccessToken(config),
    rateLimit<McpEnv>(REQUESTS_PER_MINUTE, 60_000, (c) => c.var.owner.tokenId),
    bodyLimit({
      maxSize: MAX_BODY_BYTES,
      onError: () => fail(413, 'This call is too large. Send at most 100 KB at once, so split the notes over several calls.'),
    }),
    refuseLists,
  );
  routes.all('/', (c) => {
    const { tokenId, userId } = c.var.owner;
    return handler.fetch(c.req.raw, { authInfo: { token: tokenId, clientId: userId, scopes: [] } });
  });
  return routes;
}
