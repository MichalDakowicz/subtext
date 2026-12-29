import type { CastResponse, GraphResponse, SpaceDetail } from '@subtext/shared';
import type { PGlite } from '@electric-sql/pglite';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { roleName } from './services/cast.js';
import { USER_ID } from './testing/fake-supabase.js';
import { callTool, send, serveSupabase } from './testing/live-supabase.js';
import { createTestDb } from './testing/test-db.js';

let db: PGlite;
beforeAll(async () => {
  db = await createTestDb([USER_ID]);
}, 30_000);
afterAll(() => db.close());
beforeEach(() => serveSupabase(db, undefined, TMDB));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const credit = (id: number, name: string, character: string, order = id) => ({
  id, name, character, order, profile_path: `/face${id}.jpg`,
});
const season = (cast: object[], guests: Record<number, object[]>) => ({
  credits: { cast },
  episodes: Object.entries(guests).map(([episode, guest_stars]) => ({ episode_number: Number(episode), guest_stars })),
});
const EXTRAS = [21, 22, 23, 24, 25, 26].map((id) => credit(id, `Extra ${id}`, `Passer ${id}`));

/** A series of three seasons, of which the space below knows two, and a film. */
const TMDB: Record<string, object | number> = {
  '/tv/1': {
    id: 1, name: 'Series',
    seasons: [{ season_number: 0, episode_count: 1 }, { season_number: 1, episode_count: 3 }, { season_number: 2, episode_count: 2 }, { season_number: 3, episode_count: 1 }],
  },
  '/tv/1/season/1': season(
    [credit(1, 'Ann Ray', 'Ada / The Night Queen'), credit(2, 'Bo Lind', 'Tom (voice)'), credit(3, 'Cy Falk', 'Self'), credit(4, 'Di Marsh', 'The Stranger (uncredited)')],
    // Only the first five of an episode, and the killer comes back: nothing about that may show earlier.
    { 1: [credit(5, 'Ed Noon', 'Priest'), credit(6, 'Fay Orr', 'Killer', 99), ...EXTRAS.slice(0, 5)], 2: [credit(7, 'Gus Pohl', 'Doctor Weiß')], 3: [credit(6, 'Fay Orr', 'Killer')] },
  ),
  '/tv/1/season/2': season(
    [credit(1, 'Ann Ray', 'Ada Ray'), credit(7, 'Gus Pohl', 'Doctor Weiß'), credit(8, 'Hal Ito', 'The Twin'), credit(1, 'Ann Ray', 'Zoe', 9)],
    { 1: [], 2: [credit(9, 'Ike Todd', 'Ghost')], 3: [credit(13, 'Lea Voss', 'The Arsonist')] },
  ),
  '/tv/1/season/3': season([credit(10, 'Ivy Rune', 'The Heir')], { 1: [] }),
  '/movie/2/credits': { cast: [credit(11, 'Jo Park', 'The Captain'), credit(12, 'Kit Moss', 'Boatman (uncredited)'), credit(1, 'Ann Ray', 'Ada')] },
};
/** Who that is, in the order of the list: the name, from where on, and from where on it is no guest any more. */
const ROLES = ([
  ['Ada', 0, 0, 0], ['Tom', 0, 0, 0], ['Cy Falk', 0, 0, 0], ['The Captain', 0, 0, 0],
  ['Priest', 1, 1], ['Passer 21', 1, 1], ['Passer 22', 1, 1], ['Passer 23', 1, 1], ['Passer 24', 1, 1],
  ['Doctor Weiß', 1, 2, 2], ['Killer', 1, 3], ['The Twin', 2, 1, 2], ['Zoe', 2, 1, 2], ['Ghost', 2, 2],
] as const).map(([name, atSeason, episode, regularFrom]) => ({ name, at: [atSeason, episode] as const, regularFrom }));

