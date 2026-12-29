import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { type AiProviderId, type KeyStatus } from '@subtext/shared';
import { readAiAccess } from './db/secrets.js';
import { AI_ANSWERS, serveAi } from './testing/fake-ai.js';
import { OTHER_USER_ID, testConfig, USER_ID } from './testing/fake-supabase.js';
import { send, serveSupabase } from './testing/live-supabase.js';
import { createTestDb } from './testing/test-db.js';

const KEYS = '/api/settings/keys';
const keyOf = (provider: AiProviderId, userId = USER_ID) => `sk-${provider}-of-${userId}`;

let db: PGlite;
beforeAll(async () => {
  db = await createTestDb([USER_ID, OTHER_USER_ID]);
});
afterAll(() => db.close());
beforeEach(async () => {
  await db.query('delete from public.user_secrets');
  serveSupabase(db);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const save = (provider: AiProviderId, model?: string, userId = USER_ID) =>
  send(userId, 'PUT', `${KEYS}/${provider}`, { key: keyOf(provider, userId), model });
const choose = (provider: AiProviderId) => send(USER_ID, 'PATCH', `${KEYS}/${provider}`, { isActive: true });
const remove = (provider: AiProviderId) => send(USER_ID, 'DELETE', `${KEYS}/${provider}`);
const list = async (): Promise<KeyStatus[]> => (await send(USER_ID, 'GET', KEYS)).json().keys;

/** What Settings shows as the default, what is asked, and what the database has. They have to be the same. */
async function defaults() {
  const shown = (await list()).filter((key) => key.isActive).map((key) => key.provider);
  const asked = await readAiAccess(testConfig(), USER_ID).then(
    ({ provider, key }) => [provider, key === keyOf(provider)],
    (error: { status: number }) => error.status,
  );
  const flagged = await db.query<{ provider: string }>('select provider from public.user_secrets where is_active');
  return { shown, asked, flagged: flagged.rows.map((row) => row.provider) };
}
const isDefault = (provider: AiProviderId) => ({ shown: [provider], asked: [provider, true], flagged: [provider] });

describe('the default provider', () => {
  it('is the first saved key, until another is chosen or it is removed', async () => {
    await send(USER_ID, 'PUT', `${KEYS}/tmdb`, { key: 'c0ffee00'.repeat(4) });
    expect(await defaults()).toEqual({ shown: [], asked: 409, flagged: [] });
    await save('google');
    expect(await defaults()).toEqual(isDefault('google'));
    await save('anthropic');
    await save('openai');
    expect(await defaults()).toEqual(isDefault('google'));

    expect((await choose('openai')).json().key).toMatchObject({ provider: 'openai', isActive: true });
    await save('google');
    expect(await defaults()).toEqual(isDefault('openai'));

    await remove('openai');
    expect(await defaults()).toEqual(isDefault('anthropic'));
    await remove('google');
    expect(await defaults()).toEqual(isDefault('anthropic'));
    await remove('anthropic');
    expect(await defaults()).toEqual({ shown: [], asked: 409, flagged: [] });
    expect((await choose('openai')).status).toBe(409);
  });

  it('leaves the default of other users alone', async () => {
    await save('google', undefined, OTHER_USER_ID);
    await save('anthropic', undefined, OTHER_USER_ID);
    await save('google');
    await save('openai');
    expect((await choose('openai')).status).toBe(200);
    expect((await readAiAccess(testConfig(), OTHER_USER_ID)).provider).toBe('google');
  });

  it('ends as one, the later one, when two are chosen at once', async () => {
    await save('google');
    await save('anthropic');
    await save('openai');
    // The second choice runs completely between the two statements of the first.
    const real = globalThis.fetch;
    let first = true;
    vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
      const answer = await real(input, init);
      if (init?.method === 'PATCH' && first) {
        first = false;
        expect((await choose('openai')).status).toBe(200);
      }
      return answer;
    });
    expect((await choose('anthropic')).status).toBe(200);
    expect(await defaults()).toEqual(isDefault('openai'));
  });
});

describe('the model', () => {
  it('stays when the key is replaced, and changes without the key', async () => {
    await save('anthropic', 'own-model-1.5');
    expect((await save('anthropic')).json().key.defaultModel).toBe('own-model-1.5');
    expect((await send(USER_ID, 'PATCH', `${KEYS}/anthropic`, { model: 'claude-haiku-5-5' })).status).toBe(200);
    expect(await readAiAccess(testConfig(), USER_ID)).toEqual({
      provider: 'anthropic',
      key: keyOf('anthropic'),
      model: 'claude-haiku-5-5',
    });
  });

  it.each(['../files', 'a/b', 'a?b=c', 'a%2Fb', 'a#b', '..', 'a:b', ''])('cannot change the address that is called: %j', async (model) => {
    await save('google', 'own-model');
    expect((await save('google', model)).status).toBe(400);
    expect((await send(USER_ID, 'PATCH', `${KEYS}/google`, { model })).status).toBe(400);
    expect((await readAiAccess(testConfig(), USER_ID)).model).toBe('own-model');
  });
});

describe('Test connection', () => {
  const test = (provider: AiProviderId, userId = USER_ID) => send(userId, 'POST', `${KEYS}/${provider}/test`);

  it("asks with this user's key and model, never with another user's", async () => {
    await save('anthropic', 'model-of-the-other', OTHER_USER_ID);
    const none = serveAi([]);
    expect((await test('anthropic')).status).toBe(409);
    await expect(readAiAccess(testConfig(), USER_ID)).rejects.toMatchObject({ status: 409 });
    expect(none).toEqual([]);

    // Not the default: the test is of the row, not of what is asked.
    await save('google', 'default-model');
    await save('anthropic', 'my-model');
    const calls = serveAi([Response.json({ id: 'my-model' })]);
    expect((await test('anthropic')).json()).toEqual({ ok: true });
    expect(calls[0]!.url.pathname).toBe('/v1/models/my-model');
    expect([...calls[0]!.headers.values()].join()).toContain(keyOf('anthropic'));
  });

  // 409 and not 401 for a refused key: the web app signs out on a 401.
  it.each([
    ['a refused key', () => AI_ANSWERS.openai.wrongKey(keyOf('openai')), 409, 'OpenAI does not accept this key'],
    ['an unknown model', () => Response.json({ error: { code: 'model_not_found' } }, { status: 404 }), 409, 'does not have this model'],
    ['no credit', () => Response.json({ error: { code: 'insufficient_quota' } }, { status: 429 }), 409, 'no credit left'],
    ['an outage', () => new Response('<html>', { status: 502 }), 503, 'does not answer'],
  ])('says what is wrong in our words: %s', async (_case, answer, status, message) => {
    await save('openai');
    serveAi([answer()]);
    const res = await test('openai');
    expect(res.status).toBe(status);
    expect(res.text).toContain(message);
    expect(res.text).not.toContain(keyOf('openai'));
  });
});
