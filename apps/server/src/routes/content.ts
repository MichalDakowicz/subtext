import { randomUUID } from 'node:crypto';
import {
  DeleteBeatRequestSchema,
  DeleteEntityRequestSchema,
  NewBeatSchema,
  NewEdgeSchema,
  NewEntitySchema,
  NewFactSchema,
  SetPositionsRequestSchema,
  SetProgressRequestSchema,
  UpdateBeatRequestSchema,
  UpdateEdgeRequestSchema,
  UpdateEntityRequestSchema,
  UpdateFactRequestSchema,
  type BeatResponse,
  type BriefingResponse,
  type CastResponse,
  type DeletedResponse,
  type EdgeResponse,
  type EntityKind,
  type EntityLane,
  type EntityResponse,
  type FactResponse,
  type GraphResponse,
  type ProgressResponse,
  type SavedResponse,
  type SpaceDetail,
  type SpaceVersionResponse,
  type TimelineResponse,
  type VisibleEdge,
} from '@subtext/shared';
import { Hono, type Context } from 'hono';
import type { ServerConfig } from '../config.js';
import { createUserClient } from '../db/clients.js';
import { changeSpace, loadVisibleSpace, type Before, type Change } from '../db/content.js';
import { getSpaceVersion } from '../db/spaces.js';
import { ConfirmHiddenError, fail, idParam, readBody, type AuthEnv } from '../http.js';
import { checkTag, findTitle, toMarker } from '../services/episodes.js';
import { spaceEvents } from '../services/events.js';
import type { VisibleSpace } from '../services/spoiler-gate.js';

const LANE_OF: Readonly<Record<EntityKind, EntityLane>> = {
  character: 'characters',
  faction: 'factions_places',
  place: 'factions_places',
  turning_point: 'turning_points',
  subtext: 'subtext_motifs',
  motif: 'subtext_motifs',
  glossary: 'glossary',
};

/** The same 404 for a record that is hidden and one that does not exist. Only ever call it with visible rows. */
function findVisible<T extends { id: string }>(visibleRows: readonly T[], id: string): T {
  return visibleRows.find((row) => row.id === id) ?? fail(404, 'Not found');
}

const withId = <T extends { id: string }>(rows: readonly T[], id: string): T | null =>
  rows.find((row) => row.id === id) ?? null;

/** The latest edge of each pair in front, the earlier ones as its history. */
function withHistory(edges: readonly VisibleEdge[]): GraphResponse['edges'] {
  const pairs = new Map<string, GraphResponse['edges'][number]>();
  for (const edge of edges) {
    const pair = [edge.fromEntityId, edge.toEntityId].sort().join();
    const earlier = pairs.get(pair);
    if (!earlier) {
      pairs.set(pair, { ...edge, history: [] });
      continue;
    }
    const { history, ...previous } = earlier;
    pairs.set(pair, { ...edge, history: [previous, ...history] });
  }
  return [...pairs.values()];
}

function toGraph({ progress, locked, entities, edges }: VisibleSpace): GraphResponse {
  const onCanvas = entities.filter((entity) => entity.lane !== 'glossary');
  const ids = new Set(onCanvas.map((entity) => entity.id));
  const between = edges.filter((edge) => ids.has(edge.fromEntityId) && ids.has(edge.toEntityId));
  return { progress, locked, entities: onCanvas, edges: withHistory(between) };
}

function toTimeline({ progress, locked, entities, beats }: VisibleSpace): TimelineResponse {
  const linked = new Set(beats.flatMap((beat) => beat.linkedEntityIds));
  return { progress, locked, beats, entities: entities.filter((entity) => linked.has(entity.id)) };
}

function toBriefing({ progress, locked, entities, briefings }: VisibleSpace): BriefingResponse {
  const pointedOut = new Set(briefings.flatMap((briefing) => briefing.spotlightEntityIds));
  return {
    progress,
    locked,
    briefings,
    glossary: entities.filter((entity) => entity.lane === 'glossary'),
    spotlight: entities.filter((entity) => pointedOut.has(entity.id)),
  };
}

const toCast = ({ progress, locked, entities }: VisibleSpace): CastResponse => ({
  progress,
  locked,
  cast: entities.filter((entity) => entity.kind === 'character'),
});

type Fields = Readonly<Record<string, unknown>>;

const DEBUT = ['debutTitleId', 'debutSeason', 'debutEpisode'] as const;
const SOURCE = ['sourceTitleId', 'sourceSeason', 'sourceEpisode'] as const;
const EPISODE = ['titleId', 'season', 'episode'] as const;
type Place = typeof DEBUT | typeof SOURCE | typeof EPISODE;

