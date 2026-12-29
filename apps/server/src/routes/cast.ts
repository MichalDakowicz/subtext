import type { CastSyncResponse } from '@subtext/shared';
import { Hono } from 'hono';
import type { ServerConfig } from '../config.js';
import { createUserClient } from '../db/clients.js';
import { changeSpace } from '../db/content.js';
import { readKey } from '../db/secrets.js';
import { getSpace } from '../db/spaces.js';
import { fail, idParam, type AuthEnv } from '../http.js';
import { fetchCast, planSync } from '../services/cast.js';
import type { TmdbClient } from '../services/tmdb.js';

export function castRoutes(config: ServerConfig, tmdb: TmdbClient) {
  const routes = new Hono<AuthEnv>();

  routes.post('/:id/cast/sync', async (c) => {
    const { userId, accessToken } = c.var.user;
    const spaceId = idParam(c, 'id');
    const db = createUserClient(config, accessToken);
    const space = (await getSpace(db, spaceId)) ?? fail(404, 'Space not found');
    if (space.titles.every(({ tmdbId }) => tmdbId === null)) {
      return fail(409, 'No title of this space comes from the TMDB search, so TMDB has no cast for it.');
    }
    // Everything is there before anything changes: when TMDB fails half way, the cast stays as it was.
    const casts = await fetchCast(tmdb, userId, await readKey(config, userId, 'tmdb'), space.titles);
    const { entities } = await changeSpace(db, { userId, spaceId }, (before) => planSync(before, casts));
    const visible = entities.filter(({ kind, tmdbPersonId }) => kind === 'character' && tmdbPersonId !== null).length;
    return c.json<CastSyncResponse>({ visible });
  });

  return routes;
}
