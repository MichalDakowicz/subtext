import { MediaTypeSchema, type TmdbSearchResponse, type TmdbTitleResponse } from '@subtext/shared';
import { Hono } from 'hono';
import { z } from 'zod';
import type { ServerConfig } from '../config.js';
import { readKey } from '../db/secrets.js';
import { fail, type AuthEnv } from '../http.js';
import type { TmdbClient } from '../services/tmdb.js';

const QuerySchema = z.string().trim().min(1).max(200);
const TitleParamsSchema = z.object({
  mediaType: MediaTypeSchema,
  tmdbId: z.string().regex(/^[1-9]\d{0,9}$/).transform(Number),
});

export function tmdbRoutes(config: ServerConfig, tmdb: TmdbClient) {
  const routes = new Hono<AuthEnv>();

  routes.get('/search', async (c) => {
    const query = QuerySchema.safeParse(c.req.query('query'));
    if (!query.success) {
      return fail(400, 'Search for 1 to 200 characters');
    }
    const { userId } = c.var.user;
    const key = await readKey(config, userId, 'tmdb');
    return c.json<TmdbSearchResponse>({ results: await tmdb.search(userId, key, query.data) });
  });

  routes.get('/titles/:mediaType/:tmdbId', async (c) => {
    const params = TitleParamsSchema.safeParse(c.req.param());
    if (!params.success) {
      return fail(404, 'Not found');
    }
    const { userId } = c.var.user;
    const key = await readKey(config, userId, 'tmdb');
    return c.json<TmdbTitleResponse>({ title: await tmdb.title(userId, key, params.data.mediaType, params.data.tmdbId) });
  });

  return routes;
}