const call = (method: string, path: string, body?: unknown) => send(USER_ID, method, path, body);
const people = (list: { name: string }[]) => list.map(({ name }) => name);

async function createSpace(titles: object[] = [
  { title: 'Series', mediaType: 'tv', tmdbId: 1, totalSeasons: 2, episodeCounts: { 1: 3, 2: 2 } },
  { title: 'Film', mediaType: 'movie', tmdbId: 2 },
]) {
  await db.query('delete from public.spaces');
  await db.query('delete from public.mcp_tokens');
  const space = (await call('POST', '/api/spaces', { name: 'Space', titles })).json().space as SpaceDetail;
  const base = `/api/spaces/${space.id}`;
  const [series, film] = space.titles.map(({ id }) => id) as [string, string];
  const { secret } = (await call('POST', '/api/settings/mcp-tokens', { label: 'Test' })).json();
  return {
    series, film, base,
    moveTo: (status: string, at: object = {}, title = series) => call('PUT', `${base}/titles/${title}/progress`, { status, ...at }),
    sync: () => call('POST', `${base}/cast/sync`),
    cast: async () => (await call('GET', `${base}/cast`)).json() as CastResponse,
    graph: async () => (await call('GET', `${base}/graph`)).json() as GraphResponse,
    tool: (name: string, args: object = {}) => callTool(secret, name, { space_id: space.id, ...args }),
    note: async (name: string, at: readonly [number, number], more: object = {}) =>
      (await call('POST', `${base}/entities`, { kind: 'character', name, debutTitleId: series, debutSeason: at[0], debutEpisode: at[1], ...more })).json().entity,
  };
}
type Row = Record<string, unknown> & { id: string; name: string };
const cards = async () => (await db.query<Row>('select * from public.entities order by created_at, id')).rows;

it.each([
  ['Ada / The Night Queen', 'Ada'], ['Ada (voice)', 'Ada'], ['Ada; Eve', 'Ada'], ['Ada aka The Queen', 'Ada'], ['Self - Host', 'Jo Doe'],
  ['Ada (uncredited)', null], ['', null], ['???', null],
])('reads the role "%s"', (character, name) => {
  expect(roleName({ character, actor: 'Jo Doe' })).toBe(name);
});

it('shows at every marker who is known there and nothing of the others, also when it is synced again', async () => {
  const space = await createSpace();
  // Two notes that wait: their number has to stay two.
  await space.tool('add_notes', { entities: ['one', 'two'].map((key) => ({ key, kind: 'motif', name: key, title: 'Series', known_from: 'S2E2' })) });
  const markers = [['not_started', 0, 0], ['in_progress', 1, 1], ['in_progress', 1, 2], ['in_progress', 1, 3], ['in_progress', 2, 1], ['in_progress', 2, 2], ['watched', 9999, 9999]] as const;
  const lockedAt: unknown[] = [];
  const readAt = async ([status, atSeason, episode]: (typeof markers)[number]) => {
    await space.moveTo(status, status === 'in_progress' ? { season: atSeason, episode } : {});
    const views = await Promise.all(['', '/graph', '/timeline', '/briefing', '/cast'].map((path) => call('GET', space.base + path)));
    const tools = [await space.tool('read_graph'), await space.tool('get_space')];
    return { locked: views.slice(1).map((view) => [view.json().locked, view.json().lockedEpisodes]), text: [...views, ...tools].map(({ text }) => text).join('\n') };
  };
  for (const marker of markers) lockedAt.push((await readAt(marker)).locked);

  await space.moveTo('not_started');
  expect((await space.sync()).text).toBe('{"visible":4}');
  const synced = await cards();
  const stored = (name: string) => synced.find((card) => card.name === name)!;

  for (const [index, marker] of markers.entries()) {
    const reached = ([atSeason, episode]: readonly [number, number]) => atSeason < marker[1] || (atSeason === marker[1] && episode <= marker[2]);
    const known = ROLES.filter(({ at }) => reached(at));
    const { locked, text } = await readAt(marker);
    const where = marker.join(' ');
    const { cast, guests } = await space.cast();
    expect(people(cast), where).toEqual(people(known));
    expect(people(cast.filter(({ id }) => guests.includes(id))), where).toEqual(
      people(known.filter(({ regularFrom }) => regularFrom === undefined || !reached([regularFrom, regularFrom && 1]))),
    );
    expect(locked, where).toEqual(lockedAt[index]);
    for (const { name } of ROLES.filter((role) => !known.includes(role))) {
      const { id, tmdb_person_id, actor_name, actor_profile_path, dedup_key } = stored(name);
      const isKnownPerson = known.some((other) => stored(other.name).tmdb_person_id === tmdb_person_id);
      const secrets = [id, name, dedup_key, ...(isKnownPerson ? [] : [actor_name, actor_profile_path])] as string[];
      expect(secrets.filter((secret) => text.includes(secret)), where).toEqual([]);
    }
    expect(people((await space.graph()).entities).filter((name) => ROLES.some((role) => role.name === name)), where).toEqual([]);
    expect((await space.sync()).json(), where).toEqual({ visible: known.length });
    expect(await cards(), where).toEqual(synced);
  }
  expect(synced.filter(({ dedup_key }) => String(dedup_key).startsWith('tmdb:'))).toHaveLength(ROLES.length);
  // What nobody may see: who is not in the credits, and a season or an episode that the space does not know yet.
  expect(JSON.stringify(synced)).not.toMatch(/Stranger|Boatman|Heir|Arsonist|Night Queen|voice/);
});

