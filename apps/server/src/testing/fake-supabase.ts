import { vi } from 'vitest';
import { loadConfig, type ServerConfig } from '../config.js';

export const USER_ID = '11111111-1111-4111-8111-111111111111';
export const OTHER_USER_ID = '22222222-2222-4222-8222-222222222222';
export const SIGNED_IN = { Authorization: 'Bearer good-token' };

const SUPABASE_URL = 'http://supabase.test';

export function testConfig(env: Record<string, string> = {}): ServerConfig {
  return loadConfig({
    SUPABASE_URL,
    SUPABASE_PUBLIC_URL: 'https://public.supabase.test',
    SUPABASE_ANON_KEY: 'anon-key',
    SUPABASE_SERVICE_ROLE_KEY: 'service-key',
    VAULT_MASTER_KEY: 'ab'.repeat(32),
    INVITE_CODE: 'let-me-in-please',
    WEB_DIST_DIR: '/does-not-exist',
    ...env,
  });
}

export interface SupabaseCall {
  /** For example `PATCH /rest/v1/spaces`. */
  readonly route: string;
  readonly query: URLSearchParams;
  readonly authorization: string | null;
  readonly body: unknown;
  readonly init: RequestInit;
}

type Answer = { status?: number; body?: unknown } | Error;

/**
 * Stands in for the network behind the real Supabase client. `good-token` belongs to USER_ID.
 * A route without an answer fails the request, so an unexpected call cannot go unnoticed.
 */
export function fakeSupabase(answers: Record<string, Answer> = {}): SupabaseCall[] {
  const calls: SupabaseCall[] = [];
  vi.stubGlobal('fetch', async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(input instanceof Request ? input.url : input);
    const route = `${init.method ?? 'GET'} ${url.pathname}`;
    const authorization = new Headers(init.headers).get('Authorization');
    if (route === 'GET /auth/v1/user' && !answers[route]) {
      return authorization === SIGNED_IN.Authorization
        ? Response.json({ id: USER_ID, email: 'me@example.com' })
        : Response.json({ code: 403, error_code: 'bad_jwt', msg: 'invalid JWT' }, { status: 403 });
    }
    calls.push({
      route,
      query: url.searchParams,
      authorization,
      body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined,
      init,
    });
    const answer = answers[route] ?? new Error(`no answer prepared for ${route}`);
    if (answer instanceof Error) {
      throw answer;
    }
    return Response.json(answer.body ?? null, { status: answer.status ?? 200 });
  });
  return calls;
}

export function jsonRequest(method: string, body: unknown, headers: Record<string, string> = SIGNED_IN) {
  return {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  };
}
