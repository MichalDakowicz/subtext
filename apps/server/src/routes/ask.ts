import { AskRequestSchema, type AskResponse, type AskStoppedResponse } from '@subtext/shared';
import { Hono, type Context } from 'hono';
import type { ServerConfig } from '../config.js';
import { createUserClient } from '../db/clients.js';
import { loadSpaceForTools } from '../db/content.js';
import { getSpace } from '../db/spaces.js';
import { fail, idParam, readBody, type AuthEnv } from '../http.js';
import { askGraph, stopAsking } from '../services/ask/index.js';

export function askRoutes(config: ServerConfig) {
  const routes = new Hono<AuthEnv>();
  const refOf = (c: Context<AuthEnv>) => ({ userId: c.var.user.userId, spaceId: idParam(c, 'id') });

  routes.post('/:id/ask', async (c) => {
    const ref = refOf(c);
    // Read as the user, and before the body: for anybody else's space this is where it ends.
    const seen = await loadSpaceForTools(createUserClient(config, c.var.user.accessToken), ref);
    const request = await readBody(c, AskRequestSchema);
    return c.json<AskResponse>({ answer: await askGraph(config, ref, seen, request, c.req.raw.signal) });
  });

  routes.post('/:id/ask/stop', async (c) => {
    const ref = refOf(c);
    if (!(await getSpace(createUserClient(config, c.var.user.accessToken), ref.spaceId))) {
      return fail(404, 'Space not found');
    }
    await stopAsking(ref);
    return c.json<AskStoppedResponse>({ stopped: true });
  });

  return routes;
}
