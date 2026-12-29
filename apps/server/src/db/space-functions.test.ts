import { filterSpoilerSafeGraph, type ProgressInput } from '@subtext/shared';
import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { OTHER_USER_ID, USER_ID } from '../testing/fake-supabase.js';
import { asUser, createTestDb } from '../testing/test-db.js';

const FUNCTIONS = [
  'create_space(text, jsonb)',
  'add_space_title(uuid, jsonb)',
  'update_space_title(uuid, uuid, jsonb)',
  'delete_space_title(uuid, uuid)',
  'visible_space_counts()',
];

interface Title {
  id: string;
  title: string;
  watch_order: number;
  release_year: number | null;
}
interface Progress {
  title_id: string;
  status: string;
  season: number;
  episode: number;
}

let db: PGlite;
beforeAll(async () => {
  db = await createTestDb([USER_ID, OTHER_USER_ID]);
}, 30_000);
afterAll(() => db.close());

/** Calls a function as a signed-in user and gives back its single value. */
async function call<T>(sql: string, params: unknown[], userId = USER_ID): Promise<T> {
  const { rows } = await asUser(db, userId, (tx) => tx.query<{ value: T }>(`select ${sql} as value`, params));
  return rows[0]!.value;
}

const createSpace = (titles: object[]) =>
  call<{ id: string; space_titles: Title[]; viewing_progress: Progress[] }>('public.create_space($1, $2)', [
    'Dune',
    JSON.stringify(titles),
  ]);
const film = { title: 'Film', media_type: 'movie', watch_order: 0, release_year: 2021 };
const series = { title: 'Series', media_type: 'tv', watch_order: 1 };

const deleteTitle = (spaceId: string, titleId: string, userId?: string) =>
  call<string>('public.delete_space_title($1, $2)', [spaceId, titleId], userId);
const updateTitle = (spaceId: string, titleId: string, changes: object, userId?: string) =>
  call<Title | null>('public.update_space_title($1, $2, $3)', [spaceId, titleId, JSON.stringify(changes)], userId);

async function count(table: string, spaceId: string): Promise<number> {
  const { rows } = await db.query<{ n: number }>(`select count(*)::int as n from ${table} where space_id = $1`, [spaceId]);
  return rows[0]!.n;
}

/** Puts `updated_at` back past the trigger that always sets it to now. */
async function ageSpace(spaceId: string): Promise<void> {
  await db.exec(`set session_replication_role = replica;
    update public.spaces set updated_at = '2000-01-01' where id = '${spaceId}';
    set session_replication_role = origin;`);
}
async function isAged(spaceId: string): Promise<boolean> {
  const { rows } = await db.query<{ aged: boolean }>(
    "select updated_at < '2001-01-01' as aged from public.spaces where id = $1",
    [spaceId],
  );
  return rows[0]!.aged;
}

describe('0002 space functions', () => {
  it('starts every title at not_started (0, 0), in a new space and when it is added', async () => {
    const space = await createSpace([film, series]);
    const added = await call<{ title: Title; progress: Progress }>('public.add_space_title($1, $2)', [
      space.id,
      JSON.stringify({ title: 'Sequel', media_type: 'movie' }),
    ]);

    expect(space.space_titles.map((title) => title.title)).toEqual(['Film', 'Series']);
    expect(added.title.watch_order).toBe(2);
    const { rows } = await db.query<Progress>(
      'select title_id, status, season, episode from public.viewing_progress where space_id = $1',
      [space.id],
    );
    const start = { status: 'not_started', season: 0, episode: 0 };
    expect(rows).toHaveLength(3);
    for (const progress of [...rows, ...space.viewing_progress, added.progress]) {
      expect(progress).toMatchObject(start);
    }
  });

  it('leaves no space behind when one of its titles is refused', async () => {
    const spaces = async () => (await db.query('select id from public.spaces')).rows.length;
    const before = await spaces();
    await expect(createSpace([film, { ...series, title: ' ' }])).rejects.toThrow();
    await expect(createSpace([])).rejects.toThrow('at least one title');
    expect(await spaces()).toBe(before);
  });

  it('never deletes the last title', async () => {
    const space = await createSpace([film, series]);
    const [first, second] = space.space_titles;
    expect(await deleteTitle(space.id, first!.id)).toBe('deleted');
    expect(await deleteTitle(space.id, second!.id)).toBe('last_title');
    expect(await count('public.space_titles', space.id)).toBe(1);
  });

  it('holds the lock on the space when it decides about a delete', async () => {
    // One connection cannot run two deletes at once. What it can see is the lock that makes the second one wait:
    // a refused delete changes nothing, so only `for update` leaves this transaction's id on the row.
    const space = await createSpace([film]);
    const locked = await asUser(db, USER_ID, async (tx) => {
      await tx.query('select public.delete_space_title($1, $2)', [space.id, space.space_titles[0]!.id]);
      const { rows } = await tx.query<{ locked: boolean }>(
        'select xmax = pg_current_xact_id()::xid as locked from public.spaces where id = $1',
        [space.id],
      );
      return rows[0]!.locked;
    });
    expect(locked).toBe(true);
  });

  it('changes only the fields it got, clears on null, and moves the space up in the same step', async () => {
    const space = await createSpace([film, series]);
    const title = space.space_titles[0]!;
    await ageSpace(space.id);

    const changed = await updateTitle(space.id, title.id, { release_year: null, user_id: OTHER_USER_ID, media_type: 'tv' });

    expect(changed).toEqual({ ...title, release_year: null, updated_at: expect.any(String) });
    expect(await isAged(space.id)).toBe(false);

    await ageSpace(space.id);
    await expect(updateTitle(space.id, title.id, { watch_order: -1 })).rejects.toThrow();
    expect(await updateTitle(space.id, space.id, { title: 'No such title' })).toBeNull();
    expect(await isAged(space.id)).toBe(true);
  });

  it("does nothing to another user's space", async () => {
    const space = await createSpace([film, series]);
    const title = space.space_titles[0]!;
    await ageSpace(space.id);

    expect(await deleteTitle(space.id, title.id, OTHER_USER_ID)).toBe('not_found');
    expect(await updateTitle(space.id, title.id, { title: 'Mine' }, OTHER_USER_ID)).toBeNull();
    expect(
      await call('public.add_space_title($1, $2)', [space.id, JSON.stringify(series)], OTHER_USER_ID),
    ).toBeNull();
    expect(await count('public.space_titles', space.id)).toBe(2);
    expect(await isAged(space.id)).toBe(true);
  });

  it('runs with the rights of the caller, who must be signed in', async () => {
    for (const name of FUNCTIONS) {
      const { rows } = await db.query(
        `select prosecdef as definer, has_function_privilege('anon', oid, 'execute') as anon,
           has_function_privilege('authenticated', oid, 'execute') as signed_in
         from pg_proc where oid = $1::regprocedure`,
        [`public.${name}`],
      );
      expect(rows, name).toEqual([{ definer: false, anon: false, signed_in: true }]);
    }
  });
});

