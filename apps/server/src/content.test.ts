import { randomUUID } from 'node:crypto';
import {
  EntityResponseSchema,
  SpaceEventSchema,
  type ApiError,
  type GraphResponse,
  type SpaceDetail,
  type TimelineResponse,
} from '@subtext/shared';
import type { PGlite } from '@electric-sql/pglite';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from './app.js';
import { AI_ANSWERS, serveAi } from './testing/fake-ai.js';
import { OTHER_USER_ID, testConfig, USER_ID } from './testing/fake-supabase.js';
import { insertRows, send, serveSupabase, signIn, spaceRoutes } from './testing/live-supabase.js';
import { createTestDb } from './testing/test-db.js';

let db: PGlite;
beforeAll(async () => {
  db = await createTestDb([USER_ID, OTHER_USER_ID]);
}, 30_000);
afterAll(() => db.close());
beforeEach(() => serveSupabase(db, undefined, { '/movie/7/credits': { cast: [] } }));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const call = (method: string, path: string, body?: unknown) => send(USER_ID, method, path, body);
const row = <T>(table: string, id: string) =>
  db.query<T>(`select * from public.${table} where id = $1`, [id]).then(({ rows }) => rows[0]);

/**
 * A series at S01 E02 and a film that was not watched.
 * Hero is known, Twist comes in S01 E09. Guest has the debut in the film, and is known through one fact of the series.
 */
async function createStory() {
  const created = await call('POST', '/api/spaces', {
    name: 'Space',
    titles: [
      { title: 'Series', mediaType: 'tv', totalSeasons: 2, episodeCounts: { 1: 9 } },
      { title: 'Film', mediaType: 'movie', tmdbId: 7 },
    ],
  });
  const space = created.json().space as SpaceDetail;
  const [series, film] = space.titles.map((title) => title.id) as [string, string];
  const base = `/api/spaces/${space.id}`;
  await call('PUT', `${base}/titles/${series}/progress`, { status: 'in_progress', season: 1, episode: 2 });

  const row = () => ({ id: randomUUID(), space_id: space.id, user_id: USER_ID, dedup_key: randomUUID() });
  const entity = (name: string, title: string, season: number, episode: number) => ({
    ...row(), name, kind: 'character', lane: 'characters', subtitle: `${name} subtitle`, department: `${name} department`,
    debut_title_id: title, debut_season: season, debut_episode: episode,
  });
  const at = (episode: number) => ({ source_title_id: series, source_season: 1, source_episode: episode });
  const hero = entity('Hero', series, 1, 1);
  const twist = entity('Twist', series, 1, 9);
  const guest = entity('Guest', film, 1, 1);
  const place = entity('Place', series, 1, 1);
  await insertRows(db, 'entities', [hero, twist, guest, place]);
  const fact = (entity_id: string, episode: number, content: string) => ({
    ...row(), entity_id, layer: 'on_screen', confidence: 'confirmed', content, ...at(episode),
  });
  const heroFact = fact(hero.id, 1, 'Works late');
  const heroSecret = fact(hero.id, 9, 'Is the villain');
  await insertRows(db, 'entity_facts', [heroFact, heroSecret, fact(guest.id, 2, 'Calls once')]);
  const edge = (from: string, to: string, label: string, episode: number) => ({
    ...row(), from_entity_id: from, to_entity_id: to, label, confidence: 'confirmed', ...at(episode),
  });
  const known = edge(hero.id, place.id, 'works at', 1);
  const secretEdge = edge(twist.id, place.id, 'burns down', 1);
  await insertRows(db, 'edges', [known, secretEdge]);
  const beat = (title: string, episode: number, more: object = {}) => ({
    ...row(), title_id: series, season: 1, episode, title, summary: 'What happens', confidence: 'confirmed',
    chronology_index: episode, cause_beat_id: null, linked_entity_ids: [] as string[], ...more,
  });
  const secretBeat = beat('The fire', 9);
  await insertRows(db, 'timeline_beats', [secretBeat]);
  const firstBeat = beat('The call', 1, { cause_beat_id: secretBeat.id, linked_entity_ids: [hero.id, twist.id] });
  await insertRows(db, 'timeline_beats', [firstBeat]);
  return { base, spaceId: space.id, series, film, hero, twist, guest, place, heroFact, heroSecret, known, secretEdge, firstBeat, secretBeat };
}
type Story = Awaited<ReturnType<typeof createStory>>;

