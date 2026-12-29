import type { Confidence, EntityLane, VisibleEdge, VisibleEntity, VisibleFact } from '@subtext/shared';

/** What the canvas needs of the records: what the server sends, and the sample data fits it too. */
export type CanvasEntity = Omit<VisibleEntity, 'confidence' | 'facts'>;
export type CanvasEdge = VisibleEdge;
export type CanvasFact = VisibleFact;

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
  edge: CanvasEdge;
  /** Older edges of the same pair, newest first. */
  history: CanvasEdge[];
}

export function canvasEntities<T extends CanvasEntity>(entities: readonly T[]): T[] {
  return entities.filter((entity) => entity.lane !== 'glossary');
}

/** One relation per unordered pair of entities on the canvas. */
export function pairRelations(
  entities: readonly CanvasEntity[],
  edges: readonly CanvasEdge[],
  titleOrder: TitleOrder = {},
): Relation[] {
  const ids = new Set(canvasEntities(entities).map((entity) => entity.id));
  const isSpecial = (edge: CanvasEdge) => Number(edge.sourceSeason === 0 && edge.sourceEpisode > 0);
  const newestFirst = [...edges].sort(
    (a, b) =>
      (titleOrder[b.sourceTitleId] ?? 0) - (titleOrder[a.sourceTitleId] ?? 0) ||
      isSpecial(b) - isSpecial(a) ||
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

export function otherEnd(edge: CanvasEdge, id: string): string {
  return edge.fromEntityId === id ? edge.toEntityId : edge.fromEntityId;
}

/**
 * How an edge reads from one of its ends: `label → other` when this end does it, `other → label`
 * when it is done to it. `sentence` is the full form for screen readers.
 */
export function describeEdge(edge: CanvasEdge, selfId: string, names: ReadonlyMap<string, string>) {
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

/** What backs a node: an interpretation only when nothing about it is confirmed, `null` without a visible fact. */
export function confidenceOf(facts: readonly CanvasFact[], entityId: string): Confidence | null {
  const own = facts.filter((fact) => fact.entityId === entityId);
  if (own.length === 0) return null;
  return own.every((fact) => fact.confidence === 'interpretation') ? 'interpretation' : 'confirmed';
}

/** Whether a filter keeps a node. One that nothing backs stays only as an end of a line that matches. */
export function matchesConfidence(
  facts: readonly CanvasFact[],
  relations: readonly Relation[],
  entityId: string,
  filter: Confidence,
): boolean {
  const own = confidenceOf(facts, entityId);
  return own ? own === filter : relationsOf(relations, entityId).some(({ edge }) => edge.confidence === filter);
}

export function subLine(entity: CanvasEntity): string {
  return (entity.kind === 'character' ? entity.actorName : null) ?? entity.subtitle ?? '';
}