const isSamePlace = (a: Fields, b: Fields, place: Place) => place.every((field) => a[field] === b[field]);

/** Does the edit put the record somewhere else? Then it has to be a place that exists. An old one is not checked again. */
function movesTo(space: SpaceDetail, changes: Fields, shown: Fields, place: Place): boolean {
  const [title, season, episode] = place;
  if (changes[title] === undefined || isSamePlace(changes, shown, place)) {
    return false;
  }
  checkTag(space, changes[title] as string, changes[season] as number, changes[episode] as number);
  return true;
}

function without(fields: Fields, names: readonly string[]): Fields {
  return Object.fromEntries(Object.entries(fields).filter(([name]) => !names.includes(name)));
}

const insert = (table: Change['table'], id: string, values: Fields): Change => ({
  table,
  action: 'insert',
  id,
  // Never the key of something research finds: a collision would tell that there is such a record.
  values: { ...values, dedupKey: `manual:${id}`, isManual: true },
});
const update = (table: Change['table'], id: string, values: Fields): Change[] =>
  Object.keys(values).length > 0 ? [{ table, action: 'update', id, values: { ...values, isManual: true } }] : [];

function sessionEnd(accessToken: string): number {
  // The token was verified before, this only reads it. Without a readable end the stream ends at once.
  try {
    const { exp } = JSON.parse(Buffer.from(accessToken.split('.')[1] ?? '', 'base64url').toString());
    return typeof exp === 'number' ? exp * 1000 : 0;
  } catch {
    return 0;
  }
}

