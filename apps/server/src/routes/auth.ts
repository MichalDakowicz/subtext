import { createHash, timingSafeEqual } from 'node:crypto';
import {
  DeleteAccountRequestSchema,
  RegisterRequestSchema,
  type AuthConfig,
  type DeletedResponse,
  type RegisterResponse,
} from '@subtext/shared';
import { Hono } from 'hono';
import type { ServerConfig } from '../config.js';
import { createServiceClient } from '../db/clients.js';
import { createScopedServiceClient } from '../db/scoped-client.js';
import { fail, readBody, type AuthEnv } from '../http.js';
import { rateLimit } from '../middleware/rate-limit.js';

const REGISTER_ATTEMPTS = 10;
const REGISTER_WINDOW_MS = 15 * 60_000;

/** An empty INVITE_CODE lets nobody in. */
function isInviteValid(given: string | undefined, expected: string): boolean {
  if (!given || !expected) {
    return false;
  }
  // Hashed first, because timingSafeEqual needs equal lengths and the length must not show either.
  const digest = (value: string) => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(given), digest(expected));
}

export function publicAuthRoutes(config: ServerConfig) {
  const routes = new Hono();

  routes.get('/config', (c) =>
    c.json<AuthConfig>({
      registrationMode: config.registrationMode,
      supabaseUrl: config.supabasePublicUrl,
      supabaseAnonKey: config.supabaseAnonKey,
    }),
  );

  routes.post('/register', rateLimit(REGISTER_ATTEMPTS, REGISTER_WINDOW_MS), async (c) => {
    if (config.registrationMode === 'closed') {
      return fail(403, 'Registration is closed');
    }
    const { email, password, inviteCode } = await readBody(c, RegisterRequestSchema);
    if (config.registrationMode === 'invite' && !isInviteValid(inviteCode, config.inviteCode)) {
      return fail(403, 'This invite code is not valid');
    }

    const { data, error } = await createServiceClient(config).auth.admin.createUser({
      email,
      password,
      email_confirm: true,
    });
    if (!error) {
      return c.json<RegisterResponse>({ userId: data.user.id, email: data.user.email ?? email }, 201);
    }
    if (error.code === 'email_exists' || error.code === 'user_already_exists') {
      return fail(409, 'An account with this email already exists');
    }
    if (error.status === 400 || error.status === 422) {
      return fail(400, 'This email or password was not accepted. Try a different one.');
    }
    return fail(503, 'Could not create the account. Try again in a moment.', error);
  });

  return routes;
}

export function accountRoutes(config: ServerConfig) {
  const routes = new Hono<AuthEnv>();

  routes.delete('/account', async (c) => {
    await readBody(c, DeleteAccountRequestSchema);
    await createScopedServiceClient(config, c.var.user.userId).deleteAccount();
    return c.json<DeletedResponse>({ deleted: true });
  });

  return routes;
}