const newEntity = (title: string) => ({ kind: 'motif', name: 'Rain', debutTitleId: title, debutSeason: 1, debutEpisode: 1 });
const source = (title: string, episode = 1) => ({
  confidence: 'confirmed', sourceTitleId: title, sourceSeason: 1, sourceEpisode: episode,
});
const newFact = (title: string) => ({ layer: 'subtext', content: 'It rains', ...source(title) });
const newBeat = (title: string) => ({
  titleId: title, season: 1, episode: 1, title: 'Beat', summary: 'Something', confidence: 'confirmed',
});

/** Every route of a space with a request that works, on visible records. A new route has to be added here. */
const REQUESTS: Record<string, (story: Story) => [path: string, body?: unknown]> = {
  'GET /api/spaces/:id': () => [''],
  'PATCH /api/spaces/:id': () => ['', { name: 'Taken' }],
  'POST /api/spaces/:id/titles': () => ['/titles', { title: 'More', mediaType: 'tv' }],
  'PATCH /api/spaces/:id/titles/:titleId': (s) => [`/titles/${s.series}`, { title: 'Taken' }],
  'GET /api/spaces/:id/graph': () => ['/graph'],
  'GET /api/spaces/:id/timeline': () => ['/timeline'],
  'GET /api/spaces/:id/briefing': () => ['/briefing'],
  'GET /api/spaces/:id/cast': () => ['/cast'],
  'POST /api/spaces/:id/cast/sync': () => ['/cast/sync'],
  'GET /api/spaces/:id/research': () => ['/research'],
  'GET /api/spaces/:id/research/plan': (s) => [`/research/plan?titleId=${s.series}`],
  'POST /api/spaces/:id/research': (s) => [
    '/research',
    { titleId: s.series, mode: 'prepare', episodes: [{ season: 1, episode: 1 }, { season: 1, episode: 2 }], provider: 'anthropic', model: 'claude-sonnet-5-6' },
  ],
  'POST /api/spaces/:id/research/stop': () => ['/research/stop'],
  'POST /api/spaces/:id/ask': (s) => ['/ask', { question: 'Who works late?', entityId: s.hero.id }],
  'POST /api/spaces/:id/ask/stop': () => ['/ask/stop'],
  'GET /api/spaces/:id/version': () => ['/version'],
  'GET /api/spaces/:id/events': () => ['/events'],
  'PUT /api/spaces/:id/titles/:titleId/progress': (s) => [`/titles/${s.film}/progress`, { status: 'watched' }],
  'PUT /api/spaces/:id/positions': (s) => ['/positions', { positions: [{ entityId: s.hero.id, x: 1, y: 2 }] }],
  'POST /api/spaces/:id/entities': (s) => ['/entities', newEntity(s.series)],
  'GET /api/spaces/:id/entities/:entityId': (s) => [`/entities/${s.hero.id}`],
  'PATCH /api/spaces/:id/entities/:entityId': (s) => [`/entities/${s.hero.id}`, { name: 'Taken' }],
  'POST /api/spaces/:id/entities/:entityId/facts': (s) => [`/entities/${s.hero.id}/facts`, newFact(s.series)],
  'PATCH /api/spaces/:id/facts/:factId': (s) => [`/facts/${s.heroFact.id}`, { content: 'Taken' }],
  'DELETE /api/spaces/:id/facts/:factId': (s) => [`/facts/${s.heroFact.id}`],
  'POST /api/spaces/:id/edges': (s) => [
    '/edges', { fromEntityId: s.hero.id, toEntityId: s.guest.id, label: 'knows', ...source(s.series) },
  ],
  'PATCH /api/spaces/:id/edges/:edgeId': (s) => [`/edges/${s.known.id}`, { label: 'taken' }],
  'DELETE /api/spaces/:id/edges/:edgeId': (s) => [`/edges/${s.known.id}`],
  'POST /api/spaces/:id/beats': (s) => ['/beats', newBeat(s.series)],
  'PATCH /api/spaces/:id/beats/:beatId': (s) => [`/beats/${s.firstBeat.id}`, { title: 'Taken' }],
  'DELETE /api/spaces/:id/beats/:beatId': (s) => [`/beats/${s.firstBeat.id}`, {}],
  'DELETE /api/spaces/:id/entities/:entityId': (s) => [`/entities/${s.hero.id}`, { confirmHidden: true }],
  'DELETE /api/spaces/:id/titles/:titleId': (s) => [`/titles/${s.film}`],
  'DELETE /api/spaces/:id': () => [''],
};