export function contentRoutes(config: ServerConfig) {
  const routes = new Hono<AuthEnv>();
  const dbOf = (c: Context<AuthEnv>) => createUserClient(config, c.var.user.accessToken);
  const load = (c: Context<AuthEnv>) =>
    loadVisibleSpace(dbOf(c), { userId: c.var.user.userId, spaceId: idParam(c, 'id') });
  const change = (c: Context<AuthEnv>, spaceId: string, plan: (before: Before) => Change[]) =>
    changeSpace(dbOf(c), { userId: c.var.user.userId, spaceId }, plan);

  // An answer from before the marker went back must not come out of a cache.
  routes.use('/:id/*', async (c, next) => {
    await next();
    c.header('Cache-Control', 'no-store');
  });

  routes.get('/:id/graph', async (c) => c.json<GraphResponse>(toGraph(await load(c))));
  routes.get('/:id/timeline', async (c) => c.json<TimelineResponse>(toTimeline(await load(c))));
  routes.get('/:id/briefing', async (c) => c.json<BriefingResponse>(toBriefing(await load(c))));
  routes.get('/:id/cast', async (c) => c.json<CastResponse>(toCast(await load(c))));

  routes.get('/:id/version', async (c) => {
    const updatedAt = await getSpaceVersion(dbOf(c), idParam(c, 'id'));
    return updatedAt ? c.json<SpaceVersionResponse>({ updatedAt }) : fail(404, 'Space not found');
  });

  routes.get('/:id/events', async (c) => {
    const [db, spaceId] = [dbOf(c), idParam(c, 'id')];
    const readVersion = () => getSpaceVersion(db, spaceId);
    if (!(await readVersion())) {
      return fail(404, 'Space not found');
    }
    const stream = spaceEvents({ spaceId, readVersion, expiresAt: sessionEnd(c.var.user.accessToken) });
    return c.body(stream, 200, { 'Content-Type': 'text/event-stream' });
  });

  routes.put('/:id/titles/:titleId/progress', async (c) => {
    const [spaceId, titleId] = [idParam(c, 'id'), idParam(c, 'titleId')];
    const request = await readBody(c, SetProgressRequestSchema);
    const after = await change(c, spaceId, ({ content, progressIds }) => {
      const values = toMarker(findTitle(content.space, titleId), request);
      const id = progressIds.get(titleId);
      return id
        ? [{ table: 'viewing_progress', action: 'update', id, values }]
        : [{ table: 'viewing_progress', action: 'insert', id: randomUUID(), values: { titleId, ...values } }];
    });
    const progress = after.progress.find((marker) => marker.titleId === titleId)!;
    return c.json<ProgressResponse>({ progress });
  });

  routes.put('/:id/positions', async (c) => {
    const spaceId = idParam(c, 'id');
    const { positions } = await readBody(c, SetPositionsRequestSchema);
    // Not `isManual`: a node that was only moved can still be updated by research.
    await change(c, spaceId, ({ visible }) =>
      positions.map(({ entityId, x, y }) => ({
        table: 'entities',
        action: 'update',
        id: findVisible(visible.entities, entityId).id,
        values: { positionX: x, positionY: y },
      })),
    );
    return c.json<SavedResponse>({ saved: true });
  });

  routes.post('/:id/entities', async (c) => {
    const spaceId = idParam(c, 'id');
    const entity = await readBody(c, NewEntitySchema);
    const id = randomUUID();
    const after = await change(c, spaceId, ({ content }) => {
      checkTag(content.space, entity.debutTitleId, entity.debutSeason, entity.debutEpisode);
      return [insert('entities', id, { ...entity, lane: LANE_OF[entity.kind] })];
    });
    return c.json<EntityResponse>({ entity: withId(after.entities, id) }, 201);
  });

  routes.get('/:id/entities/:entityId', async (c) => {
    const id = idParam(c, 'entityId');
    return c.json<EntityResponse>({ entity: findVisible((await load(c)).entities, id) });
  });

  routes.patch('/:id/entities/:entityId', async (c) => {
    const [spaceId, id] = [idParam(c, 'id'), idParam(c, 'entityId')];
    const { confirmHidden, ...fields } = await readBody(c, UpdateEntityRequestSchema);
    const after = await change(c, spaceId, ({ content, visible }) => {
      const shown = findVisible(visible.entities, id);
      const stored = content.entities.find((entity) => entity.id === id)!;
      const isMoved = movesTo(content.space, fields, shown, DEBUT);
      const changes: Fields = fields.kind ? { ...fields, lane: LANE_OF[fields.kind] } : fields;
      if (isSamePlace(stored, shown, DEBUT)) {
        return update('entities', id, changes);
      }
      // The real debut is still ahead, and the stored subtitle and department belong to it.
      if (isMoved) {
        if (!confirmHidden) {
          throw new ConfirmHiddenError();
        }
        return update('entities', id, { subtitle: null, department: null, ...changes });
      }
      if (fields.subtitle || fields.department) {
        return fail(400, 'Subtitle and department cannot be changed at your current progress. Add a fact instead.');
      }
      // Sent back as shown: they stay as stored.
      return update('entities', id, without(changes, [...DEBUT, 'subtitle', 'department']));
    });
    return c.json<EntityResponse>({ entity: withId(after.entities, id) });
  });

  routes.delete('/:id/entities/:entityId', async (c) => {
    const [spaceId, id] = [idParam(c, 'id'), idParam(c, 'entityId')];
    const { confirmHidden } = await readBody(c, DeleteEntityRequestSchema);
    await change(c, spaceId, ({ content, visible }) => {
      const shown = findVisible(visible.entities, id);
      const stored = content.entities.find((entity) => entity.id === id)!;
      const isShown = new Set([...visible.facts, ...visible.edges].map((row) => row.id));
      const hiddenGoesToo =
        !isSamePlace(stored, shown, DEBUT) ||
        content.facts.some((fact) => fact.entityId === id && !isShown.has(fact.id)) ||
        content.edges.some((edge) => [edge.fromEntityId, edge.toEntityId].includes(id) && !isShown.has(edge.id));
      if (hiddenGoesToo && !confirmHidden) {
        throw new ConfirmHiddenError();
      }
      return [{ table: 'entities', action: 'delete', id }];
    });
    return c.json<DeletedResponse>({ deleted: true });
  });

  routes.post('/:id/entities/:entityId/facts', async (c) => {
    const [spaceId, entityId] = [idParam(c, 'id'), idParam(c, 'entityId')];
    const fact = await readBody(c, NewFactSchema);
    const id = randomUUID();
    const after = await change(c, spaceId, ({ content, visible }) => {
      findVisible(visible.entities, entityId);
      checkTag(content.space, fact.sourceTitleId, fact.sourceSeason, fact.sourceEpisode);
      return [insert('entity_facts', id, { ...fact, entityId })];
    });
    return c.json<FactResponse>({ fact: withId(after.facts, id) }, 201);
  });

  routes.patch('/:id/facts/:factId', async (c) => {
    const [spaceId, id] = [idParam(c, 'id'), idParam(c, 'factId')];
    const fields = await readBody(c, UpdateFactRequestSchema);
    const after = await change(c, spaceId, ({ content, visible }) => {
      movesTo(content.space, fields, findVisible(visible.facts, id), SOURCE);
      return update('entity_facts', id, fields);
    });
    return c.json<FactResponse>({ fact: withId(after.facts, id) });
  });

  routes.delete('/:id/facts/:factId', async (c) => {
    const [spaceId, id] = [idParam(c, 'id'), idParam(c, 'factId')];
    await change(c, spaceId, ({ visible }) => [
      { table: 'entity_facts', action: 'delete', id: findVisible(visible.facts, id).id },
    ]);
    return c.json<DeletedResponse>({ deleted: true });
  });

  routes.post('/:id/edges', async (c) => {
    const spaceId = idParam(c, 'id');
    const edge = await readBody(c, NewEdgeSchema);
    const id = randomUUID();
    const after = await change(c, spaceId, ({ content, visible }) => {
      findVisible(visible.entities, edge.fromEntityId);
      findVisible(visible.entities, edge.toEntityId);
      checkTag(content.space, edge.sourceTitleId, edge.sourceSeason, edge.sourceEpisode);
      return [insert('edges', id, edge)];
    });
    return c.json<EdgeResponse>({ edge: withId(after.edges, id) }, 201);
  });

  routes.patch('/:id/edges/:edgeId', async (c) => {
    const [spaceId, id] = [idParam(c, 'id'), idParam(c, 'edgeId')];
    const fields = await readBody(c, UpdateEdgeRequestSchema);
    const after = await change(c, spaceId, ({ content, visible }) => {
      movesTo(content.space, fields, findVisible(visible.edges, id), SOURCE);
      return update('edges', id, fields);
    });
    return c.json<EdgeResponse>({ edge: withId(after.edges, id) });
  });

  routes.delete('/:id/edges/:edgeId', async (c) => {
    const [spaceId, id] = [idParam(c, 'id'), idParam(c, 'edgeId')];
    await change(c, spaceId, ({ visible }) => [
      { table: 'edges', action: 'delete', id: findVisible(visible.edges, id).id },
    ]);
    return c.json<DeletedResponse>({ deleted: true });
  });

  routes.post('/:id/beats', async (c) => {
    const spaceId = idParam(c, 'id');
    const beat = await readBody(c, NewBeatSchema);
    const id = randomUUID();
    const after = await change(c, spaceId, ({ content, visible }) => {
      checkTag(content.space, beat.titleId, beat.season, beat.episode);
      beat.linkedEntityIds?.forEach((entityId) => findVisible(visible.entities, entityId));
      if (beat.causeBeatId) {
        findVisible(visible.beats, beat.causeBeatId);
      }
      // Only visible beats count here too: a number after a hidden one would tell that it is there.
      const last = Math.max(0, ...visible.beats.map((other) => other.chronologyIndex));
      return [insert('timeline_beats', id, { chronologyIndex: last + 1, ...beat })];
    });
    return c.json<BeatResponse>({ beat: withId(after.beats, id) }, 201);
  });

  routes.patch('/:id/beats/:beatId', async (c) => {
    const [spaceId, id] = [idParam(c, 'id'), idParam(c, 'beatId')];
    const { confirmHidden, ...fields } = await readBody(c, UpdateBeatRequestSchema);
    const after = await change(c, spaceId, ({ content, visible }) => {
      const shown = findVisible(visible.beats, id);
      movesTo(content.space, fields, shown, EPISODE);
      fields.linkedEntityIds?.forEach((entityId) => findVisible(visible.entities, entityId));
      if (fields.causeBeatId) {
        findVisible(visible.beats, fields.causeBeatId);
      }
      const stored = content.beats.find((beat) => beat.id === id)!;
      const hidesCause = stored.causeBeatId !== shown.causeBeatId;
      if (hidesCause && fields.causeBeatId && !confirmHidden) {
        throw new ConfirmHiddenError();
      }
      // A hidden cause is shown as null. Sent back like that, it stays.
      const changes = hidesCause && !fields.causeBeatId ? without(fields, ['causeBeatId']) : fields;
      if (!fields.linkedEntityIds) {
        return update('timeline_beats', id, changes);
      }
      const hidden = stored.linkedEntityIds.filter(
        (entityId) => !withId(visible.entities, entityId) && withId(content.entities, entityId),
      );
      return update('timeline_beats', id, { ...changes, linkedEntityIds: [...fields.linkedEntityIds, ...hidden] });
    });
    return c.json<BeatResponse>({ beat: withId(after.beats, id) });
  });

  routes.delete('/:id/beats/:beatId', async (c) => {
    const [spaceId, id] = [idParam(c, 'id'), idParam(c, 'beatId')];
    const { confirmHidden } = await readBody(c, DeleteBeatRequestSchema);
    await change(c, spaceId, ({ content, visible }) => {
      findVisible(visible.beats, id);
      const isHiddenCause = content.beats.some((beat) => beat.causeBeatId === id && !withId(visible.beats, beat.id));
      if (isHiddenCause && !confirmHidden) {
        throw new ConfirmHiddenError();
      }
      return [{ table: 'timeline_beats', action: 'delete', id }];
    });
    return c.json<DeletedResponse>({ deleted: true });
  });

  return routes;
}
