import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthConfigSchema } from '@subtext/shared';
import { createApp } from './app.js';
import { createScopedServiceClient, NotOwnedError } from './db/scoped-client.js';
import {
  fakeSupabase,
  jsonRequest,
  OTHER_USER_ID,
  SIGNED_IN,
  testConfig,
  USER_ID,
} from './testing/fake-supabase.js';

const CREATE_USER = 'POST /auth/v1/admin/users';
const NEW_USER = { email: 'new@example.com', password: 'long enough', inviteCode: 'let-me-in-please' };

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const register = (app: ReturnType<typeof createApp>, body: unknown, headers = {}) =>
  app.request('/api/auth/register', jsonRequest('POST', body, headers));

describe('GET /api/auth/config', () => {
  it('gives the browser the public address and never the service key', async () => {
    const res = await createApp(testConfig()).request('/api/auth/config');
    const text = await res.text();

    expect(AuthConfigSchema.parse(JSON.parse(text))).toEqual({
      registrationMode: 'invite',
      supabaseUrl: 'https://public.supabase.test',
      supabaseAnonKey: 'anon-key',
    });
    expect(text).not.toMatch(/service-key|let-me-in/);
  });
});

describe('POST /api/auth/register', () => {
  it.each([
    ['closed, even with the right code', { REGISTRATION_MODE: 'closed' }, NEW_USER, 403],
    ['wrong code', {}, { ...NEW_USER, inviteCode: 'let-me-in-pleasf' }, 403],
    ['no code', {}, { ...NEW_USER, inviteCode: undefined }, 403],
    ['short password', {}, { ...NEW_USER, password: '1234567' }, 400],
    ['no email address', {}, { ...NEW_USER, email: 'nobody' }, 400],
  ])('creates no account: %s', async (_case, env, body, status) => {
    const calls = fakeSupabase({ [CREATE_USER]: { body: { id: USER_ID } } });
    const res = await register(createApp(testConfig(env)), body);
    expect(res.status).toBe(status);
    expect(calls).toEqual([]);
  });

  it.each([
    ['invite', NEW_USER],
    ['open', { ...NEW_USER, inviteCode: undefined }],
  ])('creates a confirmed account with the service key: %s', async (mode, body) => {
    const calls = fakeSupabase({ [CREATE_USER]: { body: { id: USER_ID, email: NEW_USER.email } } });
    const res = await register(createApp(testConfig({ REGISTRATION_MODE: mode })), body);

    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ userId: USER_ID, email: NEW_USER.email });
    expect(calls).toMatchObject([
      {
        authorization: 'Bearer service-key',
        body: { email: NEW_USER.email, password: NEW_USER.password, email_confirm: true },
      },
    ]);
  });

  it.each([
    ['taken email', { status: 422, body: { error_code: 'email_exists', msg: 'registered' } }, 409],
    ['weak password', { status: 422, body: { error_code: 'weak_password', msg: 'weak' } }, 400],
    ['wrong service key', { status: 401, body: { msg: 'bad service-key' } }, 503],
    ['Supabase down', new TypeError('fetch failed'), 503],
  ])('turns the answer of Supabase into its own: %s', async (_case, answer, status) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    fakeSupabase({ [CREATE_USER]: answer });
    const res = await register(createApp(testConfig()), NEW_USER);
    expect(res.status).toBe(status);
    expect(await res.text()).not.toMatch(/service-key|fetch failed/);
  });

  it('stops guessing after 10 attempts, for this client only', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      fakeSupabase();
      const app = createApp(testConfig());
      const guess = async (ip: string, other = {}) =>
        (await register(app, { ...NEW_USER, inviteCode: 'guess' }, { 'CF-Connecting-IP': ip, ...other })).status;

      for (let i = 0; i < 10; i += 1) {
        expect(await guess('203.0.113.7')).toBe(403);
      }
      expect(await guess('203.0.113.7')).toBe(429);
      // A header the client can write itself changes nothing.
      expect(await guess('203.0.113.7', { 'X-Forwarded-For': '198.51.100.1' })).toBe(429);
      expect(await guess('203.0.113.8')).toBe(403);

      // All addresses of one IPv6 connection are one client, however they are written.
      for (let i = 0; i < 10; i += 1) {
        await guess(`2001:db8::${i + 1}`);
      }
      expect(await guess('2001:0db8:0:0:ffff::1')).toBe(429);
      expect(await guess('2001:db8:0:1::1')).toBe(403);

      vi.advanceTimersByTime(15 * 60_000);
      expect(await guess('203.0.113.7')).toBe(403);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('requireAuth', () => {
  it('answers 401 when the session was ended on another device', async () => {
    fakeSupabase({
      'GET /auth/v1/user': { status: 403, body: { error_code: 'session_not_found', msg: 'gone' } },
    });
    const res = await createApp(testConfig()).request('/api/spaces', { headers: SIGNED_IN });
    expect(res.status).toBe(401);
  });

  it.each([
    ['no header', {}],
    ['wrong token', { Authorization: 'Bearer bad-token' }],
    ['another scheme', { Authorization: 'Basic good-token' }],
    ['empty token', { Authorization: 'Bearer ' }],
  ])('answers 401: %s', async (_case, headers) => {
    fakeSupabase();
    const app = createApp(testConfig());
    for (const [method, path] of [
      ['GET', '/api/spaces'],
      ['DELETE', '/api/auth/account'],
    ] as const) {
      expect((await app.request(path, { method, headers })).status, path).toBe(401);
    }
  });

  it('does not sign people out while Supabase is down', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    for (const answer of [new TypeError('fetch failed'), { status: 502, body: {} }]) {
      fakeSupabase({ 'GET /auth/v1/user': answer });
      const res = await createApp(testConfig()).request('/api/spaces', { headers: SIGNED_IN });
      expect(res.status).toBe(503);
    }
  });
});

