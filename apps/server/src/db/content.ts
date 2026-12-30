import type { Edge, Entity, EntityFact, EntityKind, EntityLane, SpaceBriefing, SpaceDetail, TimelineBeat } from '@subtext/shared';
import { fail } from '../http.js';
import { keepSynced } from '../services/cast.js';
import { isCastKey, regularFrom } from '../services/faces.js';
import { gateSpace, type SpaceContent, type VisibleSpace } from '../services/spoiler-gate.js';
import { toSpace, unwrap, type FunctionCaller, type SpaceRow } from './spaces.js';

// Takes the client of the signed-in user (createUserClient), like db/spaces.ts, or the scoped client of a verified user.

// A write is planned again when something beside this server's own queue changed the space in between.
const MAX_ATTEMPTS = 5;
// Writes of one user in one space, the running one included.
const MAX_WAITING = 50;

interface EntityRow {
  id: string;
  dedup_key: string;
  kind: Entity['kind'];
  lane: Entity['lane'];
  name: string;
  subtitle: string | null;
  actor_name: string | null;
  tmdb_person_id: number | null;
  actor_profile_path: string | null;
  department: string | null;
  debut_title_id: string;
  debut_season: number;
  debut_episode: number;
  position_x: number | null;
  position_y: number | null;
  is_manual: boolean;
}

interface FactRow {
  id: string;
  dedup_key: string;
  entity_id: string;
  layer: EntityFact['layer'];
  content: string;
  confidence: EntityFact['confidence'];
  source_title_id: string;
  source_season: number;
  source_episode: number;
  source_timestamp: string | null;
  source_url: string | null;
  source_label: string | null;
  is_manual: boolean;
}

interface EdgeRow {
  id: string;
  dedup_key: string;
  from_entity_id: string;
  to_entity_id: string;
  label: string;
  explanation: string | null;
  confidence: Edge['confidence'];
  source_title_id: string;
  source_season: number;
  source_episode: number;
  source_url: string | null;
  is_manual: boolean;
}

interface BeatRow {
  id: string;
  dedup_key: string;
  title_id: string;
  season: number;
  episode: number;
  chronology_index: number;
  title: string;
  summary: string;
  subtext: string | null;
  cause_beat_id: string | null;
  linked_entity_ids: string[];
  confidence: TimelineBeat['confidence'];
  source_url: string | null;
  is_manual: boolean;
}

interface BriefingRow {
  id: string;
  title_id: string;
  season: number;
  episode: number;
  mode: SpaceBriefing['mode'];
  summary: string;
  watch_order_notes: string | null;
  spotlight_entity_ids: string[];
  source_url: string | null;
  is_manual: boolean;
}

interface ContentRow extends SpaceRow {
  viewing_progress: (SpaceRow['viewing_progress'][number] & { id: string })[];
  entities: EntityRow[];
  entity_facts: FactRow[];
  edges: EdgeRow[];
  timeline_beats: BeatRow[];
  space_briefings: BriefingRow[];
}