const CONTENT = ['space_titles', 'viewing_progress', 'entities', 'entity_facts', 'edges', 'timeline_beats'];
const everythingIn = (spaceId: string) =>
  Promise.all(
    ['spaces', ...CONTENT].map(async (table) => {
      const column = table === 'spaces' ? 'id' : 'space_id';
      return (await db.query(`select * from public.${table} where ${column} = $1 order by id`, [spaceId])).rows;
    }),
  );

describe('who can reach what', () => {
  it("answers 404 on every route for somebody else's space, and changes nothing in it", async () => {
    expect(Object.keys(REQUESTS).sort()).toEqual(spaceRoutes());
    // One answer: for the owner. Nobody else's question gets that far.
    const questions = serveAi([AI_ANSWERS.anthropic.says([{ text: '{"statements":[],"complete":false}' }])]);

    const story = await createStory();
    const before = await everythingIn(story.spaceId);
    for (const [route, request] of Object.entries(REQUESTS)) {
      const [path, body] = request(story);
      const answer = await send(OTHER_USER_ID, route.split(' ')[0]!, story.base + path, body);
      expect(answer.status, `${route}: ${answer.text}`).toBe(404);
    }
    expect(await everythingIn(story.spaceId)).toEqual(before);
    expect(questions).toEqual([]);

    // The same requests work for the owner, so the 404 above were about the owner and nothing else.
    for (const [route, request] of Object.entries(REQUESTS)) {
      const own = await createStory();
      const [path, body] = request(own);
      const answer = await call(route.split(' ')[0]!, own.base + path, body);
      expect(answer.status, `${route}: ${answer.text}`).toBeLessThan(300);
    }
  }, 30_000);

  it('answers a hidden id exactly like one that does not exist, wherever an id goes', async () => {
    const story = await createStory();
    const { base, series } = story;
    const edgeTo = (id: string) => ({ fromEntityId: story.hero.id, toEntityId: id, label: 'knows', ...source(series) });
    const cases: [method: string, path: (id: string) => string, body: (id: string) => unknown, hidden: string][] = [
      ['GET', (id) => `/entities/${id}`, () => undefined, story.twist.id],
      ['PATCH', (id) => `/entities/${id}`, () => ({ name: 'X' }), story.twist.id],
      ['PATCH', (id) => `/entities/${id}`, () => ({ subtitle: 'X' }), story.twist.id],
      ['DELETE', (id) => `/entities/${id}`, () => ({}), story.twist.id],
      ['DELETE', (id) => `/entities/${id}`, () => ({ confirmHidden: true }), story.twist.id],
      ['POST', (id) => `/entities/${id}/facts`, () => newFact(series), story.twist.id],
      ['PUT', () => '/positions', (id) => ({ positions: [{ entityId: story.hero.id, x: 5, y: 5 }, { entityId: id, x: 1, y: 1 }] }), story.twist.id],
      ['PATCH', (id) => `/facts/${id}`, () => ({ content: 'X' }), story.heroSecret.id],
      ['DELETE', (id) => `/facts/${id}`, () => undefined, story.heroSecret.id],
      ['POST', () => '/edges', edgeTo, story.twist.id],
      ['PATCH', (id) => `/edges/${id}`, () => ({ label: 'X' }), story.secretEdge.id],
      ['DELETE', (id) => `/edges/${id}`, () => undefined, story.secretEdge.id],
      ['PATCH', (id) => `/beats/${id}`, () => ({ title: 'X' }), story.secretBeat.id],
      ['DELETE', (id) => `/beats/${id}`, () => ({}), story.secretBeat.id],
      ['POST', () => '/beats', (id) => ({ ...newBeat(series), causeBeatId: id }), story.secretBeat.id],
      ['POST', () => '/beats', (id) => ({ ...newBeat(series), linkedEntityIds: [id] }), story.twist.id],
      ['PATCH', () => `/beats/${story.firstBeat.id}`, (id) => ({ causeBeatId: id }), story.secretBeat.id],
      ['PATCH', () => `/beats/${story.firstBeat.id}`, (id) => ({ linkedEntityIds: [id] }), story.twist.id],
    ];
    const before = await everythingIn(story.spaceId);
    for (const [method, path, body, hidden] of cases) {
      const answers = [];
      for (const id of [hidden, randomUUID()]) {
        const { status, text } = await call(method, base + path(id), body(id));
        answers.push({ status, text });
      }
      expect(answers[0], `${method} ${path(hidden)}`).toEqual({ status: 404, text: '{"error":"Not found"}' });
      expect(answers[1]).toEqual(answers[0]);
    }
    expect(await everythingIn(story.spaceId)).toEqual(before);
  });
});

