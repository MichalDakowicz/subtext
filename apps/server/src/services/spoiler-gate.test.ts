import { randomUUID } from 'node:crypto';
import {
  BriefingResponseSchema,
  CastResponseSchema,
  EntityResponseSchema,
  GraphResponseSchema,
  ListSpacesResponseSchema,
  TimelineResponseSchema,
} from '@subtext/shared';
import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { insertRows, send, serveSupabase } from '../testing/live-supabase.js';
import { createTestDb } from '../testing/test-db.js';

// Random spaces against the whole server and a real Postgres. What is visible is worked out here a second time,
// from the marker this test sets itself, and without any code of the server or of packages/shared.

const SPACES = 15;
const MARKERS = 5;

let db: PGlite;
beforeAll(async () => {
  db = await createTestDb([]);
}, 30_000);
afterAll(() => db.close());
beforeEach(() => serveSupabase(db));

/** Always the same numbers for a seed, so a failure can be repeated. */
function randomFrom(seed: number) {
  let state = seed;
  const next = () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
  const int = (max: number) => Math.floor(next() * (max + 1));
  const pick = <T>(list: readonly T[]): T => list[int(list.length - 1)]!;
  return { int, pick, some: <T>(list: readonly T[]) => list.filter(() => next() < 0.4) };
}
type Random = ReturnType<typeof randomFrom>;

type Tag = [titleId: string, season: number, episode: number];
type Marker = [season: number, episode: number];

/** Every text is one of a kind, so finding it in an answer says exactly which field of which row got out. */
const word = (field: string) => `${field}-${randomUUID()}`;
const ids = (rows: readonly { id: string }[]) => rows.map((row) => row.id).sort();
const newId = (): string => randomUUID();

function randomRows(random: Random, titles: readonly { id: string; media_type: string }[]) {
  const tag = (): Tag => {
    const title = random.pick(titles);
    if (random.int(4) === 0) return [title.id, 0, 0];
    return title.media_type === 'movie' ? [title.id, 1, 1] : [title.id, 1 + random.int(2), 1 + random.int(10)];
  };
  const source = () => {
    const [source_title_id, source_season, source_episode] = tag();
    return { source_title_id, source_season, source_episode, source_url: `https://example.com/${word('url')}` };
  };
  const many = <T>(max: number, make: () => T) => Array.from({ length: random.int(max) }, make);
  const confidence = () => random.pick(['confirmed', 'interpretation']);
  const row = () => ({ id: newId(), dedup_key: word('key') });

  const entities = many(12, () => {
    const [debut_title_id, debut_season, debut_episode] = tag();
    const [kind, lane] = random.pick([
      ['character', 'characters'],
      ['character', 'characters'],
      ['place', 'factions_places'],
      ['glossary', 'glossary'],
    ] as const);
    return {
      ...row(), kind, lane, debut_title_id, debut_season, debut_episode,
      name: word('name'), subtitle: word('subtitle'), department: word('department'), actor_name: word('actor'),
    };
  });
  const ids = entities.map((entity) => entity.id);
  // Lists of ids have no foreign key: they can point to what is hidden, in another title, or long gone.
  const links = () => [...random.some(ids), ...random.some([newId()])];
  const facts = ids.length === 0 ? [] : many(25, () => ({
    ...row(), entity_id: random.pick(ids), ...source(), content: word('content'), confidence: confidence(),
    layer: random.pick(['on_screen', 'subtext', 'visual_cue']), source_label: word('label'), source_timestamp: word('time'),
  }));
  // Among a few, so that several join the same pair.
  const ends = ids.slice(0, 4);
  const edges = ends.length < 2 ? [] : many(20, () => {
    const from_entity_id = random.pick(ends);
    return {
      ...row(), from_entity_id, to_entity_id: random.pick(ends.filter((id) => id !== from_entity_id)), ...source(),
      label: word('edge'), explanation: word('explanation'), confidence: confidence(),
    };
  });
  const beats: { id: string; title_id: string; season: number; episode: number; cause_beat_id: string | null }[] = [];
  for (let left = random.int(10); left > 0; left--) {
    const [title_id, season, episode] = tag();
    beats.push({
      ...row(), title_id, season, episode, cause_beat_id: random.pick([null, ...beats.map((beat) => beat.id)]),
      ...{ title: word('beat'), summary: word('summary'), subtext: word('subtext'), linked_entity_ids: links() },
      ...{ chronology_index: random.int(100) / 8, confidence: confidence() },
    });
  }
  // One briefing per place and mode.
  const briefings = Object.values(
    Object.fromEntries(many(8, tag).map(([title_id, season, episode]) => [
      `${title_id} ${season} ${episode}`,
      {
        id: newId(), title_id, season, episode, mode: random.pick(['prepare', 'debrief']),
        summary: word('briefing'), watch_order_notes: word('notes'), spotlight_entity_ids: links(),
      },
    ])),
  );
  return { entities, facts, edges, beats, briefings };
}
type Rows = ReturnType<typeof randomRows>;
const everyRow = (rows: Rows): { id: string }[] => [
  ...rows.entities, ...rows.facts, ...rows.edges, ...rows.beats, ...rows.briefings,
];