describe('DELETE /api/auth/account', () => {
  const LOOK_UP_USER = `GET /auth/v1/admin/users/${USER_ID}`;
  const DELETE_USER = `DELETE /auth/v1/admin/users/${USER_ID}`;
  const GONE = { status: 404, body: { error_code: 'user_not_found', msg: 'User not found' } };

  it('needs the word DELETE', async () => {
    const calls = fakeSupabase({ [DELETE_USER]: { body: {} } });
    const app = createApp(testConfig());
    for (const body of [{}, { confirmation: 'delete' }]) {
      expect((await app.request('/api/auth/account', jsonRequest('DELETE', body))).status).toBe(400);
    }
    expect((await app.request('/api/auth/account', { method: 'DELETE', headers: SIGNED_IN })).status).toBe(400);
    expect(calls).toEqual([]);
  });

  it.each([
    ['there', { [LOOK_UP_USER]: { body: { id: USER_ID } }, [DELETE_USER]: { body: {} } }],
    ['deleted by a second tab before', { [LOOK_UP_USER]: GONE }],
    ['deleted by a second tab meanwhile', { [LOOK_UP_USER]: { body: { id: USER_ID } }, [DELETE_USER]: GONE }],
  ])('deletes the user of the token, whatever the body says: %s', async (_case, answers) => {
    const calls = fakeSupabase(answers);
    const res = await createApp(testConfig()).request(
      '/api/auth/account',
      jsonRequest('DELETE', { confirmation: 'DELETE', userId: OTHER_USER_ID }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ deleted: true });
    // An account the token does not belong to has no answer prepared, so asking for it would fail.
    expect(calls.map((call) => call.route)).toEqual(Object.keys(answers));
  });
});

describe('createScopedServiceClient', () => {
  const ROW_ID = '33333333-3333-4333-8333-333333333333';

  it.each(['', 'me', '%', `${USER_ID} or true`, undefined as unknown as string])(
    'refuses a user id that is no UUID: %s',
    (userId) => {
      expect(() => createScopedServiceClient(testConfig(), userId)).toThrow('UUID');
    },
  );

  it('puts the user id into every query, also when the caller names another one', async () => {
    const row = { body: [{ id: ROW_ID }] };
    const calls = fakeSupabase({
      'GET /rest/v1/entities': row,
      'POST /rest/v1/entities': row,
      'PATCH /rest/v1/entities': row,
      'DELETE /rest/v1/entities': row,
    });
    const scoped = createScopedServiceClient(testConfig(), USER_ID);

    await scoped.select('entities').eq('space_id', ROW_ID);
    await scoped.insert('entities', [{ name: 'A', user_id: OTHER_USER_ID }]);
    await scoped.update('entities', ROW_ID, { name: 'B', user_id: OTHER_USER_ID });
    await scoped.upsert('entities', { name: 'C', user_id: OTHER_USER_ID }, 'dedup_key');
    await scoped.delete('entities', ROW_ID);

    const [read, insert, update, upsert, remove] = calls;
    for (const call of [read, update, remove]) {
      expect(call?.query.getAll('user_id'), call?.route).toEqual([`eq.${USER_ID}`]);
    }
    expect(insert?.body).toEqual([{ name: 'A', user_id: USER_ID }]);
    expect(upsert?.body).toEqual({ name: 'C', user_id: USER_ID });
    // Without the user in it, the row of somebody else could be the one that is changed.
    expect(upsert?.query.get('on_conflict')).toBe('user_id,dedup_key');
    expect(update?.body).toEqual({ name: 'B', user_id: USER_ID });
    expect(update?.query.get('id')).toBe(`eq.${ROW_ID}`);
    expect(remove?.query.get('id')).toBe(`eq.${ROW_ID}`);
  });

  it("reports a change of another user's row instead of passing it off as done", async () => {
    fakeSupabase({ 'PATCH /rest/v1/entities': { body: [] }, 'DELETE /rest/v1/entities': { body: [] } });
    const scoped = createScopedServiceClient(testConfig(), USER_ID);
    await expect(scoped.update('entities', ROW_ID, { name: 'B' })).rejects.toThrow(NotOwnedError);
    await expect(scoped.delete('entities', ROW_ID)).rejects.toThrow(NotOwnedError);
  });
});