describe('progress', () => {
  it('saves only a marker the title can have', async () => {
    const { base, series, film } = await createStory();
    const put = async (title: string, body: object) => {
      const answer = await call('PUT', `${base}/titles/${title}/progress`, body);
      return answer.status === 200 ? [answer.json().progress.season, answer.json().progress.episode] : answer.status;
    };
    const at = (season: number, episode: number) => ({ status: 'in_progress', season, episode });

    expect(await put(series, { status: 'not_started' })).toEqual([0, 0]);
    expect(await put(series, { status: 'watched' })).toEqual([9999, 9999]);
    expect(await put(film, { status: 'watched' })).toEqual([1, 1]);
    expect(await put(series, at(1, 9))).toEqual([1, 9]);
    // Season 2 exists, but nobody said how many episodes it has.
    expect(await put(series, at(2, 40))).toEqual([2, 40]);
    for (const refused of [at(1, 10), at(3, 1), at(1, 0), at(0, 0), at(0, 1), at(1, 9999), at(1, 1.5), { status: 'watched', season: 1, episode: 1 }]) {
      expect(await put(series, refused), JSON.stringify(refused)).toBe(400);
    }
    expect(await put(film, at(1, 1))).toBe(400);
    expect(await put(randomUUID(), { status: 'watched' })).toBe(404);

    // A title without a marker row, which would hide everything of it for good.
    await db.query('delete from public.viewing_progress where title_id = $1', [film]);
    expect(await put(film, { status: 'watched' })).toEqual([1, 1]);
  });
});

