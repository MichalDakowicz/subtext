import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AddTitleResponseSchema,
  ListSpacesResponseSchema,
  SpaceResponseSchema,
  TitleResponseSchema,
} from '@subtext/shared';
import { createApp } from './app.js';
import { fakeSupabase, jsonRequest, SIGNED_IN, testConfig, USER_ID } from './testing/fake-supabase.js';

const SPACE_ID = '44444444-4444-4444-8444-444444444444';
const TITLE_ID = '55555555-5555-4555-8555-555555555555';
const SECOND_TITLE_ID = '66666666-6666-4666-8666-666666666666';
const NOW = '2026-12-29T10:00:00+00:00';

const titleRow = (id: string, watch_order: number) => ({
  id,
  space_id: SPACE_ID,
  user_id: USER_ID,
  tmdb_id: null,
  tvmaze_id: null,
  wikipedia_slug: null,
  media_type: 'tv',
  title: `Title ${watch_order}`,
  release_year: null,
  watch_order,
  total_seasons: 0,
  episode_counts: {},
  created_at: NOW,
  updated_at: NOW,
});
const progressRow = (title_id: string) => ({ title_id, status: 'not_started', season: 0, episode: 0 });
const spaceRow = {
  id: SPACE_ID,
  user_id: USER_ID,
  name: 'Arrakis',
  mode: 'prepare',
  created_at: NOW,
  updated_at: NOW,
  space_titles: [titleRow(SECOND_TITLE_ID, 1), titleRow(TITLE_ID, 0)],
  viewing_progress: [progressRow(TITLE_ID), progressRow(SECOND_TITLE_ID)],
};

const SPACE = `/api/spaces/${SPACE_ID}`;
const TITLE = `${SPACE}/titles/${TITLE_ID}`;

const request = (path: string, init: RequestInit = { headers: SIGNED_IN }) =>
  createApp(testConfig()).request(path, init);

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('spaces', () => {
  it('lists the newest first with titles in watch order, progress and visible counts', async () => {
    const calls = fakeSupabase({
      'GET /rest/v1/spaces': { body: [spaceRow, { ...spaceRow, id: TITLE_ID, space_titles: [] }] },
      'POST /rest/v1/rpc/visible_space_counts': {
        body: [{ space_id: SPACE_ID, entity_count: 7, cast_count: 3 }],
      },
    });
    const res = await request('/api/spaces');
    const { spaces } = ListSpacesResponseSchema.parse(await res.json());

    expect(spaces[0]?.titles.map((title) => title.id)).toEqual([TITLE_ID, SECOND_TITLE_ID]);
    expect(spaces[0]?.progress).toHaveLength(2);
    expect(spaces.map((space) => space.counts)).toEqual([
      { entities: 7, cast: 3 },
      { entities: 0, cast: 0 },
    ]);
    const list = calls.find((call) => call.route === 'GET /rest/v1/spaces');
    expect(list?.query.get('order')).toBe('updated_at.desc');
    // The service key here would show everybody's spaces.
    expect(calls.map((call) => call.authorization)).toEqual(['Bearer good-token', 'Bearer good-token']);
  });

  it('creates a space with all titles in one call, in the order they were sent', async () => {
    const calls = fakeSupabase({ 'POST /rest/v1/rpc/create_space': { body: spaceRow } });
    const res = await request(
      '/api/spaces',
      jsonRequest('POST', {
        name: '  Arrakis ',
        titles: [
          { title: 'Film', mediaType: 'movie', releaseYear: 2021, tmdbId: 438631 },
          { title: 'Series', mediaType: 'tv', totalSeasons: 2, episodeCounts: { 1: 6, 2: 6 } },
        ],
      }),
    );

    expect(res.status).toBe(201);
    const { space } = SpaceResponseSchema.parse(await res.json());
    expect(space.progress[0]).toEqual({ titleId: TITLE_ID, status: 'not_started', season: 0, episode: 0 });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.body).toEqual({
      p_name: 'Arrakis',
      p_titles: [
        { title: 'Film', media_type: 'movie', release_year: 2021, tmdb_id: 438631, watch_order: 0 },
        { title: 'Series', media_type: 'tv', total_seasons: 2, episode_counts: { 1: 6, 2: 6 }, watch_order: 1 },
      ],
    });
  });

  it.each([
    ['POST', '/api/spaces', { name: 'A', titles: [] }],
    ['POST', '/api/spaces', { name: '  ', titles: [{ title: 'A', mediaType: 'movie' }] }],
    ['POST', '/api/spaces', { name: 'A', titles: [{ title: 'A', mediaType: 'book' }] }],
    ['PATCH', SPACE, {}],
    ['PATCH', SPACE, { mode: 'binge' }],
    ['PATCH', SPACE, { user_id: USER_ID }],
    ['POST', `${SPACE}/titles`, { title: 'A', mediaType: 'tv', totalSeasons: 9999 }],
    ['POST', `${SPACE}/titles`, { title: 'A', mediaType: 'tv', tmdbId: 2 ** 31 }],
    ['PATCH', TITLE, {}],
    ['PATCH', TITLE, { title: 'A', mediaType: 'movie' }],
  ])('refuses %s %s %j without asking the database', async (method, path, body) => {
    const calls = fakeSupabase();
    expect((await request(path, jsonRequest(method, body))).status).toBe(400);
    expect(calls).toEqual([]);
  });

  it('renames a space and switches its mode', async () => {
    const calls = fakeSupabase({ 'PATCH /rest/v1/spaces': { body: [{ ...spaceRow, mode: 'debrief' }] } });
    const res = await request(SPACE, jsonRequest('PATCH', { mode: 'debrief' }));
    expect(SpaceResponseSchema.parse(await res.json()).space.mode).toBe('debrief');
    expect(calls[0]?.body).toEqual({ mode: 'debrief' });
    expect(calls[0]?.query.get('id')).toBe(`eq.${SPACE_ID}`);
  });

  it("answers 404 for a space that is gone, somebody else's, or no id at all", async () => {
    // What row-level security leaves of a row that is not theirs: nothing.
    fakeSupabase({
      'GET /rest/v1/spaces': { body: [] },
      'PATCH /rest/v1/spaces': { body: [] },
      'DELETE /rest/v1/spaces': { body: [] },
      'POST /rest/v1/rpc/add_space_title': { body: null },
      'PATCH /rest/v1/space_titles': { body: [] },
      'POST /rest/v1/rpc/delete_space_title': { body: 'not_found' },
    });
    const title = { title: 'A', mediaType: 'tv' };
    for (const [path, init] of [
      [SPACE, { headers: SIGNED_IN }],
      ['/api/spaces/nope', { headers: SIGNED_IN }],
      [SPACE, jsonRequest('PATCH', { name: 'B' })],
      [SPACE, { method: 'DELETE', headers: SIGNED_IN }],
      [`${SPACE}/titles`, jsonRequest('POST', title)],
      [TITLE, jsonRequest('PATCH', { title: 'B' })],
      [TITLE, { method: 'DELETE', headers: SIGNED_IN }],
    ] as const) {
      expect((await request(path, init)).status, `${JSON.stringify(init)} ${path}`).toBe(404);
    }
  });

  it('deletes a space', async () => {
    const calls = fakeSupabase({ 'DELETE /rest/v1/spaces': { body: [{ id: SPACE_ID }] } });
    const res = await request(SPACE, { method: 'DELETE', headers: SIGNED_IN });
    expect(await res.json()).toEqual({ deleted: true });
    expect(calls[0]?.query.get('id')).toBe(`eq.${SPACE_ID}`);
  });

  it.each([
    ['a value it refuses', { status: 400, body: { code: '22P05', message: 'secret detail' } }, 400],
    ['a missing function', { status: 404, body: { code: 'PGRST202', message: 'secret detail' } }, 500],
    ['no connection', new TypeError('secret detail'), 503],
  ])('keeps the words of the database to itself: %s', async (_case, answer, status) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    fakeSupabase({ 'POST /rest/v1/rpc/create_space': answer });
    const body = { name: 'A', titles: [{ title: 'A', mediaType: 'movie' }] };
    const res = await request('/api/spaces', jsonRequest('POST', body));
    expect(res.status).toBe(status);
    expect(await res.text()).not.toContain('secret detail');
  });
});

