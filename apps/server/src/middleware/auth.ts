import { isAuthSessionMissingError } from '@supabase/supabase-js';
import type { MiddlewareHandler } from 'hono';
import type { ServerConfig } from '../config.js';
import { createAnonClient } from '../db/clients.js';
import { fail, type AuthEnv, type AuthUser } from '../http.js';

/** Null when the token is wrong or expired. Throws when that could not be found out. */
export type TokenVerifier = (accessToken: string) => Promise<Omit<AuthUser, 'accessToken'> | null>;

export function createTokenVerifier(config: ServerConfig): TokenVerifier {
  return async (accessToken) => {
    const { data, error } = await createAnonClient(config).auth.getUser(accessToken);
    if (!error) {
      return { userId: data.user.id, email: data.user.email ?? '' };
    }
    // Only a clear no counts as one. A 401 while Supabase is down would sign everybody out.
    // A session that was ended elsewhere comes as its own error, with status 400.
    if (error.status === 401 || error.status === 403 || isAuthSessionMissingError(error)) {
      return null;
    }
    return fail(503, 'Could not check your sign-in. Try again in a moment.', error);
  };
}

export function requireAuth(verify: TokenVerifier): MiddlewareHandler<AuthEnv> {
  return async (c, next) => {
    const accessToken = /^Bearer ([^\s]+)$/i.exec(c.req.header('Authorization') ?? '')?.[1];
    const user = accessToken ? await verify(accessToken) : null;
    if (!accessToken || !user) {
      return fail(401, 'Sign in to continue');
    }
    c.set('user', { ...user, accessToken });
    await next();
  };
}