describe('manual editing', () => {
  it('creates, changes and deletes every kind of record as manual', async () => {
    const { base, series, hero, place } = await createStory();
    const created = await call('POST', `${base}/entities`, { ...newEntity(series), subtitle: ' Falls at every turn ' });
    const { entity } = EntityResponseSchema.parse(created.json());
    expect(entity).toMatchObject({ lane: 'subtext_motifs', subtitle: 'Falls at every turn', isManual: true, facts: [] });

    const changed = await call('PATCH', `${base}/entities/${hero.id}`, { kind: 'place', department: null });
    expect(changed.json().entity).toMatchObject({
      lane: 'factions_places', department: null, name: 'Hero', subtitle: 'Hero subtitle', isManual: true,
    });

    const fact = (await call('POST', `${base}/entities/${entity!.id}/facts`, newFact(series))).json().fact;
    const edge = (await call('POST', `${base}/edges`, {
      fromEntityId: place.id, toEntityId: hero.id, label: 'hides', explanation: 'Since then', ...source(series, 2),
    })).json().edge;
    const beat = (await call('POST', `${base}/beats`, { ...newBeat(series), linkedEntityIds: [hero.id] })).json().beat;
    // After the last visible beat (1). The hidden one is at 9.
    expect(beat).toMatchObject({ chronologyIndex: 2, linkedEntityIds: [hero.id], isManual: true });

    const graph = (await call('GET', `${base}/graph`)).json() as GraphResponse;
    expect(graph.entities.find(({ id }) => id === entity!.id)?.facts).toEqual([fact]);
    // One line per pair, whichever way it points: the newest in front.
    expect(graph.edges.map((e) => [e.label, e.history.map((earlier) => earlier.label)])).toEqual([['hides', ['works at']]]);

    for (const [path, changes] of [
      [`facts/${fact.id}`, { content: 'It pours' }],
      [`edges/${edge.id}`, { label: 'shelters' }],
      [`beats/${beat.id}`, { summary: 'Something else' }],
    ] as const) {
      const answer = Object.values((await call('PATCH', `${base}/${path}`, changes)).json())[0];
      expect(answer, path).toMatchObject({ ...changes, isManual: true });
      expect((await call('DELETE', `${base}/${path}`, {})).status, path).toBe(200);
      expect((await call('PATCH', `${base}/${path}`, changes)).status, path).toBe(404);
    }
  });

  it('stores what is past the marker, but does not show it back', async () => {
    const { base, series, heroFact } = await createStory();
    expect((await call('POST', `${base}/entities`, { ...newEntity(series), debutEpisode: 9 })).json()).toEqual({ entity: null });
    expect((await call('PATCH', `${base}/facts/${heroFact.id}`, source(series, 9))).json()).toEqual({ fact: null });
    await call('PUT', `${base}/titles/${series}/progress`, { status: 'watched' });
    const text = (await call('GET', `${base}/graph`)).text;
    expect(text).toContain('Rain');
    expect(text).toContain('Works late');
  });

  it('refuses what cannot be right, and changes nothing', async () => {
    const s = await createStory();
    const before = await everythingIn(s.spaceId);
    for (const [method, path, body, status] of [
      ['PATCH', `/entities/${s.hero.id}`, { debutEpisode: 2 }, 400],
      ['PATCH', `/entities/${s.hero.id}`, { dedupKey: 'x' }, 400],
      ['PATCH', `/entities/${s.hero.id}`, { name: 'nul \u0000 character' }, 400],
      ['POST', '/entities', newEntity(randomUUID()), 404],
      ['POST', '/entities', { ...newEntity(s.series), debutEpisode: 10 }, 400],
      ['POST', '/entities', { ...newEntity(s.film), debutSeason: 2 }, 400],
      ['POST', `/entities/${s.hero.id}/facts`, { ...newFact(s.series), sourceUrl: 'javascript:alert(1)' }, 400],
      ['PATCH', `/beats/${s.firstBeat.id}`, { causeBeatId: s.firstBeat.id, confirmHidden: true }, 400],
    ] as const) {
      expect((await call(method, s.base + path, body)).status, JSON.stringify(body)).toBe(status);
    }
    expect(await everythingIn(s.spaceId)).toEqual(before);
  });

  it('lets a record keep a place the title does not have by its episode counts, but not move to one', async () => {
    const { base, series, heroFact, known, firstBeat, place } = await createStory();
    const counts = { episodeCounts: { 1: 9, 2: 3 } };
    await call('PUT', `${base}/titles/${series}/progress`, { status: 'watched' });
    // Research can be ahead of what is known about the series.
    for (const [table, column, id] of [
      ['entity_facts', 'source_episode', heroFact.id], ['edges', 'source_episode', known.id],
      ['timeline_beats', 'episode', firstBeat.id], ['entities', 'debut_episode', place.id],
    ] as const) {
      await db.query(`update public.${table} set ${column} = 12 where id = $1`, [id]);
    }
    await call('PATCH', `${base}/titles/${series}`, counts);
    for (const [path, fields] of [
      [`facts/${heroFact.id}`, { content: 'New', sourceTitleId: series, sourceSeason: 1, sourceEpisode: 12 }],
      [`edges/${known.id}`, { label: 'new', sourceTitleId: series, sourceSeason: 1, sourceEpisode: 12 }],
      [`beats/${firstBeat.id}`, { title: 'New', titleId: series, season: 1, episode: 12 }],
      [`entities/${place.id}`, { name: 'New', debutTitleId: series, debutSeason: 1, debutEpisode: 12 }],
    ] as const) {
      expect((await call('PATCH', `${base}/${path}`, fields)).status, path).toBe(200);
      const elsewhere = Object.fromEntries(Object.entries(fields).map(([name, value]) => [name, value === 12 ? 13 : value]));
      expect((await call('PATCH', `${base}/${path}`, elsewhere)).status, path).toBe(400);
    }
  });

  it('moves several nodes at once, puts one back, and leaves them open for research', async () => {
    const { base, hero, place } = await createStory();
    const put = (positions: object[]) => call('PUT', `${base}/positions`, { positions });
    expect((await put([{ entityId: hero.id, x: 1.5, y: -2 }, { entityId: place.id, x: 3, y: 4 }])).status).toBe(200);
    await put([{ entityId: place.id, x: null, y: null }]);
    expect(await row('entities', hero.id)).toMatchObject({ position_x: 1.5, position_y: -2, is_manual: false });
    expect(await row('entities', place.id)).toMatchObject({ position_x: null, position_y: null });
    expect((await put([{ entityId: hero.id, x: 1, y: null }])).status).toBe(400);
  });
});