/** The rule of tech.md in its own words. */
function whatIsVisible(rows: Rows, markers: ReadonlyMap<string, Marker>) {
  const reached = (titleId: string, season: number, episode: number) => {
    const [markerSeason, markerEpisode] = markers.get(titleId)!;
    return season < markerSeason || (season === markerSeason && episode <= markerEpisode);
  };
  const bySource = (row: { source_title_id: string; source_season: number; source_episode: number }) =>
    reached(row.source_title_id, row.source_season, row.source_episode);
  const byEpisode = (row: { title_id: string; season: number; episode: number }) =>
    reached(row.title_id, row.season, row.episode);

  const facts = rows.facts.filter(bySource);
  const debuted = new Set(
    rows.entities.filter((e) => reached(e.debut_title_id, e.debut_season, e.debut_episode)).map((e) => e.id),
  );
  const entities = rows.entities.filter((e) => debuted.has(e.id) || facts.some((fact) => fact.entity_id === e.id));
  const ids = new Set(entities.map((entity) => entity.id));
  return {
    reached, debuted, entities, facts,
    edges: rows.edges.filter((edge) => bySource(edge) && ids.has(edge.from_entity_id) && ids.has(edge.to_entity_id)),
    beats: rows.beats.filter(byEpisode),
    briefings: rows.briefings.filter(byEpisode),
  };
}

/** Every id and every text of what is hidden, all keys, and what visible rows still have to keep to themselves. */
function secretsOf(rows: Rows, visible: ReturnType<typeof whatIsVisible>): string[] {
  const all = everyRow(rows);
  const shown = new Set(ids(everyRow(visible)));
  const isReference = /_id$|_ids$/;
  const texts = (row: object) =>
    Object.entries(row).flatMap(([field, value]) =>
      typeof value === 'string' && !isReference.test(field) && /-[0-9a-f]{4}-/.test(value) ? [value] : [],
    );
  return [
    ...all.filter((row) => !shown.has(row.id)).flatMap(texts),
    ...all.flatMap((row) => ('dedup_key' in row ? [String(row.dedup_key)] : [])),
    ...visible.entities.filter((e) => !visible.debuted.has(e.id)).flatMap((e) => [e.subtitle, e.department]),
  ];
}

