import { randomUUID } from 'node:crypto';
import {
  AddTitleResponseSchema,
  ApiErrorSchema,
  BeatResponseSchema,
  BriefingResponseSchema,
  CastResponseSchema,
  DeletedResponseSchema,
  EdgeResponseSchema,
  EntityResponseSchema,
  FactResponseSchema,
  GraphResponseSchema,
  ListSpacesResponseSchema,
  ProgressResponseSchema,
  SavedResponseSchema,
  SpaceEventSchema,
  SpaceResponseSchema,
  SpaceVersionResponseSchema,
  TimelineResponseSchema,
  TitleResponseSchema,
} from '@subtext/shared';
import type { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import type { z } from 'zod';
import { insertRows, send, serveSupabase, spaceRoutes } from '../testing/live-supabase.js';
import { createTestDb } from '../testing/test-db.js';

// Random spaces against the whole server and a real Postgres. What is visible is worked out here a second time,
// from the marker this test sets itself, and without any code of the server or of packages/shared.

const SPACES = 15;
const MARKERS = 5;

const SPACE = '/api/spaces/:id';
/** What each route may say when it works. A new route has to be added here, and asked in the test. */
const ANSWERS: Record<string, z.ZodType> = {
  [`GET ${SPACE}`]: SpaceResponseSchema,
  [`PATCH ${SPACE}`]: SpaceResponseSchema,
  [`DELETE ${SPACE}`]: DeletedResponseSchema,
  [`POST ${SPACE}/titles`]: AddTitleResponseSchema,
  [`PATCH ${SPACE}/titles/:titleId`]: TitleResponseSchema,
  [`DELETE ${SPACE}/titles/:titleId`]: DeletedResponseSchema,
  [`PUT ${SPACE}/titles/:titleId/progress`]: ProgressResponseSchema,
  [`GET ${SPACE}/graph`]: GraphResponseSchema,
  [`GET ${SPACE}/timeline`]: TimelineResponseSchema,
  [`GET ${SPACE}/briefing`]: BriefingResponseSchema,
  [`GET ${SPACE}/cast`]: CastResponseSchema,
  [`GET ${SPACE}/version`]: SpaceVersionResponseSchema,
  [`GET ${SPACE}/events`]: SpaceEventSchema,
  [`PUT ${SPACE}/positions`]: SavedResponseSchema,
  [`POST ${SPACE}/entities`]: EntityResponseSchema,
  [`GET ${SPACE}/entities/:entityId`]: EntityResponseSchema,
  [`PATCH ${SPACE}/entities/:entityId`]: EntityResponseSchema,
  [`DELETE ${SPACE}/entities/:entityId`]: DeletedResponseSchema,
  [`POST ${SPACE}/entities/:entityId/facts`]: FactResponseSchema,
  [`PATCH ${SPACE}/facts/:factId`]: FactResponseSchema,
  [`DELETE ${SPACE}/facts/:factId`]: DeletedResponseSchema,
  [`POST ${SPACE}/edges`]: EdgeResponseSchema,
  [`PATCH ${SPACE}/edges/:edgeId`]: EdgeResponseSchema,
  [`DELETE ${SPACE}/edges/:edgeId`]: DeletedResponseSchema,
  [`POST ${SPACE}/beats`]: BeatResponseSchema,
  [`PATCH ${SPACE}/beats/:beatId`]: BeatResponseSchema,
  [`DELETE ${SPACE}/beats/:beatId`]: DeletedResponseSchema,
};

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
    if (title.media_type === 'tv' && random.int(4) === 0) return [title.id, 0, 1 + random.int(2)];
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
    if (season === 0 && episode > 0) return markerSeason === 9999;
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
  const debutOf = (id: string) => rows.entities.find((entity) => entity.id === id)!.debut_title_id;
  /** The title to go on with, for each hidden row. */
  const hiddenBy = [
    ...rows.entities.filter((e) => !ids.has(e.id)).map((e) => e.debut_title_id),
    ...rows.facts.filter((fact) => !bySource(fact)).map((fact) => fact.source_title_id),
    ...rows.edges.flatMap((edge) => {
      if (!bySource(edge)) return [edge.source_title_id];
      const end = [edge.from_entity_id, edge.to_entity_id].find((id) => !ids.has(id));
      return end ? [debutOf(end)] : [];
    }),
    ...[...rows.beats, ...rows.briefings].filter((row) => !byEpisode(row)).map((row) => row.title_id),
  ];
  return {
    reached, debuted, hiddenBy, entities, facts,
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

it('lets nothing hidden out of any answer, shows all the rest, and is the same again after moving on and back', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const seen = { hidden: 0, visible: 0, borrowedDebut: 0, cutCause: 0, history: 0, special: 0, waitingEdge: 0, refused: 0 };
  const worked = new Set<string>();
  expect(Object.keys(ANSWERS).sort()).toEqual(spaceRoutes());

  for (let seed = 1; seed <= SPACES; seed++) {
    const random = randomFrom(seed);
    const userId = newId();
    await db.query('insert into auth.users (id) values ($1)', [userId]);
    const created = await send(userId, 'POST', '/api/spaces', {
      name: 'Space',
      titles: Array.from({ length: 1 + random.int(3) }, () => ({
        title: 'Title', mediaType: random.pick(['movie', 'tv', 'tv']), watchOrder: random.int(2),
      })),
    });
    const { space } = created.json();
    const titles: { id: string; media_type: string }[] = space.titles.map((t: { id: string; mediaType: string }) => ({
      id: t.id, media_type: t.mediaType,
    }));
    const rows = randomRows(random, titles);
    const owned = <T extends object>(list: readonly T[]) => list.map((row) => ({ ...row, space_id: space.id, user_id: userId }));
    await insertRows(db, 'entities', owned(rows.entities));
    await insertRows(db, 'entity_facts', owned(rows.facts));
    await insertRows(db, 'edges', owned(rows.edges));
    await insertRows(db, 'timeline_beats', owned(rows.beats));
    await insertRows(db, 'space_briefings', owned(rows.briefings));

    /** Every answer since the marker was moved. */
    let said: { route: string; text: string }[] = [];
    /** `[METHOD, path below the space, id in the path, body]`. Each answer has the fields of the contract and no other. */
    const ask = async (method: string, path: string, id = '', body?: unknown) => {
      const route = `${method} ${SPACE}${path}`;
      const answer = await send(userId, method, route.slice(method.length + 1).replace(':id', space.id).replace(/:\w+/, id), body);
      const json = path === '/events' ? JSON.parse(answer.text.replace(/^data: /, '')) : answer.json();
      const contract = answer.status < 300 ? ANSWERS[route]! : ApiErrorSchema;
      expect(contract.parse(json), `${route}: ${answer.text}`).toEqual(json);
      said.push({ route, text: answer.text });
      if (answer.status < 300) worked.add(route);
      return { ...answer, json: () => json };
    };
    const expectNoSecrets = (secrets: readonly string[], where: string) => {
      for (const { route, text } of said) {
        expect(secrets.filter((secret) => text.includes(secret)), `${where}, ${route}`).toEqual([]);
      }
    };

    let markers: ReadonlyMap<string, Marker> = new Map(titles.map((title) => [title.id, [0, 0]]));
    const put = (title: { id: string; media_type: string }, [season, episode]: Marker) => {
      const status = season === 0 ? 'not_started' : season === (title.media_type === 'movie' ? 1 : 9999) ? 'watched' : 'in_progress';
      return ask('PUT', '/titles/:titleId/progress', title.id, status === 'in_progress' ? { status, season, episode } : { status });
    };
    const moveTo = async (next: ReadonlyMap<string, Marker>) => {
      for (const title of titles) {
        const answer = await put(title, next.get(title.id)!);
        expect(answer.status, answer.text).toBe(200);
      }
      said = [];
    };
    const read = async () => {
      const answers: Record<string, Awaited<ReturnType<typeof ask>>> = {};
      for (const view of ['graph', 'timeline', 'briefing', 'cast']) {
        answers[view] = await ask('GET', `/${view}`);
      }
      for (const { id } of rows.entities) {
        answers[id] = await ask('GET', '/entities/:entityId', id);
      }
      return answers;
    };
    const textOf = (answers: Awaited<ReturnType<typeof read>>) =>
      Object.fromEntries(Object.entries(answers).map(([route, answer]) => [route, answer.text]));

    let before: { markers: ReadonlyMap<string, Marker>; answers: Record<string, string> } | undefined;
    for (let step = 0; step < MARKERS; step++) {
      markers = new Map(titles.map((title) => [
        title.id,
        random.pick<Marker>(title.media_type === 'movie'
          ? [[0, 0], [1, 1]]
          : [[0, 0], [1 + random.int(2), 1 + random.int(10)], [1 + random.int(2), 1 + random.int(10)], [9999, 9999]]),
      ]));
      await moveTo(markers);
      const where = `seed ${seed}, step ${step}`;
      const visible = whatIsVisible(rows, markers);
      const shown = new Set(ids(everyRow(visible)));
      const hiddenIds = ids(everyRow(rows)).filter((id) => !shown.has(id));
      const answers = await read();
      const list = await send(userId, 'GET', '/api/spaces');
      said.push({ route: 'GET /api/spaces', text: list.text });

      expectNoSecrets([...secretsOf(rows, visible), ...hiddenIds], where);
      seen.hidden += hiddenIds.length;

      // Everything that is visible is there.
      const graph = GraphResponseSchema.parse(answers.graph!.json());
      const timeline = TimelineResponseSchema.parse(answers.timeline!.json());
      const briefing = BriefingResponseSchema.parse(answers.briefing!.json());
      const cast = CastResponseSchema.parse(answers.cast!.json());
      const onCanvas = visible.entities.filter((entity) => entity.kind !== 'glossary').map((entity) => entity.id);
      expect(ids(graph.entities), where).toEqual([...onCanvas].sort());
      expect(ids([...graph.entities, ...briefing.glossary].flatMap((entity) => entity.facts)), where).toEqual(ids(visible.facts));
      expect(ids(graph.edges.flatMap((edge) => [edge, ...edge.history])), where).toEqual(
        ids(visible.edges.filter((edge) => onCanvas.includes(edge.from_entity_id) && onCanvas.includes(edge.to_entity_id))),
      );
      expect(ids(timeline.beats), where).toEqual(ids(visible.beats));
      expect(ids(briefing.briefings), where).toEqual(ids(visible.briefings));
      seen.visible += visible.facts.length;
      seen.special += visible.facts.filter((fact) => fact.source_season === 0 && fact.source_episode > 0).length;
      seen.history += graph.edges.filter((edge) => edge.history.length > 0).length;

      // The debut on a card is one the user has reached, and the card says when it is only an interpretation.
      for (const entity of [...graph.entities, ...briefing.glossary]) {
        expect(visible.reached(entity.debutTitleId, entity.debutSeason, entity.debutEpisode), where).toBe(true);
        const own = visible.facts.filter((fact) => fact.entity_id === entity.id);
        const onlyGuesses = own.length > 0 && own.every((fact) => fact.confidence === 'interpretation');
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
        const answer = answers[entity.id]!;
        if (visible.entities.includes(entity)) {
          expect(answer.json().entity.id).toBe(entity.id);
        } else {
          expect([answer.status, answer.text], where).toEqual([404, '{"error":"Not found"}']);
        }
      }

      // What is hidden shows only as a number under the title that hides it, the same on every route.
      const expected = Object.fromEntries(titles.map(({ id }) => [id, visible.hiddenBy.filter((by) => by === id).length]));
      for (const answer of [graph, timeline, briefing, cast]) {
        expect(Object.fromEntries(answer.locked.map(({ titleId, count }) => [titleId, count])), where).toEqual(expected);
      }
      for (const edge of rows.edges.filter(({ id }) => !shown.has(id))) {
        seen.waitingEdge += visible.reached(edge.source_title_id, edge.source_season, edge.source_episode) ? 1 : 0;
      }

      // The counts on the library card come from SQL, the rest from the gate. They have to agree.
      expect(ListSpacesResponseSchema.parse(list.json()).spaces[0]!.counts, where).toEqual({
        entities: graph.entities.length + briefing.glossary.length,
        cast: cast.cast.length,
      });

      // Back to the marker before: exactly the answers from then.
      if (before) {
        await moveTo(before.markers);
        expect(textOf(await read()), where).toEqual(before.answers);
        await moveTo(markers);
      }
      before = { markers, answers: textOf(answers) };
    }

    // Now every other route, at the last marker: with visible and hidden records, what works and what is refused.
    const where = `seed ${seed}, writes`;
    const visible = whatIsVisible(rows, markers);
    const shown = new Set(ids(everyRow(visible)));
    const secrets = [...secretsOf(rows, visible), ...ids(everyRow(rows)).filter((id) => !shown.has(id))];
    const isHidden = ({ id }: { id: string }) => !shown.has(id);
    /** What the user writes down for later must not come back either. */
    const later = (field: string) => {
      const text = word(field);
      secrets.push(text);
      return text;
    };
    const ahead = titles.find((title) => markers.get(title.id)![0] < (title.media_type === 'movie' ? 1 : 9999));
    const place = (title: { id: string; media_type: string }, isAhead: boolean) =>
      isAhead ? { sourceTitleId: title.id, sourceSeason: title.media_type === 'movie' ? 1 : 99, sourceEpisode: 1 }
        : { sourceTitleId: title.id, sourceSeason: 0, sourceEpisode: 0 };
    const now = { confidence: 'confirmed', ...place(titles[0]!, false) };
    const entityOf = (name: string, { sourceTitleId, sourceSeason, sourceEpisode }: ReturnType<typeof place>) => ({
      kind: 'character', name, debutTitleId: sourceTitleId, debutSeason: sourceSeason, debutEpisode: sourceEpisode,
    });
    const beatOf = (title: string, { sourceTitleId, sourceSeason, sourceEpisode }: ReturnType<typeof place>) => ({
      titleId: sourceTitleId, season: sourceSeason, episode: sourceEpisode, title, summary: title, confidence: 'confirmed',
    });

    await ask('GET', '');
    await ask('GET', '/version');
    await ask('GET', '/events');
    await ask('PATCH', '', '', { mode: 'debrief' });
    for (const title of titles) {
      await ask('PATCH', '/titles/:titleId', title.id, { title: 'Renamed' });
      await put(title, markers.get(title.id)!);
    }
    for (const entity of rows.entities) {
      const hidesFacts = rows.facts.some((fact) => fact.entity_id === entity.id && isHidden(fact));
      const hidesEdges = rows.edges.some((edge) => [edge.from_entity_id, edge.to_entity_id].includes(entity.id) && isHidden(edge));
      await ask('PATCH', '/entities/:entityId', entity.id, { name: entity.name });
      await ask('PUT', '/positions', '', { positions: [{ entityId: entity.id, x: 1, y: 1 }] });
      await ask('POST', '/entities/:entityId/facts', entity.id, { layer: 'subtext', content: word('mine'), ...now, sourceSeason: 0.5 });
      if (ahead) {
        await ask('POST', '/entities/:entityId/facts', entity.id, {
          layer: 'subtext', content: later('mine'), confidence: 'confirmed', ...place(ahead, true),
        });
      }
      if (!visible.debuted.has(entity.id)) {
        const { sourceTitleId, sourceSeason, sourceEpisode } = now;
        await ask('PATCH', '/entities/:entityId', entity.id, { subtitle: 'Mine' });
        await ask('PATCH', '/entities/:entityId', entity.id, {
          debutTitleId: sourceTitleId, debutSeason: sourceSeason, debutEpisode: sourceEpisode, name: 'Moved',
        });
      }
      if (isHidden(entity) || !visible.debuted.has(entity.id) || hidesFacts || hidesEdges) {
        const answer = await ask('DELETE', '/entities/:entityId', entity.id, {});
        expect(answer.status, where).toBe(isHidden(entity) ? 404 : 409);
        seen.refused += answer.status === 409 ? 1 : 0;
      }
    }
    for (const row of [...rows.facts, ...rows.edges]) {
      const [path, id] = 'content' in row ? ['/facts/:factId', row.id] : ['/edges/:edgeId', row.id];
      // The whole form as it was: also where the series has no such special, as far as anybody told the server.
      const answer = await ask('PATCH', path!, id, {
        confidence: row.confidence, sourceTitleId: row.source_title_id, sourceSeason: row.source_season, sourceEpisode: row.source_episode,
      });
      expect(answer.status, where).toBe(isHidden(row) ? 404 : 200);
      if (isHidden(row)) await ask('DELETE', path!, id);
    }
    for (const beat of rows.beats) {
      const answer = await ask('PATCH', '/beats/:beatId', beat.id, { titleId: beat.title_id, season: beat.season, episode: beat.episode });
      expect(answer.status, where).toBe(isHidden(beat) ? 404 : 200);
      if (isHidden(beat) || rows.beats.some((other) => other.cause_beat_id === beat.id && isHidden(other))) {
        expect((await ask('DELETE', '/beats/:beatId', beat.id, {})).status, where).toBe(isHidden(beat) ? 404 : 409);
      }
      await ask('POST', '/beats', '', { ...beatOf('Mine', now), causeBeatId: beat.id, season: 0.5 });
    }

    // Own records: made, moved past the marker, and deleted.
    const one = (await ask('POST', '/entities', '', entityOf('One', now))).json().entity.id;
    const two = (await ask('POST', '/entities', '', entityOf('Two', now))).json().entity.id;
    const fact = (await ask('POST', '/entities/:entityId/facts', one, { layer: 'subtext', content: 'Mine', ...now })).json().fact.id;
    const edge = (await ask('POST', '/edges', '', { fromEntityId: one, toEntityId: two, label: 'Mine', ...now })).json().edge.id;
    const beat = (await ask('POST', '/beats', '', beatOf('Mine', now))).json().beat.id;
    for (const entity of visible.entities) {
      if (ahead) {
        await ask('POST', '/edges', '', {
          fromEntityId: one, toEntityId: entity.id, label: later('mine'), confidence: 'confirmed', ...place(ahead, true),
        });
      }
    }
    if (ahead) {
      const then = place(ahead, true);
      await ask('POST', '/entities', '', entityOf(later('mine'), then));
      await ask('POST', '/beats', '', { ...beatOf(later('mine'), then), causeBeatId: beat });
      await ask('PATCH', '/facts/:factId', fact, { content: later('mine'), ...then });
      expect((await ask('DELETE', '/beats/:beatId', beat, {})).status, where).toBe(409);
      expect((await ask('DELETE', '/entities/:entityId', one, {})).status, where).toBe(409);
    } else {
      await ask('DELETE', '/facts/:factId', fact);
    }
    await ask('DELETE', '/edges/:edgeId', edge);
    await ask('DELETE', '/beats/:beatId', beat, { confirmHidden: true });
    await ask('DELETE', '/entities/:entityId', one, { confirmHidden: true });
    await ask('DELETE', '/entities/:entityId', two, { confirmHidden: true });

    // Without the hidden rows the answers are the same, so nothing in them comes from there: no order, no choice, no
    // number but `locked`. The own records that are left are all hidden too.
    const open = (answers: Awaited<ReturnType<typeof read>>) =>
      Object.values(answers).map((answer) => ({ ...answer.json(), locked: null }));
    const withHidden = open(await read());
    for (const table of ['entities', 'entity_facts', 'edges', 'timeline_beats', 'space_briefings']) {
      const own = table === 'space_briefings' ? '' : "or dedup_key like 'manual:%'";
      await db.query(`delete from public.${table} where space_id = $1 and (id = any($2) ${own})`, [
        space.id, ids(everyRow(rows)).filter((id) => !shown.has(id)),
      ]);
    }
    await db.query('update public.entities set subtitle = null, department = null where space_id = $1 and not id = any($2)', [
      space.id, [...visible.debuted],
    ]);
    const without = await read();
    expect(open(without), where).toEqual(withHidden);
    expect(without.graph!.json().locked.every(({ count }: { count: number }) => count === 0), where).toBe(true);

    await ask('POST', '/titles', '', { title: 'Another', mediaType: 'tv' });
    await ask('DELETE', '/titles/:titleId', titles[0]!.id);
    await ask('DELETE', '');
    expectNoSecrets(secrets, where);
  }

  // Every route has worked, and the random spaces really had every case in them, or the checks above would prove nothing.
  expect([...worked].sort()).toEqual(spaceRoutes());
  for (const [what, count] of Object.entries(seen)) {
    expect(count, what).toBeGreaterThan(10);
  }
}, 120_000);