describe('hidden parts of a visible record', () => {
  const asksFirst = (answer: { status: number; json: () => ApiError }) => {
    expect(answer.status).toBe(409);
    expect(answer.json()).toEqual({ error: expect.stringMatching(/^[^0-9]+$/), confirmHidden: true });
  };

  it('stay when the form is sent back as it was shown, and are replaced only after a yes', async () => {
    const { base, series, film, guest } = await createStory();
    const path = `${base}/entities/${guest.id}`;
    const shown = (await call('GET', path)).json().entity;
    expect(shown).toMatchObject({ subtitle: null, department: null, debutTitleId: series, debutSeason: 1, debutEpisode: 2 });

    const { kind, subtitle, actorName, department, debutTitleId, debutSeason, debutEpisode } = shown;
    const form = { kind, name: 'Visitor', subtitle, actorName, department, debutTitleId, debutSeason, debutEpisode };
    expect((await call('PATCH', path, form)).json().entity.name).toBe('Visitor');
    const stored = { subtitle: 'Guest subtitle', department: 'Guest department', debut_title_id: film, debut_episode: 1 };
    expect(await row('entities', guest.id)).toMatchObject({ ...stored, name: 'Visitor' });

    // One field of three is different. What is saved must be the place that was sent, not a mix with the hidden one.
    const moved = { ...form, debutEpisode: 1 };
    asksFirst(await call('PATCH', path, moved));
    expect(await row('entities', guest.id)).toMatchObject(stored);

    // Now the debut is visible, and with it the two texts. The stored ones told about the real debut.
    const answer = await call('PATCH', path, {
      debutTitleId: series, debutSeason: 1, debutEpisode: 1, department: 'Mine', confirmHidden: true,
    });
    expect(answer.json().entity).toMatchObject({ subtitle: null, department: 'Mine', debutTitleId: series, debutEpisode: 1 });
    expect(await row('entities', guest.id)).toMatchObject({
      subtitle: null, department: 'Mine', debut_title_id: series, debut_season: 1, debut_episode: 1,
    });
  });

  it('refuses a subtitle that would be saved but not shown, also with a yes, and says nothing about the debut', async () => {
    const { base, guest } = await createStory();
    for (const body of [{ subtitle: 'Mine' }, { name: 'New', department: 'Mine', confirmHidden: true }]) {
      const answer = await call('PATCH', `${base}/entities/${guest.id}`, body);
      expect(answer.status).toBe(400);
      expect(answer.text).not.toMatch(/Guest|Film|debut|hidden/);
    }
    expect(await row('entities', guest.id)).toMatchObject({ name: 'Guest', subtitle: 'Guest subtitle' });
  });

  it('stay in the links of a beat', async () => {
    const { base, hero, twist, place, firstBeat, secretBeat } = await createStory();
    const path = `${base}/beats/${firstBeat.id}`;
    const timeline = (await call('GET', `${base}/timeline`)).json() as TimelineResponse;
    expect(timeline.beats).toMatchObject([{ causeBeatId: null, linkedEntityIds: [hero.id] }]);

    const answer = await call('PATCH', path, { causeBeatId: null, linkedEntityIds: [place.id] });
    expect(answer.json().beat).toMatchObject({ causeBeatId: null, linkedEntityIds: [place.id] });
    expect(await row('timeline_beats', firstBeat.id)).toMatchObject({
      cause_beat_id: secretBeat.id, linked_entity_ids: [place.id, twist.id],
    });
  });

  it('need a yes when a beat is deleted that a hidden one comes from', async () => {
    const { base, firstBeat, secretBeat } = await createStory();
    await db.query('update public.timeline_beats set cause_beat_id = $2 where id = $1', [secretBeat.id, firstBeat.id]);
    asksFirst(await call('DELETE', `${base}/beats/${firstBeat.id}`, {}));
    expect(await row('timeline_beats', secretBeat.id)).toMatchObject({ cause_beat_id: firstBeat.id });
    expect((await call('DELETE', `${base}/beats/${firstBeat.id}`, { confirmHidden: true })).status).toBe(200);
  });

  it('need a yes when the record is deleted: a fact, an edge, or its own debut', async () => {
    const { base, series, hero, place, guest, heroSecret, secretEdge } = await createStory();
    for (const { id } of [hero, place, guest]) {
      asksFirst(await call('DELETE', `${base}/entities/${id}`, {}));
      expect(await row('entities', id)).toBeDefined();
    }
    for (const { id } of [hero, place]) {
      expect((await call('DELETE', `${base}/entities/${id}`, { confirmHidden: true })).json()).toEqual({ deleted: true });
    }
    expect([await row('entity_facts', heroSecret.id), await row('edges', secretEdge.id)]).toEqual([undefined, undefined]);

    // Nothing hidden in it: no question.
    const { entity } = (await call('POST', `${base}/entities`, newEntity(series))).json();
    expect((await call('DELETE', `${base}/entities/${entity.id}`, {})).status).toBe(200);
  });
});

