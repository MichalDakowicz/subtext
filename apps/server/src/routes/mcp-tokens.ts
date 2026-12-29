import {
  CreateMcpTokenRequestSchema,
  type CreateMcpTokenResponse,
  type DeletedResponse,
  type ListMcpTokensResponse,
} from '@subtext/shared';
import { Hono } from 'hono';
import type { ServerConfig } from '../config.js';
import { createToken, listTokens, revokeToken } from '../db/mcp-tokens.js';
import { idParam, readBody, type AuthEnv } from '../http.js';

export function mcpTokenRoutes(config: ServerConfig) {
  const routes = new Hono<AuthEnv>();

  routes.get('/', async (c) =>
    c.json<ListMcpTokensResponse>({ tokens: await listTokens(config, c.var.user.userId) }),
  );

  routes.post('/', async (c) => {
    const { label } = await readBody(c, CreateMcpTokenRequestSchema);
    const created = await createToken(config, c.var.user.userId, label);
    c.header('Cache-Control', 'no-store');
    return c.json<CreateMcpTokenResponse>(created, 201);
  });

  routes.delete('/:id', async (c) => {
    await revokeToken(config, c.var.user.userId, idParam(c, 'id'));
    return c.json<DeletedResponse>({ deleted: true });
  });

  return routes;
}