describe('visible_space_counts', () => {
  it('counts what the shared spoiler gate shows, at every marker', async () => {
    const space = await createSpace([film, series]);
    const [filmId, seriesId] = space.space_titles.map((title) => title.id) as [string, string];
    const tags = [
      [filmId, 0, 0],
      [filmId, 1, 1],
      [seriesId, 0, 0],
      [seriesId, 1, 2],
      [seriesId, 1, 10],
      [seriesId, 2, 1],
    ] as const;

    // Every debut once without a fact, and once with a fact at every tag.
    const entities: { id: string; kind: string; debutTitleId: string; debutSeason: number; debutEpisode: number }[] = [];
    const facts: { entityId: string; sourceTitleId: string; sourceSeason: number; sourceEpisode: number }[] = [];
    for (const [debutTitleId, debutSeason, debutEpisode] of tags) {
      for (const fact of [null, ...tags]) {
        const kind = entities.length % 2 ? 'character' : 'place';
        const { rows } = await db.query<{ id: string }>(
          `insert into public.entities (space_id, user_id, dedup_key, kind, lane, name, debut_title_id, debut_season, debut_episode)
           values ($1, $2, $3, $4, $5, 'x', $6, $7, $8) returning id`,
          [space.id, USER_ID, `e${entities.length}`, kind, kind === 'place' ? 'factions_places' : 'characters', debutTitleId, debutSeason, debutEpisode],
        );
        const id = rows[0]!.id;
        entities.push({ id, kind, debutTitleId, debutSeason, debutEpisode });
        if (fact) {
          facts.push({ entityId: id, sourceTitleId: fact[0], sourceSeason: fact[1], sourceEpisode: fact[2] });
          await db.query(
            `insert into public.entity_facts (entity_id, space_id, user_id, dedup_key, layer, content, confidence, source_title_id, source_season, source_episode)
             values ($1, $2, $3, $4, 'on_screen', 'x', 'confirmed', $5, $6, $7)`,
            [id, space.id, USER_ID, `f${facts.length}`, ...fact],
          );
        }
      }
    }

    const filmMarkers: ProgressInput[] = [
      { status: 'not_started', season: 0, episode: 0 },
      { status: 'watched', season: 1, episode: 1 },
    ];
    const seriesMarkers: ProgressInput[] = [
      { status: 'not_started', season: 0, episode: 0 },
      { status: 'in_progress', season: 1, episode: 1 },
      { status: 'in_progress', season: 1, episode: 2 },
      { status: 'in_progress', season: 1, episode: 10 },
      { status: 'in_progress', season: 2, episode: 1 },
      { status: 'watched', season: 9999, episode: 9999 },
    ];
    const seen = new Set<number>();
    for (const filmMarker of filmMarkers) {
      for (const seriesMarker of seriesMarkers) {
        for (const [id, marker] of [[filmId, filmMarker], [seriesId, seriesMarker]] as const) {
          await db.query('update public.viewing_progress set status = $2, season = $3, episode = $4 where title_id = $1', [
            id, marker.status, marker.season, marker.episode,
          ]);
        }
        const visible = filterSpoilerSafeGraph({
          entities,
          facts,
          edges: [],
          progressByTitle: {
            [filmId]: { ...filmMarker, mediaType: 'movie' },
            [seriesId]: { ...seriesMarker, mediaType: 'tv' },
          },
        }).entities;
        const { rows } = await asUser(db, USER_ID, (tx) =>
          tx.query('select * from public.visible_space_counts() where space_id = $1', [space.id]),
        );
        expect(rows, JSON.stringify({ filmMarker, seriesMarker })).toEqual([
          {
            space_id: space.id,
            entity_count: visible.length,
            cast_count: visible.filter((entity) => entity.kind === 'character').length,
          },
        ]);
        seen.add(visible.length);
      }
    }
    // Between 2 and 6 of the 6 tags are visible: the markers really differ, or the comparison would prove nothing.
    expect(seen.size).toBe(5);

    const other = await asUser(db, OTHER_USER_ID, (tx) => tx.query('select * from public.visible_space_counts()'));
    expect(other.rows).toEqual([]);
  });
});