describe('two at once', () => {
  it('asks before a delete also when the hidden fact came in between the look and the delete', async () => {
    const { base, series, spaceId } = await createStory();
    const { entity } = (await call('POST', `${base}/entities`, newEntity(series))).json();
    const late = {
      id: randomUUID(), space_id: spaceId, user_id: USER_ID, entity_id: entity.id, dedup_key: 'late', layer: 'on_screen',
      content: 'Twist', confidence: 'confirmed', source_title_id: series, source_season: 1, source_episode: 9,
    };
    let isFirst = true;
    serveSupabase(db, async (name) => {
      if (name === 'change_space_content' && isFirst) {
        isFirst = false;
        await insertRows(db, 'entity_facts', [late]);
      }
    });
    expect((await call('DELETE', `${base}/entities/${entity.id}`, {})).status).toBe(409);
    expect(await row('entity_facts', late.id)).toBeDefined();
  });

  it('saves all of many writes that come at once, also after one that was refused', async () => {
    const { base, hero, twist, place } = await createStory();
    const drag = (entityId: string, x: number) => call('PUT', `${base}/positions`, { positions: [{ entityId, x, y: 0 }] });
    const answers = await Promise.all([
      drag(twist.id, 1),
      ...Array.from({ length: 6 }, (_, x) => drag(hero.id, x)),
      ...Array.from({ length: 6 }, (_, x) => drag(place.id, x)),
    ]);
    expect(answers.map(({ status }) => status)).toEqual([404, ...Array<number>(12).fill(200)]);
  });

  it('turns away what is too much at once, without holding up the owner for a stranger', async () => {
    const { base, hero } = await createStory();
    const drag = (userId: string) =>
      send(userId, 'PUT', `${base}/positions`, { positions: [{ entityId: hero.id, x: 1, y: 1 }] }).then(({ status }) => status);
    const strangers = Array.from({ length: 60 }, () => drag(OTHER_USER_ID));
    expect(await drag(USER_ID)).toBe(200);
    expect(new Set(await Promise.all(strangers))).toEqual(new Set([404, 503]));

    const own = await Promise.all(Array.from({ length: 60 }, () => drag(USER_ID)));
    expect([own.filter((status) => status === 200).length, own.filter((status) => status === 503).length]).toEqual([50, 10]);
    expect(await drag(USER_ID)).toBe(200);
  }, 20_000);

  it('gives up with a 409 when the space never comes to rest, and saves nothing', async () => {
    const { base, hero, place } = await createStory();
    let turns = 0;
    serveSupabase(db, async (name) => {
      if (name === 'change_space_content') {
        await db.query('update public.entities set position_x = $2 where id = $1', [place.id, ++turns]);
      }
    });
    expect((await call('PATCH', `${base}/entities/${hero.id}`, { name: 'Other' })).status).toBe(409);
    expect(turns).toBe(5);
    expect(await row('entities', hero.id)).toMatchObject({ name: 'Hero' });
  });
});

