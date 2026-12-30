import type { CastResponse, GraphResponse, SpaceDetail } from '@subtext/shared';
import type { PGlite } from '@electric-sql/pglite';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { roleName } from './services/cast.js';
import { OTHER_USER_ID, USER_ID } from './testing/fake-supabase.js';
import { callTool, send, serveSupabase } from './testing/live-supabase.js';
import { createTestDb } from './testing/test-db.js';

let db: PGlite;
beforeAll(async () => {
  db = await createTestDb([USER_ID, OTHER_USER_ID]);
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
const EVERYBODY = [credit(1, 'Ann Ray', 'Ada'), credit(2, 'Bo Lind', 'Tom'), credit(6, 'Fay Orr', 'Killer'), credit(7, 'Gus Pohl', 'Doctor Weiß'), credit(8, 'Hal Ito', 'The Twin'), credit(9, 'Ike Todd', 'Ghost'), credit(1, 'Ann Ray', 'Zoe')];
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

/** The answers to the user and to an AI, without what counts the hidden things: that is meant to be known. */
async function answers(space: Awaited<ReturnType<typeof createSpace>>) {
  const views = await Promise.all(['/graph', '/timeline', '/briefing', '/cast'].map(async (path) => (await call('GET', space.base + path)).json()));
  const tools = [(await space.tool('read_graph')).json(), (await space.tool('get_space')).json()];
  const strip = (value: unknown) => JSON.parse(JSON.stringify(value, (key, inner: unknown) => (/locked|hidden/i.test(key) ? undefined : inner))) as unknown;
  return { user: strip(views), ai: strip(tools) };
}

it('gives the same answers at every marker whether the hidden notes and roles exist or not', async () => {
  let seed = 7;
  const pick = <T>(list: readonly T[]): T => list[(seed = (seed * 48_271) % 2_147_483_647) % list.length]!;
  const places = [[0, 0], [1, 1], [1, 2], [1, 3], [2, 1], [2, 2]] as const;
  const actorOf = (name: string) => EVERYBODY.find(({ character }) => character.startsWith(name))?.name ?? 'Cy Falk';
  let faces = 0;
  for (let round = 0; round < 8; round++) {
    const space = await createSpace();
    for (let index = 0; index < 7; index++) {
      const { name } = pick(ROLES);
      const actorName = pick([undefined, undefined, actorOf(name), actorOf(pick(ROLES).name), 'Somebody Else']);
      if (pick([true, false])) {
        await space.note(pick([name, name.toUpperCase(), 'A stranger']), pick(places), { actorName });
      } else {
        const [atSeason, episode] = pick(places.slice(1));
        await space.tool('add_notes', { entities: [{ key: `note-${index}`, kind: 'character', name, title: 'Series', known_from: `S${atSeason}E${episode}` }] });
      }
    }
    const read = async ([atSeason, episode]: readonly [number, number]) => {
      await space.moveTo(atSeason ? 'in_progress' : 'not_started', atSeason ? { season: atSeason, episode } : {});
      return answers(space);
    };
    const written = await cards();
    const beforeSync = [];
    for (const place of places) beforeSync.push(await read(place));
    await space.sync();
    expect((await cards()).filter(({ id }) => written.some((note) => note.id === id))).toEqual(written);
    // As main wrote it: a fact on a card of the sync itself, some of them still ahead.
    for (const { id, debut_season, debut_episode } of (await cards()).filter(({ dedup_key }) => String(dedup_key).startsWith('tmdb:')).slice(round, round + 3)) {
      // Not before the card: an earlier fact would show the card earlier, and then it is not a hidden one.
      const start = places.findIndex(([atSeason, episode]) => atSeason === debut_season && episode === debut_episode);
      const [atSeason, episode] = pick(places.slice(start));
      await db.query(
        `insert into public.entity_facts (space_id, user_id, entity_id, dedup_key, layer, content, confidence, source_title_id, source_season, source_episode, is_manual)
         select space_id, user_id, id, 'manual:' || id, 'on_screen', 'Seen', 'confirmed', $2, $3, $4, true from public.entities where id = $1`,
        [id, space.series, atSeason, episode],
      );
    }

    for (const [index, place] of places.entries()) {
      const where = `round ${round}, ${place.join(' ')}`;
      const all = await read(place);
      const { rows: isTold } = await db.query('select 1 from public.entity_facts where (source_season, source_episode) <= ($1::int, $2::int)', [...place]);
      if (isTold.length === 0) expect(all.ai, where).toEqual(beforeSync[index]!.ai);
      faces += (await space.graph()).entities.filter(({ actorProfilePath }) => actorProfilePath).length;

      await db.exec('create temp table kept_entities as table public.entities; create temp table kept_facts as table public.entity_facts');
      await db.query('delete from public.entity_facts where (source_season, source_episode) > ($1::int, $2::int)', [...place]);
      await db.query('delete from public.entities where (debut_season, debut_episode) > ($1::int, $2::int)', [...place]);
      expect(await answers(space), where).toEqual(all);
      await db.exec(`delete from public.entities; insert into public.entities table kept_entities; insert into public.entity_facts table kept_facts;
        drop table kept_entities, kept_facts`);
    }
  }
  // Or all of this was about notes that never meet a role.
  expect(faces).toBeGreaterThan(20);
}, 60_000);

it('gives a note its face only from where the role is known, and takes it back with the marker', async () => {
  const space = await createSpace();
  // Only talked about in S1E2. Who plays it comes in S2E2.
  await space.note('ghost!', [1, 2]);
  await space.note('Ada', [1, 1], { subtitle: 'My own words' });
  // Somebody else in another version, and two notes of which nobody knows who is meant.
  await space.note('The Captain', [1, 1], { actorName: 'Somebody Else' });
  await space.note('Tom', [1, 1]);
  await space.note('Tom', [1, 1], { subtitle: 'The other one' });
  const written = await cards();
  // In the second season somebody else plays Ada.
  const recast = { ...TMDB, '/tv/1/season/2': season([credit(14, 'Mo Vane', 'Ada')], { 2: [credit(9, 'Ike Todd', 'Ghost')] }) };
  serveSupabase(db, undefined, recast);
  await space.moveTo('watched');
  await space.sync();
  expect((await cards()).slice(0, 5)).toEqual(written);

  const actors = async (name: string) => (await space.cast()).cast.filter((card) => card.name === name).map((card) => [card.actorName, card.actorProfilePath]);
  await space.moveTo('in_progress', { season: 1, episode: 2 });
  const early = await answers(space);
  expect(JSON.stringify(early)).not.toMatch(/Ike Todd|face9|Mo Vane|face14/);
  expect(await actors('ghost!')).toEqual([[null, null]]);
  expect(await actors('Ada')).toEqual([['Ann Ray', '/face1.jpg']]);
  expect(await actors('The Captain')).toEqual([['Somebody Else', null], ['Jo Park', '/face11.jpg']]);
  expect(await actors('Tom')).toEqual([[null, null], [null, null], ['Bo Lind', '/face2.jpg']]);

  await space.moveTo('in_progress', { season: 2, episode: 2 });
  expect(await actors('ghost!')).toEqual([['Ike Todd', '/face9.jpg']]);
  expect(await actors('Ghost')).toEqual([]);
  expect(await actors('Ada')).toEqual([['Ann Ray', '/face1.jpg'], ['Mo Vane', '/face14.jpg']]);
  expect((await space.graph()).entities.find(({ name }) => name === 'ghost!')).toMatchObject({ actorName: 'Ike Todd' });

  await space.moveTo('in_progress', { season: 1, episode: 2 });
  expect(await answers(space)).toEqual(early);
});

it('shows as many people as before when an AI stores hidden notes about them, and tells it nothing of them', async () => {
  const space = await createSpace();
  await space.sync();
  const [before, stored] = [await space.cast(), await cards()];
  const note = (name: string, known_from: string) => ({ key: name.toLowerCase(), kind: 'character', name, title: 'Series', known_from });
  await space.tool('add_notes', { entities: [note('Ada', 'S1E1'), note('Tom', 'S1E2'), note('Zoe', 'S2E1')] });
  expect((await space.cast()).cast).toEqual(before.cast);
  expect((await cards()).filter(({ id }) => stored.some((card) => card.id === id))).toEqual(stored);

  // Where they are reached, each of them is there once.
  await space.moveTo('in_progress', { season: 1, episode: 2 });
  expect(people((await space.cast()).cast).filter((name) => /^(ada|tom)$/i.test(name)).sort()).toEqual(['Ada', 'Tom']);
  const read = (await space.tool('read_graph')).text + (await space.tool('get_space')).text;
  expect(read).toContain('Tom');
  expect(read).not.toMatch(/Ann Ray|Bo Lind|\/face|Priest|tmdb/);
  // The key of a card that the user sees, and one that never was, get the same answer.
  const priest = stored.find(({ name }) => name === 'Priest')!;
  const refusals = [];
  for (const key of [String(priest.dedup_key), 'nobody']) {
    const fact = { key: 'new-s1e1', about: key, layer: 'on_screen', content: 'X', title: 'Series', known_from: 'S1E1', confidence: 'interpretation' };
    refusals.push([(await space.tool('add_notes', { facts: [fact] })).text, (await space.tool('remove_notes', { entities: [key] })).text].join().replaceAll(key, 'KEY'));
  }
  expect(refusals[0]).toBe(refusals[1]);
});

it('makes a card the note of a user who writes on it, without the actor as if they had typed that', async () => {
  const space = await createSpace();
  await space.moveTo('in_progress', { season: 1, episode: 2 });
  await space.sync();
  const [ada, tom, weiss] = ['Ada', 'Tom', 'Doctor Weiß'].map((name) => ({ name })) as [Row, Row, Row];
  for (const card of [ada, tom, weiss]) Object.assign(card, (await cards()).find(({ name }) => name === card.name));
  const count = (await space.cast()).cast.length;

  const edited = (await call('PATCH', `${space.base}/entities/${ada.id}`, { name: 'The nurse', department: 'Night watch' })).json().entity;
  expect(edited).toMatchObject({ name: 'The nurse', actorName: 'Ann Ray', actorProfilePath: '/face1.jpg' });
  await call('PATCH', `${space.base}/entities/${tom.id}`, { actorName: 'My Cousin' });
  await call('POST', `${space.base}/entities/${weiss.id}/facts`, {
    layer: 'visual_cue', content: 'A limp', confidence: 'confirmed', sourceTitleId: space.series, sourceSeason: 1, sourceEpisode: 2,
  });
  const stored = await cards();
  const own = { is_manual: true, actor_profile_path: null };
  expect([ada, tom, weiss].map(({ id }) => stored.find((card) => card.id === id))).toMatchObject([
    { ...own, dedup_key: `manual:${ada.id}`, name: 'The nurse', actor_name: null },
    { ...own, dedup_key: `manual:${tom.id}`, actor_name: 'My Cousin', tmdb_person_id: null },
    { ...own, dedup_key: `manual:${weiss.id}`, actor_name: null },
  ]);
  // Tom is there twice now: the user says that it is somebody else.
  expect((await space.cast()).cast).toHaveLength(count + 1);
  expect(people((await space.graph()).entities).sort()).toEqual(['Doctor Weiß', 'The nurse', 'Tom']);
  await space.sync();
  expect(await cards()).toEqual(stored);
  expect((await space.tool('read_graph')).text).not.toMatch(/Ann Ray|Gus Pohl|tmdb/);
});

it('finds the face of a card that became a note again, and only as long as that is right', async () => {
  const space = await createSpace();
  await space.moveTo('watched');
  await space.sync();
  const stored = await cards();
  const edit = (name: string, body: object) => call('PATCH', `${space.base}/entities/${stored.find((card) => card.name === name)!.id}`, body);
  const shown = async (...names: string[]) =>
    (await space.cast()).cast.filter(({ name }) => names.includes(name)).map((card) => [card.name, card.tmdbPersonId, card.actorName, card.actorProfilePath]);

  // Ann Ray is Ada before watching and Zoe from S2E1. The renamed one is still Zoe, and Ada is still there.
  await edit('Zoe', { name: 'The nurse' });
  expect(await shown('Ada', 'Zoe', 'The nurse')).toEqual([['The nurse', 1, 'Ann Ray', '/face1.jpg'], ['Ada', 1, 'Ann Ray', '/face1.jpg']]);

  // Known since S2E2, and the user has the note already in S1E2. Before the face there is nothing of it.
  await edit('Ghost', { debutTitleId: space.series, debutSeason: 1, debutEpisode: 2 });
  expect(await shown('Ghost')).toEqual([['Ghost', 9, 'Ike Todd', '/face9.jpg']]);
  await space.moveTo('in_progress', { season: 1, episode: 2 });
  expect(await shown('Ghost')).toEqual([['Ghost', null, null, null]]);
  const faces = (await space.cast()).cast.filter(({ actorName }) => actorName).length;
  expect((await space.sync()).json()).toEqual({ visible: faces });

  // Later the user says that somebody else plays it: that is theirs, and an AI may know it.
  await space.moveTo('watched');
  await edit('Ghost', { actorName: 'My Cousin' });
  expect(await shown('Ghost')).toEqual([['Ghost', null, 'My Cousin', null], ['Ghost', 9, 'Ike Todd', '/face9.jpg']]);
  expect((await space.tool('read_graph')).text).toContain('My Cousin');
});

it('leaves a card alone on which somebody wrote before the notes were stored apart', async () => {
  const space = await createSpace();
  await space.moveTo('watched');
  await space.sync();
  const idOf = async (name: string) => (await cards()).find((card) => card.name === name)!.id;
  const [ada, tom] = [await idOf('Ada'), await idOf('Tom')];
  await db.query(`update public.entities set is_manual = true, department = 'Mine' where id = $1`, [ada]);
  await db.query(
    `insert into public.entity_facts (space_id, user_id, entity_id, dedup_key, layer, content, confidence, source_title_id, source_season, source_episode)
     select space_id, user_id, id, 'cue', 'visual_cue', 'A limp', 'confirmed', debut_title_id, 1, 1 from public.entities where id = $1`, [tom]);
  const own = async () => (await cards()).filter(({ id }) => id === ada || id === tom);
  const before = await own();

  expect((await space.sync()).status).toBe(200);
  // And when TMDB does not have them any more.
  serveSupabase(db, undefined, { ...TMDB, '/tv/1/season/1': season([], {}), '/tv/1/season/2': season([], {}), '/movie/2/credits': { cast: [] } });
  expect((await space.sync()).status).toBe(200);
  expect(await own()).toEqual(before);
  expect(people(await cards())).toEqual(['Ada', 'Tom']);
  // They are notes to an AI too, but the key has a name of TMDB in it.
  const read = (await space.tool('read_graph')).text;
  expect(read).toContain('A limp');
  expect(read).not.toMatch(/tmdb|Ann Ray|Bo Lind/);
});

it('shows somebody of two series as soon as one of them is there, and once when both are', async () => {
  serveSupabase(db, undefined, {
    ...TMDB,
    '/tv/3': { id: 3, name: 'Other', seasons: [{ season_number: 1, episode_count: 2 }] },
    '/tv/3/season/1': season([], { 2: [credit(6, 'Fay Orr', 'Killer')] }),
  });
  const space = await createSpace([1, 3].map((tmdbId) => ({ title: `Series ${tmdbId}`, mediaType: 'tv', tmdbId, totalSeasons: 1, episodeCounts: { 1: 3 } })));
  await space.sync();
  const killers = async () => people((await space.cast()).cast).filter((name) => name === 'Killer').length;
  expect(await killers()).toBe(0);
  await space.moveTo('in_progress', { season: 1, episode: 2 }, space.film);
  expect(await killers()).toBe(1);
  await space.moveTo('in_progress', { season: 1, episode: 3 });
  expect(await killers()).toBe(1);
  // The note about it has both, and the library counts what the lists show.
  await space.note('Killer', [1, 3]);
  expect(await killers()).toBe(1);
  const [summary] = (await call('GET', '/api/spaces')).json().spaces;
  expect(summary.counts.cast).toBe((await space.cast()).cast.length);
});

it('leaves out an entry that TMDB has wrong, and keeps the rest', async () => {
  const long = `${'x'.repeat(79)}😀😀`;
  serveSupabase(db, undefined, {
    ...TMDB,
    '/movie/2/credits': { cast: [{ name: 'No Number', character: 'Nobody', order: 0 }, credit(11, 'Jo Park', long)] },
    '/tv/1/season/2': { credits: { cast: [] }, episodes: [{ episode_number: 1.5, guest_stars: [credit(9, 'Ike Todd', 'Ghost')] }, { episode_number: 1, guest_stars: [credit(8, 'Hal Ito', 'The Twin')] }] },
  });
  const space = await createSpace();
  expect((await space.sync()).status).toBe(200);
  const names = people(await cards());
  expect(names).toEqual(expect.arrayContaining([`${'x'.repeat(79)}😀`, 'The Twin', 'Ada']));
  expect(names).not.toContain('Ghost');
});

it('links a title to TMDB once, and changes nothing else on it', async () => {
  const space = await createSpace([{ title: 'By hand', mediaType: 'tv', totalSeasons: 1, episodeCounts: { 1: 3 } }]);
  const path = `${space.base}/titles/${space.series}`;
  const [title] = (await call('GET', space.base)).json().space.titles;
  expect((await call('PATCH', path, { tmdbId: null })).status).toBe(400);
  expect((await send(OTHER_USER_ID, 'PATCH', path, { tmdbId: 1 })).status).toBe(404);
  const both = await Promise.all([1, 1].map((tmdbId) => call('PATCH', path, { tmdbId })));
  expect(both.map(({ status }) => status).sort()).toEqual([200, 409]);
  const linked = (await call('GET', space.base)).json().space.titles[0];
  expect(linked).toEqual({ ...title, tmdbId: 1 });
  expect((await space.sync()).json()).toEqual({ visible: 3 });
});

it('takes the year that comes with a link only where the title has none', async () => {
  const space = await createSpace([
    { title: 'By hand', mediaType: 'movie' },
    { title: 'Dated', mediaType: 'movie', releaseYear: 1984 },
  ]);
  const titles = (await call('GET', space.base)).json().space.titles as { id: string }[];
  for (const [index, { id }] of titles.entries()) {
    expect((await call('PATCH', `${space.base}/titles/${id}`, { tmdbId: index + 1, releaseYear: 2021 })).status).toBe(200);
  }
  const after = (await call('GET', space.base)).json().space.titles as { releaseYear: number }[];
  expect(after.map((title) => title.releaseYear)).toEqual([2021, 1984]);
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
    status: 409, text: expect.stringContaining('is linked to TMDB'),
  });
});
