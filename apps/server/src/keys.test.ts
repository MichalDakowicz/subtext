import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  KeyResponseSchema,
  ListKeysResponseSchema,
  TmdbSearchResponseSchema,
  TmdbTitleResponseSchema,
  type ProviderId,
} from '@subtext/shared';
import { createApp } from './app.js';
import { openSecret, sealSecret } from './services/vault.js';
import { fakeSupabase, jsonRequest, OTHER_USER_ID, SIGNED_IN, testConfig, USER_ID } from './testing/fake-supabase.js';

const V3_KEY = 'c0ffee00'.repeat(4);
const TOKEN = `eyJ${'a'.repeat(9)}.payload.signature`;
const KEYS = '/api/settings/keys';
const SEARCH = '/api/tmdb/search?query=dune';
const ROW_ID = '33333333-3333-4333-8333-333333333333';
const { vaultMasterKey } = testConfig();

const row = (key: string, over: object = {}, userId = USER_ID, provider: ProviderId = 'tmdb') => ({
  id: ROW_ID,
  user_id: userId,
  provider,
  ...sealSecret(vaultMasterKey, { userId, provider }, key),
  key_hint: key.slice(-4),
  default_model: null,
  is_active: false,
  ...over,
});
const stored = (key: string) => ({ 'GET /rest/v1/user_secrets': { body: [row(key)] } });

const get = { headers: SIGNED_IN };
const post = { method: 'POST', headers: SIGNED_IN };
const request = (path: string, init: RequestInit = get) => createApp(testConfig()).request(path, init);

let log: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  log = vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('keys', () => {
  it('lists every provider with the last four characters at most', async () => {
    const calls = fakeSupabase(stored(V3_KEY));
    const { keys } = ListKeysResponseSchema.parse(await (await request(KEYS)).json());

    expect(keys.map((key) => [key.provider, key.configured, key.keyHint])).toEqual([
      ['anthropic', false, null],
      ['openai', false, null],
      ['google', false, null],
      ['tmdb', true, 'ee00'],
    ]);
    expect(calls[0]?.query.get('user_id')).toBe(`eq.${USER_ID}`);
  });

  it.each([
    ['another master key', row(V3_KEY, sealSecret(Buffer.alloc(32, 1), { userId: USER_ID, provider: 'tmdb' }, V3_KEY))],
    ["another user's row", row(V3_KEY, {}, OTHER_USER_ID)],
  ])('asks for the key again when it does not open: %s', async (_case, unreadable) => {
    fakeSupabase({ 'GET /rest/v1/user_secrets': { body: [unreadable] } });
    const { keys } = ListKeysResponseSchema.parse(await (await request(KEYS)).json());
    expect(keys.at(-1)).toMatchObject({ provider: 'tmdb', configured: false, unreadable: true });

    const search = await request(SEARCH);
    expect(search.status).toBe(409);
    expect(await search.text()).toContain('Enter it again');
  });

  it('saves only the encrypted key, on top of the one before', async () => {
    const calls = fakeSupabase({ ...stored(TOKEN), 'POST /rest/v1/user_secrets': { status: 201, body: [row(TOKEN)] } });
    const res = await request(`${KEYS}/tmdb`, jsonRequest('PUT', { key: ` ${TOKEN}\n` }));

    expect(KeyResponseSchema.parse(await res.json()).key).toMatchObject({ configured: true, keyHint: 'ture' });
    const upsert = calls.find((call) => call.route.startsWith('POST'))!;
    const saved = upsert.body as ReturnType<typeof row>;
    expect(JSON.stringify(saved)).not.toContain(TOKEN);
    expect(openSecret(vaultMasterKey, { userId: USER_ID, provider: 'tmdb' }, saved)).toBe(TOKEN);
    // Without this a second save fails on the unique key. Model and active are not sent, so they stay.
    expect(upsert.query.get('on_conflict')).toBe('user_id,provider');
    expect(saved.key_hint).toBe('ture');
    expect(Object.keys(saved).sort()).toEqual(['auth_tag', 'ciphertext', 'iv', 'key_hint', 'provider', 'user_id']);
  });

  it.each([
    ['tmdb', 'not-a-tmdb-key-at-all', 400],
    ['openai', 'tiny-key', 400],
    ['openai', 'line one of it\nline two of it', 400],
    ['netflix', V3_KEY, 404],
  ])('refuses to save for %s: %j', async (provider, key, status) => {
    const calls = fakeSupabase();
    const res = await request(`${KEYS}/${provider}`, jsonRequest('PUT', { key }));
    expect(res.status).toBe(status);
    expect(await res.text()).not.toContain(key);
    expect(calls).toEqual([]);
  });

  it.each([
    ['there', [row(V3_KEY)], [{ id: ROW_ID }]],
    ['gone', [], []],
    ['removed by a second tab meanwhile', [row(V3_KEY)], []],
  ])('removes a key: %s', async (_case, found, removed) => {
    const calls = fakeSupabase({
      'GET /rest/v1/user_secrets': { body: [row(V3_KEY, { id: 'another-row', provider: 'openai', is_active: true }), ...found] },
      'DELETE /rest/v1/user_secrets': { body: removed },
    });
    const res = await request(`${KEYS}/tmdb`, { method: 'DELETE', headers: SIGNED_IN });
    expect(await res.json()).toEqual({ deleted: true });
    // Not the first key of any provider.
    const deleted = calls.filter((call) => call.route.startsWith('DELETE')).map((call) => call.query.get('id'));
    expect(deleted).toEqual(found.map(({ id }) => `eq.${id}`));
  });

  it.each([
    ['refused', { status: 500, body: { code: '42P01', message: 'no such table', details: 'the whole row' } }, 500],
    ['away', { status: 503, body: { code: 'PGRST000', message: 'no connection', details: 'the whole row' } }, 503],
  ])('logs code and status of a database error, never its own words: %s', async (_case, answer, status) => {
    fakeSupabase({ 'GET /rest/v1/user_secrets': answer, 'GET /rest/v1/spaces': answer, 'POST /rest/v1/rpc/visible_space_counts': answer });
    for (const path of [KEYS, '/api/spaces']) {
      log.mockClear();
      const res = await request(path);
      expect(res.status, path).toBe(status);
      const line = String(log.mock.calls[0]?.[0]);
      expect(JSON.parse(line).code, path).toBe(answer.body.code);
      expect(JSON.parse(line).dbStatus, path).toBe(answer.status);
      expect(line, path).not.toContain(answer.body.message);
      expect(line + (await res.text()), path).not.toContain(answer.body.details);
    }
  });
});

