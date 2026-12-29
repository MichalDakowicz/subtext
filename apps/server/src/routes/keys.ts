import {
  AiProviderIdSchema,
  ProviderIdSchema,
  SaveKeyRequestSchema,
  UpdateAiKeyRequestSchema,
  type DeletedResponse,
  type KeyResponse,
  type ListKeysResponse,
  type TestKeyResponse,
} from '@subtext/shared';
import { Hono, type Context } from 'hono';
import type { ServerConfig } from '../config.js';
import { listKeys, readAiAccess, readKey, removeKey, saveKey, updateAiKey } from '../db/secrets.js';
import { fail, readBody, type AuthEnv } from '../http.js';
import { testAiKey } from '../services/ai/index.js';
import { isTmdbKey, type TmdbClient } from '../services/tmdb.js';

function providerParam(c: Context<AuthEnv>) {
  const parsed = ProviderIdSchema.safeParse(c.req.param('provider'));
  return parsed.success ? parsed.data : fail(404, 'Not found');
}

export function keyRoutes(config: ServerConfig, tmdb: TmdbClient) {
  const routes = new Hono<AuthEnv>();

  routes.get('/', async (c) => c.json<ListKeysResponse>({ keys: await listKeys(config, c.var.user.userId) }));

  routes.put('/:provider', async (c) => {
    const provider = providerParam(c);
    const { key, model } = await readBody(c, SaveKeyRequestSchema);
    if (provider === 'tmdb' && !isTmdbKey(key)) {
      return fail(400, 'This is neither a TMDB API key (32 characters) nor a read access token (starts with eyJ)');
    }
    if (provider === 'tmdb' && model) {
      return fail(400, 'TMDB has no models');
    }
    return c.json<KeyResponse>({ key: await saveKey(config, c.var.user.userId, provider, key, model) });
  });

  routes.patch('/:provider', async (c) => {
    const provider = AiProviderIdSchema.safeParse(c.req.param('provider'));
    if (!provider.success) {
      return fail(404, 'Not found');
    }
    const change = await readBody(c, UpdateAiKeyRequestSchema);
    return c.json<KeyResponse>({ key: await updateAiKey(config, c.var.user.userId, provider.data, change) });
  });

  routes.delete('/:provider', async (c) => {
    await removeKey(config, c.var.user.userId, providerParam(c));
    return c.json<DeletedResponse>({ deleted: true });
  });

  routes.post('/:provider/test', async (c) => {
    const provider = providerParam(c);
    const { userId } = c.var.user;
    if (provider === 'tmdb') {
      await tmdb.testKey(await readKey(config, userId, provider));
    } else {
      await testAiKey(await readAiAccess(config, userId, provider), c.req.raw.signal);
    }
    return c.json<TestKeyResponse>({ ok: true });
  });

  return routes;
}
