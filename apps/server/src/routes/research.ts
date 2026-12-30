import { StartResearchRequestSchema, type ResearchPlanResponse, type ResearchResponse } from '@subtext/shared';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import type { ServerConfig } from '../config.js';
import { createUserClient } from '../db/clients.js';
import { getSpace } from '../db/spaces.js';
import { fail, idParam, readBody, type AuthEnv } from '../http.js';
import { createResearch } from '../services/research/index.js';
import { createSources } from '../services/sources/index.js';

export function researchRoutes(config: ServerConfig) {
  const routes = new Hono<AuthEnv>();
  // Without the name of the site: it would tell Wikipedia and TVmaze whose server this is.
  const research = createResearch(config, createSources({ publicHost: '' }));
  /** Read as the user, so for anybody else's space this is where it ends. */
  const spaceOf = async (c: Context<AuthEnv>) =>
    (await getSpace(createUserClient(config, c.var.user.accessToken), idParam(c, 'id'))) ?? fail(404, 'Space not found');

  routes.get('/:id/research', async (c) => {
    const { id } = await spaceOf(c);
    return c.json<ResearchResponse>({ run: await research.last(c.var.user.userId, id) });
  });

  routes.get('/:id/research/plan', async (c) => {
    const space = await spaceOf(c);
    const titleId = z.uuid().safeParse(c.req.query('titleId'));
    return titleId.success
      ? c.json<ResearchPlanResponse>({ plan: await research.plan(c.var.user.userId, space, titleId.data) })
      : fail(404, 'Title not found');
  });

  routes.post('/:id/research', async (c) => {
    // First whose space it is: a wrong body gets no other answer in somebody else's.
    const space = await spaceOf(c);
    const request = await readBody(c, StartResearchRequestSchema);
    return c.json<ResearchResponse>({ run: await research.start(c.var.user.userId, space, request) }, 202);
  });

  routes.post('/:id/research/stop', async (c) => {
    const { id } = await spaceOf(c);
    return c.json<ResearchResponse>({ run: await research.stop(c.var.user.userId, id) });
  });

  return routes;
}
