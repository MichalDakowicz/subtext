import type { Edge, Entity, EntityFact, EntityLane } from '@subtext/shared';

export type CanvasLane = Exclude<EntityLane, 'glossary'>;

export const LANES: readonly { id: CanvasLane; label: string; pill: string }[] = [
  { id: 'characters', label: 'Characters', pill: 'Characters' },
  { id: 'factions_places', label: 'Factions & Places', pill: 'Places' },
  { id: 'turning_points', label: 'Turning Points', pill: 'Beats' },
  { id: 'subtext_motifs', label: 'Subtext & Motifs', pill: 'Subtext' },
];

/** `titleOrder` maps a title id to its watch order; needed once a space holds several titles. */
export type TitleOrder = Readonly<Record<string, number>>;

export interface Relation {
  /** The newest edge of the pair: the one the canvas draws. */
  edge: Edge;
  /** Older edges of the same pair, newest first. */
  history: Edge[];
}

export function canvasEntities(entities: readonly Entity[]): Entity[] {
  return entities.filter((entity) => entity.lane !== 'glossary');
}

/** One relation per unordered pair of entities on the canvas. */
export function pairRelations(
  entities: readonly Entity[],
  edges: readonly Edge[],
  titleOrder: TitleOrder = {},
): Relation[] {
  const ids = new Set(canvasEntities(entities).map((entity) => entity.id));
  const newestFirst = [...edges].sort(
    (a, b) =>
      (titleOrder[b.sourceTitleId] ?? 0) - (titleOrder[a.sourceTitleId] ?? 0) ||
      b.sourceSeason - a.sourceSeason ||
      b.sourceEpisode - a.sourceEpisode ||
      a.id.localeCompare(b.id),
  );
  const pairs = new Map<string, Relation>();
  for (const edge of newestFirst) {
    const { fromEntityId: from, toEntityId: to } = edge;
    if (from === to || !ids.has(from) || !ids.has(to)) continue;
    const key = JSON.stringify(from < to ? [from, to] : [to, from]);
    const relation = pairs.get(key);
    if (relation) relation.history.push(edge);
    else pairs.set(key, { edge, history: [] });
  }
  return [...pairs.values()];
}

export function otherEnd(edge: Edge, id: string): string {
  return edge.fromEntityId === id ? edge.toEntityId : edge.fromEntityId;
}

/**
 * How an edge reads from one of its ends: `label → other` when this end does it, `other → label`
 * when it is done to it. `sentence` is the full form for screen readers.
 */
export function describeEdge(edge: Edge, selfId: string, names: ReadonlyMap<string, string>) {
  const outgoing = edge.fromEntityId === selfId;
  const other = names.get(otherEnd(edge, selfId)) ?? '';
  return {
    outgoing,
    other,
    text: outgoing ? `${edge.label} → ${other}` : `${other} → ${edge.label}`,
    sentence: `${names.get(edge.fromEntityId)} ${edge.label} ${names.get(edge.toEntityId)}`,
  };
}

export function relationsOf(relations: readonly Relation[], id: string): Relation[] {
  return relations.filter(({ edge }) => edge.fromEntityId === id || edge.toEntityId === id);
}

/** A node is an interpretation only when nothing about it is confirmed. */
export function isInterpretation(facts: readonly EntityFact[], entityId: string): boolean {
  const own = facts.filter((fact) => fact.entityId === entityId);
  return own.length > 0 && own.every((fact) => fact.confidence === 'interpretation');
}

export function episodeTag(season: number, episode: number): string {
  return `S${String(season).padStart(2, '0')}E${String(episode).padStart(2, '0')}`;
}

export function subLine(entity: Entity): string {
  return (entity.kind === 'character' ? entity.actorName : null) ?? entity.subtitle ?? '';
}