// Field by field, so that a column somebody adds later stays on the server until it is added here. `dedup_key` never is,
// see `keysOf`.
const toContent = (row: ContentRow): SpaceContent => ({
  space: toSpace(row),
  entities: row.entities.map((entity) => ({
    id: entity.id,
    kind: entity.kind,
    lane: entity.lane,
    name: entity.name,
    subtitle: entity.subtitle,
    actorName: entity.actor_name,
    tmdbPersonId: entity.tmdb_person_id,
    actorProfilePath: entity.actor_profile_path,
    department: entity.department,
    debutTitleId: entity.debut_title_id,
    debutSeason: entity.debut_season,
    debutEpisode: entity.debut_episode,
    positionX: entity.position_x,
    positionY: entity.position_y,
    isManual: entity.is_manual,
  })),
  facts: row.entity_facts.map((fact) => ({
    id: fact.id,
    entityId: fact.entity_id,
    layer: fact.layer,
    content: fact.content,
    confidence: fact.confidence,
    sourceTitleId: fact.source_title_id,
    sourceSeason: fact.source_season,
    sourceEpisode: fact.source_episode,
    sourceTimestamp: fact.source_timestamp,
    sourceUrl: fact.source_url,
    sourceLabel: fact.source_label,
    isManual: fact.is_manual,
  })),
  edges: row.edges.map((edge) => ({
    id: edge.id,
    fromEntityId: edge.from_entity_id,
    toEntityId: edge.to_entity_id,
    label: edge.label,
    explanation: edge.explanation,
    confidence: edge.confidence,
    sourceTitleId: edge.source_title_id,
    sourceSeason: edge.source_season,
    sourceEpisode: edge.source_episode,
    sourceUrl: edge.source_url,
    isManual: edge.is_manual,
  })),
  beats: row.timeline_beats.map((beat) => ({
    id: beat.id,
    titleId: beat.title_id,
    season: beat.season,
    episode: beat.episode,
    chronologyIndex: beat.chronology_index,
    title: beat.title,
    summary: beat.summary,
    subtext: beat.subtext,
    causeBeatId: beat.cause_beat_id,
    linkedEntityIds: beat.linked_entity_ids,
    confidence: beat.confidence,
    sourceUrl: beat.source_url,
    isManual: beat.is_manual,
  })),
  briefings: row.space_briefings.map((briefing) => ({
    id: briefing.id,
    titleId: briefing.title_id,
    season: briefing.season,
    episode: briefing.episode,
    mode: briefing.mode,
    summary: briefing.summary,
    watchOrderNotes: briefing.watch_order_notes,
    spotlightEntityIds: briefing.spotlight_entity_ids,
    sourceUrl: briefing.source_url,
    isManual: briefing.is_manual,
  })),
  synced: new Map(
    row.entities.flatMap((card) => (isCastKey(card.dedup_key) && !card.is_manual ? [[card.id, regularFrom(card.dedup_key)] as const] : [])),
  ),
});

/** The key of every record that has one, by id. Also of hidden ones, so it is not for an answer. One of the cast sync has a name of TMDB in it. */
const keysOf = (row: ContentRow): ReadonlyMap<string, string> =>
  new Map([row.entities, row.entity_facts, row.edges, row.timeline_beats].flat().map(({ id, dedup_key }) => [id, isCastKey(dedup_key) ? `manual:${id}` : dedup_key]));

/** Whose space it is. The id of the user only counts for the service role, everybody else is who they signed in as. */
export interface SpaceRef {
  readonly userId: string;
  readonly spaceId: string;
}

async function loadRow(db: FunctionCaller, { userId, spaceId }: SpaceRef): Promise<ContentRow> {
  const row = unwrap<ContentRow | null>(
    await db.rpc('space_content', { p_space_id: spaceId, p_user_id: userId }),
  );
  return row ?? fail(404, 'Space not found');
}

export async function loadVisibleSpace(db: FunctionCaller, space: SpaceRef): Promise<VisibleSpace> {
  return gateSpace(toContent(await loadRow(db, space)));
}

/** The cards that the user can see. Null when the space was deleted in the meantime. */
export async function loadShown(db: FunctionCaller, { userId, spaceId }: SpaceRef): Promise<VisibleSpace['shown'] | null> {
  const row = unwrap<ContentRow | null>(await db.rpc('space_content', { p_space_id: spaceId, p_user_id: userId }));
  return row && gateSpace(toContent(row)).shown;
}

/**
 * For /mcp and the research, where a record is addressed by its key. `keys` has only those of visible records.
 * `seenAs`: what is visible to somebody whose markers are otherwise. `space` still has the real ones.
 */
export async function loadSpaceForTools(
  db: FunctionCaller,
  ref: SpaceRef,
  seenAs: (space: SpaceDetail) => SpaceDetail = (space) => space,
): Promise<{ space: SpaceDetail; visible: VisibleSpace; keys: ReadonlyMap<string, string> }> {
  const row = await loadRow(db, ref);
  const content = toContent(row);
  const visible = gateSpace({ ...content, space: seenAs(content.space) });
  const keys = keysOf(row);
  const shown = [visible.entities, visible.facts, visible.edges, visible.beats].flat();
  return { space: content.space, visible, keys: new Map(shown.map(({ id }) => [id, keys.get(id)!])) };
}

