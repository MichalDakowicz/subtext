import { cardCentre, insideCard, linesCross, NODE_HEIGHT, NODE_WIDTH, type Box, type Point } from './geometry';
import type { Relation } from './graph';
import { LOOSE, type Region } from './regions';
import { wayAround } from './routing';

/** A line to a neighbour, also a diagonal one, is at most this long. */
const SHORT = 1.6 * (NODE_WIDTH + NODE_HEIGHT);
/** How much longer the way around may be than the straight line. */
const DETOUR = 1.5;

export interface Ranking {
  /** The lines that are drawn when no card is looked at. */
  drawn: Set<string>;
  /** Of these the ones between two regions, with the grounds of the others, which they go around. */
  between: Map<string, readonly Box[]>;
}

/** How many lines of each card are not drawn, for the cards that have such. */
export function countUndrawn(relations: readonly Relation[], drawn: ReadonlySet<string>): Map<string, number> {
  const more = new Map<string, number>();
  for (const { edge } of relations) {
    if (drawn.has(edge.id)) continue;
    for (const id of [edge.fromEntityId, edge.toEntityId]) more.set(id, (more.get(id) ?? 0) + 1);
  }
  return more;
}

/** The lines that explain the map: the short ones that hold each region together, and the strongest between them. The others wait for a look at their card. */
export function rankLines(
  relations: readonly Relation[],
  regions: readonly Region[],
  cards: ReadonlyMap<string, Point>,
  grounds: readonly (Box & { id: string; name: Box })[] = [],
): Ranking {
  const between: Ranking['between'] = new Map();
  const regionOf = new Map(regions.flatMap((region) => region.members.map((id) => [id, region] as const)));
  const links = new Map<string, number>();
  for (const { edge } of relations) for (const id of [edge.fromEntityId, edge.toEntityId]) links.set(id, (links.get(id) ?? 0) + 1);

  const groups = new Map<string, string>();
  const groupOf = (id: string): string => (groups.has(id) ? groupOf(groups.get(id)!) : id);
  /** Whether the two were apart until now. */
  const unite = (p: string, q: string) => {
    const [a, b] = [groupOf(p), groupOf(q)];
    if (a !== b) groups.set(a, b);
    return a !== b;
  };

  const lines = relations.map(({ edge }) => {
    const [from, to] = [edge.fromEntityId, edge.toEntityId];
    const [a, b] = [cardCentre(cards.get(from)!), cardCentre(cards.get(to)!)];
    const isBlocked = [...cards].some(([id, card]) => id !== from && id !== to && insideCard(a, b, card));
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    // Well connected cards, a fact before a reading, near each other and in few words: it has to be read from far away.
    const weight = links.get(from)! + links.get(to)! + 2 * Number(edge.confidence === 'confirmed') - edge.label.length / 3 - length / 150;
    return { edge, from, to, a, b, isBlocked, length, weight };
  });
  const byId = (p: { edge: { id: string } }, q: { edge: { id: string } }) => p.edge.id.localeCompare(q.edge.id);

  const drawn: typeof lines = [];
  const inside = lines.filter(({ from, to }) => regionOf.get(from) === regionOf.get(to) && regionOf.get(from)!.id !== LOOSE);
  const cost = (line: (typeof lines)[number]) => line.length + (line.isBlocked ? 500 : 0);
  for (const line of inside.sort((p, q) => cost(p) - cost(q) || byId(p, q))) {
    const isNeeded = unite(line.from, line.to);
    const isClear = !line.isBlocked && line.length < SHORT && !drawn.some((other) => linesCross(line.a, line.b, other.a, other.b));
    if (!isNeeded && !isClear) continue;
    drawn.push(line);
  }

  const pairs = new Map<string, typeof lines>();
  for (const line of lines) {
    const ends = [regionOf.get(line.from)!.id, regionOf.get(line.to)!.id].sort();
    if (ends[0] !== ends[1]) pairs.set(ends.join(' '), [...(pairs.get(ends.join(' ')) ?? []), line]);
  }
  /** The most important line of a pair that has a decent way around everything else. */
  const best = (all: typeof lines) => {
    for (const line of all.sort((p, q) => q.weight - p.weight || byId(p, q)).slice(0, 4)) {
      const own = [regionOf.get(line.from)!.id, regionOf.get(line.to)!.id];
      const around = grounds.filter(({ id }) => !own.includes(id));
      const way = wayAround(line.from, line.to, cards, [...grounds.map(({ name }) => name), ...around]);
      if (!way) continue;
      const points = [line.a, ...way, line.b];
      const length = points.slice(1).reduce((sum, point, i) => sum + Math.hypot(point.x - points[i]!.x, point.y - points[i]!.y), 0);
      if (length < line.length * DETOUR) return [{ line, around, count: all.length }];
    }
    return [];
  };
  const strongest = [...pairs.values()].flatMap(best).sort((p, q) => q.count - p.count || q.line.weight - p.line.weight || byId(p.line, q.line));
  let extra = Math.floor(regions.length / 3);
  for (const { line, around } of strongest) {
    const isNeeded = unite(`region ${regionOf.get(line.from)!.id}`, `region ${regionOf.get(line.to)!.id}`);
    if (isNeeded || extra-- > 0) between.set(line.edge.id, around);
  }
  return { drawn: new Set([...drawn.map(({ edge }) => edge.id), ...between.keys()]), between };
}