describe('live updates', () => {
  it('changes the version with every write to the space, also one past the server', async () => {
    const { base, hero, twist, heroSecret, secretEdge, secretBeat, series, spaceId } = await createStory();
    const version = async () => (await call('GET', `${base}/version`)).json().updatedAt as string;
    const briefing = randomUUID();
    let last = await version();
    for (const [what, sql, id] of [
      ['progress', "update public.viewing_progress set status = 'watched' where title_id = $1", series],
      ['entity', "update public.entities set name = 'x' where id = $1", hero.id],
      ['fact', 'delete from public.entity_facts where id = $1', heroSecret.id],
      ['edge', "update public.edges set label = 'x' where id = $1", secretEdge.id],
      ['beat', 'delete from public.timeline_beats where id = $1', secretBeat.id],
      ['briefing', `insert into public.space_briefings (id, space_id, user_id, title_id, season, episode, mode, summary)
        values ($1, '${spaceId}', '${USER_ID}', '${series}', 0, 0, 'prepare', 'x')`, briefing],
      ['entity with an edge', 'delete from public.entities where id = $1', twist.id],
    ] as const) {
      await db.query(sql, [id]);
      const next = await version();
      expect(next, what).not.toBe(last);
      last = next;
    }
  });

  it('tells an open stream that there is something new, and nothing else', async () => {
    const { base, hero } = await createStory();
    const app = createApp(testConfig());
    const res = await app.request(`${base}/events`, { headers: signIn(USER_ID) });
    expect(res.headers.get('Content-Type')).toBe('text/event-stream');
    const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
    const next = async () => {
      const [, data] = /^data: (.*)\n\n$/.exec((await reader.read()).value ?? '')!;
      return SpaceEventSchema.options[0].strict().parse(JSON.parse(data!)).updatedAt;
    };
    const version = async () => (await call('GET', `${base}/version`)).json().updatedAt;

    expect(await next()).toBe(await version());
    await call('PATCH', `${base}/entities/${hero.id}`, { name: 'Somebody' });
    expect(await next()).toBe(await version());
    await call('PATCH', base, { name: 'Renamed' });
    expect(await next()).toBe(await version());
    // The space is gone: the stream ends.
    await call('DELETE', base);
    expect((await reader.read()).done).toBe(true);
  });

  it('ends the stream with the sign-in', async () => {
    const { base } = await createStory();
    const res = await createApp(testConfig()).request(`${base}/events`, { headers: signIn(USER_ID, -1) });
    // The heartbeat would keep it open, so this only returns because the stream ended.
    expect(await res.text()).toMatch(/^(data: .*\n\n)?$/);
  });
});
