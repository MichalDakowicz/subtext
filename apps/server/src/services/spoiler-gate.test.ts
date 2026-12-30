import { randomUUID } from 'node:crypto';
import {
  AddTitleResponseSchema,
  ApiErrorSchema,
  AskResponseSchema,
  AskStoppedResponseSchema,
  BeatResponseSchema,
  BriefingResponseSchema,
  CastResponseSchema,
  CastSyncResponseSchema,
  DeletedResponseSchema,
  EdgeResponseSchema,
  EntityResponseSchema,
  FactResponseSchema,
  GraphResponseSchema,
  ListSpacesResponseSchema,
  ProgressResponseSchema,
  ResearchPlanResponseSchema,
  ResearchResponseSchema,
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
import { AI_ANSWERS, serveAi } from '../testing/fake-ai.js';
import { callTool, insertRows, send, serveSupabase, spaceRoutes } from '../testing/live-supabase.js';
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
  [`POST ${SPACE}/cast/sync`]: CastSyncResponseSchema,
  [`GET ${SPACE}/research`]: ResearchResponseSchema,
  [`GET ${SPACE}/research/plan`]: ResearchPlanResponseSchema,
  [`POST ${SPACE}/research`]: ResearchResponseSchema,
  [`POST ${SPACE}/research/stop`]: ResearchResponseSchema,
  [`POST ${SPACE}/ask`]: AskResponseSchema,
  [`POST ${SPACE}/ask/stop`]: AskStoppedResponseSchema,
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
beforeEach(() =>
  serveSupabase(db, undefined, {
    '/movie/7/credits': { cast: [{ id: 8, name: 'Jo Doe', character: 'Ada', profile_path: '/ada.jpg' }] },
  }),
);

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
  const wordAt = (title_id: string, season: number, episode: number) => {
    const isFilm = titles.find((title) => title.id === title_id)!.media_type === 'movie';
    return `${word('key')}-${season === 0 && episode === 0 ? 'before' : isFilm ? 'film' : `s${season}e${episode}`}`;
  };
  const noteRow = <T extends ReturnType<typeof source>>(place: T) => ({
    id: newId(), dedup_key: wordAt(place.source_title_id, place.source_season, place.source_episode), ...place,
  });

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
      ...random.pick([{ tmdb_person_id: null, actor_profile_path: null }, { tmdb_person_id: 1 + random.int(1e6), actor_profile_path: word('face') }]),
    };
  });
  const ids = entities.map((entity) => entity.id);
  // Lists of ids have no foreign key: they can point to what is hidden, in another title, or long gone.
  const links = () => [...random.some(ids), ...random.some([newId()])];
  const facts = ids.length === 0 ? [] : many(25, () => ({
    ...noteRow(source()), entity_id: random.pick(ids), content: word('content'), confidence: confidence(),
    layer: random.pick(['on_screen', 'subtext', 'visual_cue']), source_label: word('label'), source_timestamp: word('time'),
  }));
  // Among a few, so that several join the same pair.
  const ends = ids.slice(0, 4);
  const edges = ends.length < 2 ? [] : many(20, () => {
    const from_entity_id = random.pick(ends);
    return {
      ...noteRow(source()), from_entity_id, to_entity_id: random.pick(ends.filter((id) => id !== from_entity_id)),
      label: word('edge'), explanation: word('explanation'), confidence: confidence(),
    };
  });
  const beats: { id: string; dedup_key: string; title_id: string; season: number; episode: number; cause_beat_id: string | null }[] = [];
  for (let left = random.int(10); left > 0; left--) {
    const [title_id, season, episode] = tag();
    beats.push({
      ...{ id: newId(), dedup_key: wordAt(title_id, season, episode) }, title_id, season, episode, cause_beat_id: random.pick([null, ...beats.map((beat) => beat.id)]),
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

/** What an AI must not get to read: the same, but it knows the notes by their keys. Nor what TMDB said, nor where a note is from. */
function secretsOfPrompt(rows: Rows, visible: ReturnType<typeof whatIsVisible>): string[] {
  const readable = new Set([...visible.entities, ...visible.facts, ...visible.edges, ...visible.beats].map((row) => row.dedup_key));
  return [
    ...secretsOf(rows, visible).filter((secret) => !readable.has(secret)),
    ...rows.entities.flatMap((e) => (e.tmdb_person_id === null ? [] : [e.actor_name, e.actor_profile_path!])),
    ...[...rows.facts, ...rows.edges].map((row) => row.source_url),
    ...['locked', 'hidden_notes', 'story_position'],
  ];
}

it('lets nothing hidden out of any answer, shows all the rest, and is the same again after moving on and back', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const seen = { hidden: 0, visible: 0, borrowedDebut: 0, cutCause: 0, history: 0, special: 0, waitingEdge: 0, refused: 0 };
  const worked = new Set<string>();
  expect(Object.keys(ANSWERS).sort()).toEqual(spaceRoutes());
  /** Every key there is, hidden or not: an AI that knows more than it was told. */
  let everyKey: string[] = [];
  const statement = () => JSON.stringify({ statements: [{ text: 'All of it.', notes: everyKey }], complete: true });
  const questions = serveAi(Array(SPACES * MARKERS).fill(async () => AI_ANSWERS.anthropic.says([{ text: statement() }])));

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
    everyKey = [...rows.entities, ...rows.facts, ...rows.edges, ...rows.beats].map((row) => row.dedup_key);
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
      const route = `${method} ${SPACE}${path.split('?')[0]}`;
      const answer = await send(userId, method, `${SPACE}${path}`.replace(':id', space.id).replace(/:\w+/, id), body);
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

      const answered = AskResponseSchema.parse((await ask('POST', '/ask', '', { question: 'Who is it?' })).json()).answer;
      const readable = [...visible.entities, ...visible.facts, ...visible.edges, ...visible.beats];
      expect(ids(answered.statements.flatMap(({ sources }) => sources)), where).toEqual(ids(readable));
      const prompts = questions.splice(0).map(({ text }) => text).join();
      expect(secretsOfPrompt(rows, visible).filter((secret) => prompts.includes(secret)), where).toEqual([]);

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
        const onlyGuesses = own.every((fact) => fact.confidence === 'interpretation');
        expect(entity.confidence, where).toBe(own.length === 0 ? null : onlyGuesses ? 'interpretation' : 'confirmed');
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

    // No text is found for these titles, so nobody is asked.
    for (const title of titles) {
      const { plan } = (await ask('GET', `/research/plan?titleId=${title.id}`)).json();
      const { mode, episodes, ai } = plan;
      if (episodes.length > 0) await ask('POST', '/research', '', { titleId: title.id, mode, episodes, ...ai });
      await ask('POST', '/research/stop');
    }
    await ask('GET', '/research');
    await ask('POST', '/ask/stop');

    await ask('POST', '/titles', '', { title: 'Another', mediaType: 'movie', tmdbId: 7 });
    await ask('POST', '/cast/sync');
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

// The tools of /mcp take keys instead of ids, also those of hidden records, and may write past the marker. So the same
// calls go to two spaces: one with everything, and a twin that never had what is hidden. A client must not see a difference.
it('answers every tool as if nothing hidden were there, but for the number of hidden notes', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const seen = { hiddenKeyWritten: 0, hiddenKeyByHand: 0, refused: 0, hidden: 0, removed: 0, notThere: 0, kept: 0, otherTitle: 0, linkedByHand: 0, outOfSight: 0, onlyLater: 0, onlyLaterSaved: 0 };

  for (let seed = 1; seed <= 25; seed++) {
    const random = randomFrom(1000 + seed);
    const types = Array.from({ length: 1 + random.int(1) }, () => random.pick(['movie', 'tv', 'tv']));
    const kinds = types.map((mediaType, index) => ({ title: `Title ${index}`, mediaType, watchOrder: index }));
    const markers = kinds.map(({ mediaType }) =>
      random.pick<Marker>(mediaType === 'movie' ? [[0, 0], [1, 1]] : [[0, 0], [1, 5], [2, 3], [9999, 9999]]));

    const open = async () => {
      const userId = newId();
      await db.query('insert into auth.users (id) values ($1)', [userId]);
      const { space } = (await send(userId, 'POST', '/api/spaces', { name: 'Space', titles: kinds })).json();
      for (const [index, title] of space.titles.entries()) {
        const [season, episode] = markers[index]!;
        const status = season === 0 ? 'not_started' : title.mediaType === 'movie' || season === 9999 ? 'watched' : 'in_progress';
        await send(userId, 'PUT', `/api/spaces/${space.id}/titles/${title.id}/progress`, status === 'in_progress' ? { status, season, episode } : { status });
      }
      const { secret } = (await send(userId, 'POST', '/api/settings/mcp-tokens', { label: 'Test' })).json();
      return { userId, id: space.id as string, titles: space.titles.map((t: { id: string }) => t.id) as string[], secret: secret as string };
    };
    const [full, twin] = [await open(), await open()];

    const all = randomRows(random, full.titles.map((id, index) => ({ id, media_type: types[index]! })));
    const markerOf = new Map(full.titles.map((id, index) => [id, markers[index]!]));
    const { reached } = whatIsVisible(all, markerOf);
    const shownEntities = new Set(ids(whatIsVisible(all, markerOf).entities));
    const shownBeats = new Set(ids(whatIsVisible(all, markerOf).beats));
    // What can be seen and only waits for something hidden comes out together with that: the rule of the gate, and no
    // leak of the tools. So there is none of it here: no such edge, and no such link of a visible beat or briefing.
    const cut = (row: { title_id: string; season: number; episode: number }, list: string[]) =>
      reached(row.title_id, row.season, row.episode) ? list.filter((id) => shownEntities.has(id)) : list;
    const rows: Rows = {
      ...all,
      edges: all.edges.filter((edge) =>
        !reached(edge.source_title_id, edge.source_season, edge.source_episode) || (shownEntities.has(edge.from_entity_id) && shownEntities.has(edge.to_entity_id))),
      beats: all.beats.map((beat) => ({
        ...beat,
        linked_entity_ids: cut(beat, (beat as unknown as { linked_entity_ids: string[] }).linked_entity_ids),
        cause_beat_id: shownBeats.has(beat.id) && !shownBeats.has(beat.cause_beat_id ?? '') ? null : beat.cause_beat_id,
      })),
      briefings: all.briefings.map((briefing) => ({ ...briefing, spotlight_entity_ids: cut(briefing, briefing.spotlight_entity_ids) })),
    };
    const visible = whatIsVisible(rows, markerOf);
    const byHand = new Set(random.some(everyRow(rows)).map(({ id }) => id));
    let second = 0;
    const fill = async (space: typeof full, content: Pick<Rows, keyof Rows>, change: (json: string) => string = (json) => json) => {
      for (const [table, list] of [
        ['entities', content.entities], ['entity_facts', content.facts], ['edges', content.edges],
        ['timeline_beats', content.beats], ['space_briefings', content.briefings],
      ] as const) {
        const owned = list.map((row) => ({
          ...row, space_id: space.id, user_id: space.userId, is_manual: byHand.has(row.id),
          ...(table === 'space_briefings' ? {} : { created_at: new Date(second++ * 1000).toISOString() }),
        }));
        await insertRows(db, table, JSON.parse(change(JSON.stringify(owned))));
      }
    };
    await fill(full, rows);
    const newIds = new Map([...everyRow(rows).map(({ id }) => [id, newId()] as const), ...full.titles.map((id, index) => [id, twin.titles[index]!] as const)]);
    const isShown = new Set(ids(everyRow(visible)));
    await fill(
      twin,
      {
        ...visible,
        entities: visible.entities.map((e) => (visible.debuted.has(e.id) ? e : { ...e, subtitle: null as never, department: null as never })),
      },
      (json) => [...newIds].reduce((text, [from, to]) => text.replaceAll(`"${from}"`, `"${to}"`), json),
    );

    const secrets = secretsOf(rows, visible);
    const keyOf = (row: object) => (row as { dedup_key: string }).dedup_key;
    const readable = new Set([...visible.entities, ...visible.facts, ...visible.edges, ...visible.beats].map(keyOf));
    const where = `seed ${seed}`;
    let sent = '';
    /** The same call to both. What a call said itself does not count as let out. */
    const ask = async (tool: string, args: object = {}) => {
      const [a, b] = [await callTool(full.secret, tool, { ...args, ...(tool === 'list_spaces' ? {} : { space_id: full.id }) }),
        await callTool(twin.secret, tool, { ...args, ...(tool === 'list_spaces' ? {} : { space_id: twin.id }) })];
      const said = JSON.stringify(args);
      sent += said;
      expect(secrets.filter((secret) => a.text.includes(secret) && !readable.has(secret) && !sent.includes(secret)), `${where}, ${tool} ${said}`).toEqual([]);
      const comparable = (answer: typeof a, space: typeof full) =>
        answer.text.replaceAll(space.id, 'space').replace(/"hidden_notes":\{[^}]*\}|,"hidden_notes_lost_a_link":true/g, '');
      if (tool !== 'read_graph') {
        expect(comparable(a, full), `${where}, ${tool} ${said}`).toBe(comparable(b, twin));
      }
      return [a, b] as const;
    };
    /** All pages. Two notes of one call have no order between them, so they are sorted here. */
    const read = async () => {
      const parts: Record<string, string[]>[] = [{}, {}];
      for (let page = 1, last = 1; page <= last; page++) {
        for (const [index, answer] of (await ask('read_graph', { page })).entries()) {
          if (answer.isError) continue; // The other one has a page more: the order can put the break somewhere else.
          // A key that the server made has the id of its row in it, which the twin cannot have.
          const { page: _page, pages, ...lists } = JSON.parse(answer.text.replace(/manual:[\w-]+/g, 'manual').replace(/note-[0-9a-f]{8}-/g, 'note-'));
          last = Math.max(last, pages);
          for (const [list, items] of Object.entries<{ involves?: string[] }[]>(lists)) {
            const texts = items.map((item) => JSON.stringify({ ...item, involves: item.involves && [...item.involves].sort() }));
            parts[index]![list] = [...(parts[index]![list] ?? []), ...texts].sort();
          }
        }
      }
      expect(parts[0], where).toEqual(parts[1]);
      // What a tool changed must not bring anything out on a page either: the portrait is only there.
      // A card that came out keeps its id, so only the texts count.
      const texts = secrets.filter((secret) => !/^[0-9a-f-]{36}$/.test(secret));
      for (const view of ['graph', 'timeline', 'briefing', 'cast']) {
        const { text } = await send(full.userId, 'GET', `/api/spaces/${full.id}/${view}`);
        expect(texts.filter((secret) => text.includes(secret) && !readable.has(secret) && !sent.includes(secret)), `${where}, ${view}`).toEqual([]);
      }
      return parts[0]!;
    };

    /** All that the user sees, without the counts of what is hidden. */
    const views = async () =>
      Promise.all(['graph', 'timeline', 'briefing', 'cast'].map(async (view) =>
        (await send(full.userId, 'GET', `/api/spaces/${full.id}/${view}`)).text.replace(/"locked\w*":\[[^\]]*\]/g, '')));

    await ask('list_spaces');
    const [space] = await ask('get_space');
    for (const [index, title] of space.json().titles.entries()) {
      const count = visible.hiddenBy.filter((id) => id === full.titles[index]).length;
      expect(Object.values<number>(title.hidden_notes).reduce((sum, number) => sum + number, 0), where).toBe(count);
      seen.hidden += count;
    }
    const first = await read();
    for (const [list, expected] of Object.entries({ entities: visible.entities, facts: visible.facts, edges: visible.edges, beats: visible.beats })) {
      expect((first[list] ?? []).map((item) => JSON.parse(item).key).sort(), where).toEqual(expected.map(keyOf).sort());
    }

    // What the user wrote and can see has to read the same after every call, with its cause and all its links.
    const byUser = Object.entries(first).flatMap(([list, items]) =>
      list === 'entities' ? [] : items.filter((item) => item.includes('"by_user":true')).map((item) => [list, item] as const));
    seen.linkedByHand += byUser.filter(([, item]) => /"because_of":|"involves":\["|"who_to_watch":\["/.test(item)).length;
    const cardsByUser = (first.entities ?? []).filter((item) => item.includes('"by_user":true')).map((item) => JSON.parse(item).key as string);
    const expectByHandAsBefore = async () => {
      const now = await read();
      for (const [list, item] of byUser) {
        expect(now[list], `${where}, ${list} by hand`).toContain(item);
      }
      expect((now.entities ?? []).map((item) => JSON.parse(item).key), `${where}, cards by hand`).toEqual(expect.arrayContaining(cardsByUser));
    };

    const place = () => {
      const index = random.int(kinds.length - 1);
      const known_from = random.pick(types[index] === 'movie' ? ['before', 'film'] : ['before', 'S1E1', 'S1E5', 'S2E3', 'S7E1']);
      return { title: `Title ${index}`, known_from };
    };
    const cardKeys = [...rows.entities.map(keyOf), 'nobody', 'somebody'];
    /** The key of a stored note with its place, now and then in the other title, or a new one. */
    const noteIn = (list: readonly object[], other: string) => {
      const [stored, fresh] = [list.length > 0 && random.int(3) > 0 ? random.pick(list) : undefined, place()];
      if (!stored) return { key: `${other}-${fresh.known_from.toLowerCase()}`, ...fresh };
      const { title_id, source_title_id } = stored as Record<string, string>;
      const index = full.titles.indexOf((title_id ?? source_title_id)!);
      const known_from = keyOf(stored).split('-').at(-1)!;
      const others = types.flatMap((type, i) => (i !== index && (known_from === 'before' || (type === 'movie') === (types[index] === 'movie')) ? [i] : []));
      const at = others.length > 0 && random.int(2) === 0 ? random.pick(others) : index;
      seen.otherTitle += at === index ? 0 : 1;
      return { key: keyOf(stored), title: `Title ${at}`, known_from };
    };
    /** Where the card is now, so that a hidden one is also sent as it is. */
    const placeOfCard = (key: string) => {
      const stored = rows.entities.find((entity) => keyOf(entity) === key);
      if (!stored || random.int(1)) return place();
      const { debut_title_id, debut_season, debut_episode } = stored;
      const index = full.titles.indexOf(debut_title_id);
      const known_from = debut_season === 0 && debut_episode === 0 ? 'before' : types[index] === 'movie' ? 'film' : `S${debut_season}E${debut_episode}`;
      return { title: `Title ${index}`, known_from };
    };
    const keyIn = (list: readonly object[], other: string) => random.pick([...list.map(keyOf), other]);
    const card = (key: string) => ({
      key, kind: random.pick(['character', 'motif']), name: `Sent ${random.int(99)}`, ...placeOfCard(key),
      ...random.pick([{}, { subtitle: 'Sent too' }, { subtitle: null, actor: 'Sent actor' }]),
    });
    const isLater = ({ title, known_from }: { title: string; known_from: string }) => {
      const [season, episode] = known_from === 'before' ? [0, 0] : known_from === 'film' ? [1, 1] : known_from.slice(1).toLowerCase().split('e').map(Number);
      return !reached(full.titles[Number(title.at(-1))]!, season!, episode!);
    };
    for (let step = 0; step < 18; step++) {
      const [from, to] = [random.pick(cardKeys), random.pick(cardKeys)];
      const withCards = random.int(2) > 0;
      const guess = { confidence: 'interpretation', ...random.pick([{}, { source_url: 'https://example.com/sent' }]) };
      const any = {
        entities: withCards ? [...new Set([from, to])].map(card) : [],
        facts: [{ ...noteIn(rows.facts, 'some-fact'), about: from, layer: 'subtext', content: 'Sent', ...guess }],
        edges: random.int(1) ? [{ ...noteIn(rows.edges, 'some-edge'), from, to, label: 'sent', ...guess }] : [],
        beats: random.int(1) ? [{
          ...noteIn(rows.beats, 'some-beat'), name: 'Sent', summary: 'Sent', ...guess,
          ...random.pick([{}, { because_of: null }, { because_of: keyIn(rows.beats, 'other-beat') }, { involves: [to] }]),
        }] : [],
        briefings: random.int(3) ? [] : [{ mode: random.pick(['prepare', 'debrief']), summary: 'Sent', ...place(), ...random.pick([{}, { who_to_watch: [from] }]) }],
      };
      // Now and then only what is past the marker. That changes nothing the user sees now, saved or refused.
      const isOnlyLater = random.int(2) === 0;
      const call = isOnlyLater
        ? { entities: any.entities.filter(isLater), facts: any.facts.filter(isLater), edges: any.edges.filter(isLater), beats: any.beats.filter(isLater), briefings: any.briefings.filter(isLater) }
        : any;
      if (Object.values(call).flat().length === 0) {
        continue;
      }
      const viewsBefore = isOnlyLater ? await views() : [];
      const [answer] = await ask('add_notes', call);
      if (isOnlyLater) {
        expect(await views(), `${where}, ${JSON.stringify(call)}`).toEqual(viewsBefore);
        seen.onlyLater++;
        seen.onlyLaterSaved += answer.isError ? 0 : 1;
      }
      if (answer.isError) {
        seen.refused++;
        seen.outOfSight += answer.text.includes('the user wrote something on this card') ? 1 : 0;
      } else {
        seen.kept += answer.json().kept_as_user_wrote ? 1 : 0;
        const met = everyRow(rows).filter((row) => !isShown.has(row.id) && 'dedup_key' in row && JSON.stringify(call).includes(`"key":"${keyOf(row)}"`));
        seen.hiddenKeyWritten += met.length;
        seen.hiddenKeyByHand += met.filter((row) => byHand.has(row.id)).length;
      }
      await expectByHandAsBefore();
    }

    // What something hidden and by hand points to stays, and that shows. The twin has no such thing, so it is left out here.
    const secretLinks = JSON.stringify([
      rows.facts.map((row) => ({ ...row, ends: row.entity_id })), rows.edges.map((row) => ({ ...row, ends: [row.from_entity_id, row.to_entity_id] })),
      rows.beats.map((row) => ({ ...row, ends: [row.cause_beat_id, (row as unknown as { linked_entity_ids: string[] }).linked_entity_ids] })),
      rows.briefings.map((row) => ({ ...row, ends: row.spotlight_entity_ids })),
    ].flat().filter((row) => byHand.has(row.id) && !isShown.has(row.id)).map((row) => row.ends));
    const free = (list: readonly { id: string }[]) => list.filter(({ id }) => !secretLinks.includes(id)).map(keyOf);
    const [removed] = await ask('remove_notes', {
      entities: random.some([...free(rows.entities), 'nobody']), facts: random.some(rows.facts.map(keyOf)), edges: random.some(rows.edges.map(keyOf)),
      beats: random.some(free(rows.beats)), briefings: [{ mode: 'prepare', ...place() }],
    });
    seen.removed += removed.json().removed;
    seen.notThere += removed.json().not_there?.length ?? 0;
    await expectByHandAsBefore();

    // By hand is by hand: whatever was sent, those rows still say what they said.
    for (const [table, list] of [['entities', rows.entities], ['entity_facts', rows.facts], ['edges', rows.edges], ['timeline_beats', rows.beats], ['space_briefings', rows.briefings]] as const) {
      const wanted = list.filter((row) => byHand.has(row.id)).map(({ id, ...row }) => {
        const { dedup_key: _key, ...own } = row as Record<string, unknown>;
        return { id, ...own };
      });
      const { rows: left } = await db.query<{ id: string }>(`select * from public.${table} where id = any($1)`, [wanted.map(({ id }) => id)]);
      for (const own of wanted) {
        expect(left.find(({ id }) => id === own.id), `${where}, ${table}`).toMatchObject(own);
      }
    }
  }
  for (const [what, count] of Object.entries(seen)) {
    // A card with something by hand on it is rarely sent for later.
    expect(count, what).toBeGreaterThan(what === 'outOfSight' ? 0 : 10);
  }
}, 120_000);