describe('titles', () => {
  it('adds a title that starts at not_started (0, 0), and leaves its place to the database', async () => {
    const calls = fakeSupabase({
      'POST /rest/v1/rpc/add_space_title': {
        body: { title: titleRow(TITLE_ID, 2), progress: progressRow(TITLE_ID) },
      },
    });
    const res = await request(`${SPACE}/titles`, jsonRequest('POST', { title: 'Sequel', mediaType: 'movie' }));
    expect(res.status).toBe(201);
    expect(AddTitleResponseSchema.parse(await res.json())).toMatchObject({
      title: { watchOrder: 2 },
      progress: { titleId: TITLE_ID, status: 'not_started', season: 0, episode: 0 },
    });
    expect(calls[0]?.body).toEqual({
      p_space_id: SPACE_ID,
      p_title: { title: 'Sequel', media_type: 'movie' },
    });
  });

  it('changes only the fields that were sent, only in this space, and can clear one', async () => {
    const calls = fakeSupabase({ 'PATCH /rest/v1/space_titles': { body: [titleRow(TITLE_ID, 3)] } });
    const res = await request(TITLE, jsonRequest('PATCH', { watchOrder: 3, wikipediaSlug: null }));
    expect(TitleResponseSchema.parse(await res.json()).title.watchOrder).toBe(3);
    expect(calls[0]?.body).toEqual({ watch_order: 3, wikipedia_slug: null });
    expect(calls[0]?.query.get('id')).toBe(`eq.${TITLE_ID}`);
    expect(calls[0]?.query.get('space_id')).toBe(`eq.${SPACE_ID}`);
  });

  it.each([
    ['last_title', 400],
    ['deleted', 200],
  ])('answers a delete with what the database decided: %s', async (result, status) => {
    fakeSupabase({ 'POST /rest/v1/rpc/delete_space_title': { body: result } });
    expect((await request(TITLE, { method: 'DELETE', headers: SIGNED_IN })).status).toBe(status);
  });
});