it('gives the notes that are there a face and changes nothing else on them, hidden or not', async () => {
  const space = await createSpace();
  await space.moveTo('watched');
  // The same name in another spelling with another actor, and another name with the same actor.
  await space.note('ÁDA!', [2, 1], { actorName: 'Somebody Else', subtitle: 'My own words' });
  await space.note('A man in black', [1, 3], { actorName: 'Fay Orr', department: 'Mine' });
  await space.tool('add_notes', { entities: [{ key: 'twin', kind: 'character', name: 'The twin', title: 'Series', known_from: 'S2E2' }] });
  // Which of these two is it?
  await space.note('Tom', [0, 0]);
  await space.note('Tom', [1, 2], { subtitle: 'The other one' });
  const before = await cards();
  await space.moveTo('not_started');
  await space.sync();

  const after = await cards();
  const face = (id: number) => ({ tmdb_person_id: id, actor_profile_path: `/face${id}.jpg` });
  const expected = [
    { ...face(1), actor_name: 'Somebody Else' }, { ...face(6), actor_name: 'Fay Orr' }, { ...face(8), actor_name: 'Hal Ito' }, {}, {},
  ].map((values, index) => ({ ...before[index], ...values, updated_at: expect.anything() }));
  expect(after.slice(0, 5)).toEqual(expected);
  // No second card for any of them.
  expect(people(after.slice(5)).filter((name) => /ada|killer|twin|tom/i.test(name))).toEqual([]);
  expect(people((await space.cast()).cast)).toEqual(['Tom', 'Cy Falk', 'The Captain']);
  await space.sync();
  expect(await cards()).toEqual(after);
});