export const LANE_OF: Readonly<Record<EntityKind, EntityLane>> = {
  character: 'characters',
  faction: 'factions_places',
  place: 'factions_places',
  turning_point: 'turning_points',
  subtext: 'subtext_motifs',
  motif: 'subtext_motifs',
  glossary: 'glossary',
};

export interface Change {
  readonly table: 'viewing_progress' | 'entities' | 'entity_facts' | 'edges' | 'timeline_beats' | 'space_briefings';
  readonly action: 'insert' | 'update' | 'delete';
  readonly id: string;
  /** Fields of the shared contracts. The columns have the same names in snake case. */
  readonly values?: Readonly<Record<string, unknown>>;
}

/** What a change is decided on. `progressIds` has the row of each title's marker. */
export interface Before {
  readonly content: SpaceContent;
  readonly visible: VisibleSpace;
  readonly progressIds: ReadonlyMap<string, string>;
  /** The key of every record by id, hidden ones too: never say whether one of those exists. */
  readonly keys: ReadonlyMap<string, string>;
  /** The real keys of the cards that a cast sync ever made. */
  readonly castKeys: ReadonlyMap<string, string>;
}

const toColumns = (values: Change['values'] = {}) =>
  Object.fromEntries(
    Object.entries(values).map(([field, value]) => [
      field.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`),
      value,
    ]),
  );

const queues = new Map<string, { last: Promise<unknown>; waiting: number }>();

/**
 * One write after the other in each space, or many at once would keep outrunning each other until some give up.
 * By user as well: somebody who only knows the id of a space must not be able to hold up its owner.
 */
async function inTurn<T>({ userId, spaceId }: SpaceRef, work: () => Promise<T>): Promise<T> {
  const key = `${userId} ${spaceId}`;
  const queue = queues.get(key) ?? { last: Promise.resolve(), waiting: 0 };
  if (queue.waiting >= MAX_WAITING) {
    return fail(503, 'Too many changes at once. Try again in a moment.');
  }
  queues.set(key, queue);
  queue.waiting++;
  const turn = queue.last.then(work, work);
  queue.last = turn;
  try {
    return await turn;
  } finally {
    queue.waiting--;
    if (queue.waiting === 0) {
      queues.delete(key);
    }
  }
}

/**
 * Does what `plan` decides, all of it or nothing, and gives back what is visible afterwards.
 * It is saved only if the space is still as `plan` saw it. Otherwise `plan` decides again on the new state, so what it
 * checked (is this record visible, does something hidden go too) is true at the moment of the write.
 */
export function changeSpace(
  db: FunctionCaller,
  space: SpaceRef,
  plan: (before: Before) => Change[],
): Promise<VisibleSpace> {
  return inTurn(space, () => tryChange(db, space, plan));
}

async function tryChange(
  db: FunctionCaller,
  space: SpaceRef,
  plan: (before: Before) => Change[],
): Promise<VisibleSpace> {
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const row = await loadRow(db, space);
    const content = toContent(row);
    const visible = gateSpace(content);
    const progressIds = new Map(row.viewing_progress.map((marker) => [marker.title_id, marker.id]));
    const castKeys = new Map(row.entities.flatMap((card) => (isCastKey(card.dedup_key) ? [[card.id, card.dedup_key] as const] : [])));
    const before = { content, visible, progressIds, keys: keysOf(row), castKeys };
    const changes = keepSynced(before, plan(before));
    if (changes.length === 0) {
      return visible;
    }
    const after = unwrap<ContentRow | null>(
      await db.rpc('change_space_content', {
        p_space_id: space.spaceId,
        p_user_id: space.userId,
        p_version: row.updated_at,
        p_changes: changes.map((change) => ({ ...change, values: toColumns(change.values) })),
      }),
    );
    if (after) {
      return gateSpace(toContent(after));
    }
  }
  return fail(409, 'This space is being changed somewhere else right now. Try again.');
}