it('lets nothing hidden out of any read route, shows all the rest, and gives the same answer again after moving on and back', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const seen = { hidden: 0, visible: 0, borrowedDebut: 0, cutCause: 0, history: 0 };

  for (let seed = 1; seed <= SPACES; seed++) {
    const random = randomFrom(seed);
    const userId = randomUUID();
    await db.query('insert into auth.users (id) values ($1)', [userId]);
    const created = await send(userId, 'POST', '/api/spaces', {
      name: 'Space',
      titles: Array.from({ length: 1 + random.int(3) }, () => ({
        title: 'Title', mediaType: random.pick(['movie', 'tv', 'tv']), watchOrder: random.int(2),
      })),
    });
    const { space } = created.json();
    const titles = space.titles.map((t: { id: string; mediaType: string }) => ({ id: t.id, media_type: t.mediaType }));
    const rows = randomRows(random, titles);
    const owned = <T extends object>(list: readonly T[]) => list.map((row) => ({ ...row, space_id: space.id, user_id: userId }));
    await insertRows(db, 'entities', owned(rows.entities));
    await insertRows(db, 'entity_facts', owned(rows.facts));
    await insertRows(db, 'edges', owned(rows.edges));
    await insertRows(db, 'timeline_beats', owned(rows.beats));
    await insertRows(db, 'space_briefings', owned(rows.briefings));

    const markers = new Map<string, Marker>(titles.map((title: { id: string }) => [title.id, [0, 0]]));
    const moveTo = async (next: ReadonlyMap<string, Marker>) => {
      for (const title of titles) {
        const [season, episode] = next.get(title.id)!;
        const end = title.media_type === 'movie' ? 1 : 9999;
        const status = season === 0 ? 'not_started' : season === end ? 'watched' : 'in_progress';
        const res = await send(userId, 'PUT', `/api/spaces/${space.id}/titles/${title.id}/progress`,
          status === 'in_progress' ? { status, season, episode } : { status });
        expect(res.status, res.text).toBe(200);
      }
    };
    const read = async () => {
      const routes = ['graph', 'timeline', 'briefing', 'cast', ...rows.entities.map((entity) => `entities/${entity.id}`)];
      const answers: Record<string, Awaited<ReturnType<typeof send>>> = {};
      for (const route of routes) {
        answers[route] = await send(userId, 'GET', `/api/spaces/${space.id}/${route}`);
      }
      return answers;
    };
    const textOf = (answers: Awaited<ReturnType<typeof read>>) =>
      Object.fromEntries(Object.entries(answers).map(([route, answer]) => [route, answer.text]));

    let before: { markers: ReadonlyMap<string, Marker>; answers: Record<string, string> } | undefined;
    for (let step = 0; step < MARKERS; step++) {
      for (const title of titles) {
        const places: Marker[] = title.media_type === 'movie'
          ? [[0, 0], [1, 1]]
          : [[0, 0], [1 + random.int(2), 1 + random.int(10)], [1 + random.int(2), 1 + random.int(10)], [9999, 9999]];
        markers.set(title.id, random.pick(places));
      }
      await moveTo(markers);
      const where = `seed ${seed}, step ${step}`;
      const visible = whatIsVisible(rows, markers);
      const answers = await read();
      const list = await send(userId, 'GET', '/api/spaces');

      // Nothing hidden, anywhere. An id in the question comes back in no answer either.
      const everything = [...Object.values(answers), list].map((answer) => answer.text).join('\n');
      const secrets = secretsOf(rows, visible);
      expect(secrets.filter((secret) => everything.includes(secret)), where).toEqual([]);
      const shown = new Set(ids(everyRow(visible)));
      const hiddenIds = ids(everyRow(rows)).filter((id) => !shown.has(id));
      expect(hiddenIds.filter((id) => everything.includes(id)), where).toEqual([]);
      seen.hidden += hiddenIds.length;

      // Everything that is visible is there, and no field beside the ones the contract names.
      const graph = GraphResponseSchema.parse(answers.graph!.json());
      const timeline = TimelineResponseSchema.parse(answers.timeline!.json());
      const briefing = BriefingResponseSchema.parse(answers.briefing!.json());
      const cast = CastResponseSchema.parse(answers.cast!.json());
      expect([graph, timeline, briefing, cast]).toEqual(
        [answers.graph, answers.timeline, answers.briefing, answers.cast].map((answer) => answer!.json()),
      );
      const onCanvas = visible.entities.filter((entity) => entity.kind !== 'glossary').map((entity) => entity.id);
      expect(ids(graph.entities), where).toEqual([...onCanvas].sort());
      expect(ids([...graph.entities, ...briefing.glossary].flatMap((entity) => entity.facts)), where).toEqual(ids(visible.facts));
      expect(ids(graph.edges.flatMap((edge) => [edge, ...edge.history])), where).toEqual(
        ids(visible.edges.filter((edge) => onCanvas.includes(edge.from_entity_id) && onCanvas.includes(edge.to_entity_id))),
      );
      expect(ids(timeline.beats), where).toEqual(ids(visible.beats));
      expect(ids(briefing.briefings), where).toEqual(ids(visible.briefings));
      seen.visible += visible.facts.length;
      seen.history += graph.edges.filter((edge) => edge.history.length > 0).length;

      // The debut on a card is one the user has reached, and the card says when it is only an interpretation.
      for (const entity of [...graph.entities, ...briefing.glossary]) {
        expect(visible.reached(entity.debutTitleId, entity.debutSeason, entity.debutEpisode), where).toBe(true);
        const confident = visible.facts.filter((fact) => fact.entity_id === entity.id);
        const onlyGuesses = confident.length > 0 && confident.every((fact) => fact.confidence === 'interpretation');
        expect(entity.confidence, where).toBe(onlyGuesses ? 'interpretation' : 'confirmed');
        seen.borrowedDebut += visible.debuted.has(entity.id) ? 0 : 1;
      }
      for (const beat of visible.beats) {
        const isCauseVisible = visible.beats.some((other) => other.id === beat.cause_beat_id);
        expect(timeline.beats.find((other) => other.id === beat.id)?.causeBeatId, where).toBe(isCauseVisible ? beat.cause_beat_id : null);
        seen.cutCause += beat.cause_beat_id && !isCauseVisible ? 1 : 0;
      }

      // By id: the card, or a 404 that is the same for all.
      for (const entity of rows.entities) {
        const answer = answers[`entities/${entity.id}`]!;
        if (visible.entities.includes(entity)) {
          expect(EntityResponseSchema.parse(answer.json()).entity?.id).toBe(entity.id);
        } else {
          expect([answer.status, answer.text], where).toEqual([404, '{"error":"Not found"}']);
        }
      }

      // What is hidden shows only as a number, the same on every route.
      const locked = graph.locked.reduce((sum, title) => sum + title.count, 0);
      expect(locked, where).toBe(hiddenIds.length);
      for (const answer of [timeline, briefing, cast]) {
        expect(answer.locked).toEqual(graph.locked);
      }

      // The counts on the library card come from SQL (0002), the rest from the gate. They have to agree.
      const card = ListSpacesResponseSchema.parse(list.json()).spaces[0]!;
      expect(card.counts, where).toEqual({
        entities: graph.entities.length + briefing.glossary.length,
        cast: cast.cast.length,
      });

      // Back to the marker before: exactly the answers from then.
      if (before) {
        await moveTo(before.markers);
        expect(textOf(await read()), where).toEqual(before.answers);
        await moveTo(markers);
      }
      before = { markers: new Map(markers), answers: textOf(answers) };
    }
  }

  // The random spaces really had every case in them, or the checks above would prove nothing.
  for (const [what, count] of Object.entries(seen)) {
    expect(count, what).toBeGreaterThan(20);
  }
}, 120_000);