it('leaves a card to whoever writes that character, with the face and without a word to an AI', async () => {
  const space = await createSpace();
  await space.moveTo('in_progress', { season: 1, episode: 2 });
  await space.sync();
  const byName = async (name: string) => (await cards()).filter((card) => card.name === name);
  const [ada, tom, priest] = [await byName('Ada'), await byName('Tom'), await byName('Priest')].map(([card]) => card!);

  // To an AI none of them is there. Its key and an unknown one get the same answer.
  const about = (key: string) => ({ facts: [{ key: 'new-s1e1', about: key, layer: 'on_screen', content: 'X', title: 'Series', known_from: 'S1E1', confidence: 'interpretation' }] });
  const refusals = [];
  for (const key of [String(ada!.dedup_key), 'nobody']) {
    refusals.push([(await space.tool('add_notes', about(key))).text, (await space.tool('remove_notes', { entities: [key] })).text].join().replaceAll(key, 'KEY'));
  }
  expect(refusals[0]).toBe(refusals[1]);

  const sent = { key: 'ada', kind: 'character', name: 'ada', subtitle: 'The nurse', title: 'Series', known_from: 'S1E2' };
  expect((await space.tool('add_notes', { entities: [sent] })).json()).toEqual({ saved: 1, user_can_see: 1, stored_hidden_until_watched: 0 });
  expect(await byName('Ada')).toEqual([]);
  expect(await byName('ada')).toMatchObject([{ subtitle: 'The nurse', debut_episode: 2, is_manual: false, tmdb_person_id: 1, actor_profile_path: '/face1.jpg' }]);
  const read = (await space.tool('read_graph')).text + (await space.tool('get_space')).text;
  expect(read).toContain('The nurse');
  expect(read).not.toMatch(/Ann Ray|face1|Tom|Priest|tmdb/);

  // A hidden one loses the face when an AI sends it again, and the next sync gives it back.
  const twin = { key: 'twin', kind: 'character', name: 'The Twin', title: 'Series', known_from: 'S2E2' };
  await space.tool('add_notes', { entities: [twin] });
  expect(await byName('The Twin')).toMatchObject([{ dedup_key: 'twin', tmdb_person_id: 8 }]);
  await space.tool('add_notes', { entities: [{ ...twin, subtitle: 'Of whom?' }] });
  await space.sync();
  expect(await byName('The Twin')).toMatchObject([{ dedup_key: 'twin', subtitle: 'Of whom?', tmdb_person_id: 8, actor_profile_path: '/face8.jpg' }]);

  // The user: a new card of that name, a word on the card of the sync, and a note on one.
  expect(await space.note('priest', [1, 1], { subtitle: 'Mine' })).toMatchObject({ actorName: 'Ed Noon', actorProfilePath: '/face5.jpg' });
  expect((await cards()).some(({ id }) => id === priest!.id)).toBe(false);
  await call('PATCH', `${space.base}/entities/${tom!.id}`, { department: 'Night watch' });
  const [weiss] = await byName('Doctor Weiß');
  await call('POST', `${space.base}/entities/${weiss!.id}/facts`, {
    layer: 'visual_cue', content: 'A limp', confidence: 'confirmed', sourceTitleId: space.series, sourceSeason: 1, sourceEpisode: 2,
  });
  const before = await cards();
  await space.sync();
  expect(await cards()).toEqual(before);
  expect(people((await space.graph()).entities).sort()).toEqual(['Doctor Weiß', 'Tom', 'ada', 'priest']);
  expect([await byName('Tom'), await byName('Doctor Weiß')].flat()).toMatchObject([{ is_manual: true, tmdb_person_id: 2 }, { is_manual: true, tmdb_person_id: 7 }]);
});

it('keeps the cast as it was when TMDB fails half way, and says what is missing', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const space = await createSpace();
  await space.sync();
  const before = await cards();
  for (const [path, status] of [['/tv/1/season/2', 500], ['/movie/2/credits', 401]] as const) {
    serveSupabase(db, undefined, { ...TMDB, '/tv/1/season/1': season([], {}), [path]: status });
    expect((await space.sync()).status).toBeGreaterThan(400);
    expect(await cards()).toEqual(before);
  }
  serveSupabase(db);
  expect(await space.sync()).toMatchObject({ status: 409, text: expect.stringContaining('no TMDB key') });
  expect(await (await createSpace([{ title: 'By hand', mediaType: 'movie' }])).sync()).toMatchObject({
    status: 409, text: expect.stringContaining('comes from the TMDB search'),
  });
});