describe('TMDB', () => {
  it('sends a v3 key as parameter and an access token as header, only to TMDB and not for ever', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    for (const [key, parameter, header] of [
      [V3_KEY, V3_KEY, null],
      [TOKEN, null, `Bearer ${TOKEN}`],
    ] as const) {
      const calls = fakeSupabase({ ...stored(key), 'GET /3/authentication': { body: { success: true } } });
      expect((await request(`${KEYS}/tmdb/test`, post)).status).toBe(200);
      const call = calls.find(({ route }) => route === 'GET /3/authentication');
      expect([call?.query.get('api_key'), call?.authorization]).toEqual([parameter, header]);
      // The key would go along to wherever a redirect points.
      expect(call?.init.redirect).toBe('manual');
      // The web app gives up after 20 seconds.
      const limit = timeout.mock.results.findIndex(({ value }) => value === call?.init.signal);
      expect(timeout.mock.calls[limit]?.[0]).toBeLessThan(20_000);
      expect(calls[0]?.query.get('provider')).toBe('eq.tmdb');
    }
  });

  it('finds films and series, not people, and copes with missing dates', async () => {
    fakeSupabase({
      ...stored(V3_KEY),
      'GET /3/search/multi': {
        body: {
          results: [
            { id: 438631, media_type: 'movie', title: 'Dune', release_date: '2021-09-15' },
            { id: 90228, media_type: 'tv', name: 'Dune: Prophecy', first_air_date: '' },
            { id: 5, media_type: 'person', name: 'June Dune' },
            { id: 6, media_type: 'movie', title: '', release_date: '2020-01-01' },
          ],
        },
      },
    });
    const { results } = TmdbSearchResponseSchema.parse(await (await request(SEARCH)).json());
    expect(results).toEqual([
      { tmdbId: 438631, mediaType: 'movie', title: 'Dune', releaseYear: 2021 },
      { tmdbId: 90228, mediaType: 'tv', title: 'Dune: Prophecy', releaseYear: null },
    ]);
  });

  it('leaves out specials and announced seasons, so the progress marker cannot reach them', async () => {
    const season = (season_number: number, episode_count: number) => ({ season_number, episode_count });
    fakeSupabase({
      ...stored(V3_KEY),
      'GET /3/tv/95396': {
        body: {
          id: 95396,
          name: 'Severance',
          first_air_date: '2022-02-17',
          seasons: [season(0, 12), season(1, 9), season(2, 10), season(3, 0)],
        },
      },
    });
    const { title } = TmdbTitleResponseSchema.parse(await (await request('/api/tmdb/titles/tv/95396')).json());
    expect(title).toMatchObject({ releaseYear: 2022, totalSeasons: 2, episodeCounts: { 1: 9, 2: 10 } });
  });

  it('asks TMDB once for the same thing, and keeps users, films and series apart', async () => {
    const answers = {
      ...stored(V3_KEY),
      'GET /3/movie/1': { body: { id: 1, title: 'Film', name: 'x' } },
      'GET /3/tv/1': { body: { id: 1, title: 'x', name: 'Series' } },
    };
    const calls = fakeSupabase(answers);
    let userId = USER_ID;
    const app = createApp(testConfig(), async () => ({ userId, email: '' }));
    const nameOf = async (mediaType: string) => {
      const res = await app.request(`/api/tmdb/titles/${mediaType}/1`, get);
      return TmdbTitleResponseSchema.parse(await res.json()).title.title;
    };

    expect([await nameOf('movie'), await nameOf('movie'), await nameOf('tv')]).toEqual(['Film', 'Film', 'Series']);
    expect(calls.filter(({ route }) => route.startsWith('GET /3/'))).toHaveLength(2);

    userId = OTHER_USER_ID;
    answers['GET /rest/v1/user_secrets'] = { body: [row(V3_KEY, {}, OTHER_USER_ID)] };
    answers['GET /3/movie/1'] = { body: { id: 1, title: 'What the other key gets', name: 'x' } };
    expect(await nameOf('movie')).toBe('What the other key gets');
  });

  it.each(['1%2F..%2Faccount', '1%3Fx=1', '0', '-1', '1e3'])('asks TMDB for no title but a number: %s', async (id) => {
    const calls = fakeSupabase(stored(V3_KEY));
    expect((await request(`/api/tmdb/titles/movie/${id}`)).status).toBe(404);
    expect(calls).toEqual([]);
  });

  // 409 and not 401 for a refused key: the web app signs out on a 401.
  it.each([
    ['a refused key', { status: 401, body: { status_code: 7 } }, 409, 'does not accept this key'],
    ['too many requests', { status: 429, body: { status_code: 25 } }, 429, 'Wait a few seconds'],
    ['an outage', { status: 502, body: {} }, 503, 'does not answer'],
    ['a redirect', { status: 302, body: {} }, 503, 'does not answer'],
    ['another answer than documented', { body: { maintenance: true } }, 503, 'does not answer'],
    ['no connection', new TypeError(`fetch failed: https://api.themoviedb.org/3?api_key=${V3_KEY} ${TOKEN}`), 503, 'does not answer'],
  ])('says what went wrong and keeps the key to itself: %s', async (_case, answer, status, message) => {
    for (const key of [V3_KEY, TOKEN]) {
      fakeSupabase({
        ...stored(key),
        'POST /rest/v1/user_secrets': { status: 500, body: { code: 'XX000', message: 'broken', details: key } },
        'GET /3/search/multi': answer,
        'GET /3/movie/1': answer,
        'GET /3/authentication': answer,
      });
      const failed = [await request(SEARCH), await request('/api/tmdb/titles/movie/1')];
      const others = [
        await request(KEYS),
        await request(`${KEYS}/tmdb/test`, post),
        await request(`${KEYS}/tmdb`, jsonRequest('PUT', { key })),
      ];
      const texts = await Promise.all([...failed, ...others].map((res) => res.text()));

      expect(failed.map((res) => res.status)).toEqual([status, status]);
      expect(texts[0]).toContain(message);
      const seen = [...texts, ...log.mock.calls.flat().map(String)].join('\n');
      expect(seen).not.toContain(key);
    }
  });
});
