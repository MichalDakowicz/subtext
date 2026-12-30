import { cardCentre, insideCard, linesCross, NODE_HEIGHT, NODE_WIDTH, tabBox, type Box, type Point } from './geometry';
import type { Relation } from './graph';
import { LOOSE, type Region } from './regions';
import { lengthOf, routeEdges, wayAround, type Route } from './routing';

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

const waysCross = (p: readonly Point[], q: readonly Point[]) =>
  p.slice(1).some((end, i) => q.slice(1).some((other, j) => linesCross(p[i]!, end, q[j]!, other)));

export interface MapAtRest extends Ranking {
  /** How many lines of each card are not drawn. */
  more: Map<string, number>;
  routes: Map<string, Route>;
}

/**
 * The lines of the map with their ways and labels. Where they end up decides which can stay: between two
 * regions no line crosses a more important one, and each has room for its label.
 */
export function mapAtRest(
  relations: readonly Relation[],
  regions: readonly Region[],
  cards: ReadonlyMap<string, Point>,
  grounds: readonly (Box & { id: string; name: Box })[],
): MapAtRest {
  const without = new Set<string>();
  for (;;) {
    const { drawn, between } = rankLines(relations, regions, cards, grounds, without);
    const more = countUndrawn(relations, drawn);
    const tabs = [...more].map(([id, count]) => tabBox(cards.get(id)!, count));
    const routes = routeEdges(relations.filter(({ edge }) => drawn.has(edge.id)), cards, { names: grounds.map(({ name }) => name), between, tabs });
    const order = [...between.keys()];
    const crosses = (id: string, i: number) => order.slice(0, i).some((other) => waysCross(routes.get(id)!.points, routes.get(other)!.points));
    const worst = order.filter((id, i) => !without.has(id) && (!routes.get(id)!.farLabel || crosses(id, i))).at(-1);
    if (worst === undefined) return { drawn, between, more, routes };
    without.add(worst);
  }
}

/** The lines that explain the map: the short ones that hold each region together, and the strongest between them. The others wait for a look at their card. */
export function rankLines(
  relations: readonly Relation[],
  regions: readonly Region[],
  cards: ReadonlyMap<string, Point>,
  grounds: readonly (Box & { id: string; name: Box })[] = [],
  /** Lines between regions that turned out to disturb: only drawn when a region would have none. */
  without: ReadonlySet<string> = new Set(),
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
  /** The most important lines of a pair, those with a decent way around everything else. */
  const decent = (all: typeof lines, pair: string) =>
    all
      .sort((p, q) => q.weight - p.weight || byId(p, q))
      .slice(0, 4)
      .flatMap((line) => {
        const ends = [regionOf.get(line.from)!.id, regionOf.get(line.to)!.id];
        const around = grounds.filter(({ id }) => !ends.includes(id));
        const way = wayAround(line.from, line.to, cards, [...grounds.map(({ name }) => name), ...around]);
        const points = way && [line.a, ...way, line.b];
        return points && lengthOf(points) < line.length * DETOUR ? [{ line, pair, ends, around, points, count: all.length }] : [];
      });
  const candidates = [...pairs].flatMap(([pair, all]) => decent(all, pair)).sort((p, q) => q.count - p.count || q.line.weight - p.line.weight || byId(p.line, q.line));
  const chosen: typeof candidates = [];
  const crossings = ({ points }: (typeof candidates)[number]) => chosen.filter((other) => waysCross(points, other.points)).length;
  let extra = Math.floor(regions.length / 3);
  // What crosses here will cross with its real way too: found out now it costs nothing.
  for (const item of candidates) {
    if (without.has(item.line.edge.id) || chosen.some(({ pair }) => pair === item.pair) || crossings(item) > 0) continue;
    if (unite(`region ${item.ends[0]}`, `region ${item.ends[1]}`) || extra-- > 0) chosen.push(item);
  }
  // A region that stands alone now tells less than a line that crosses another one. Who has the least choice first: its line may serve the other one too.
  const disturbs = (item: (typeof candidates)[number]) => crossings(item) + Number(without.has(item.line.edge.id));
  const choices = regions.map(({ id }) => candidates.filter(({ ends }) => ends.includes(id)).map((item) => ({ id, item }))).sort((p, q) => p.length - q.length);
  for (const [first, ...others] of choices) {
    if (first && !chosen.some(({ ends }) => ends.includes(first.id))) chosen.push(others.reduce((a, b) => (disturbs(b.item) < disturbs(a.item) ? b : a), first).item);
  }
  for (const { line, around } of chosen) between.set(line.edge.id, around);
  return { drawn: new Set([...drawn.map(({ edge }) => edge.id), ...between.keys()]), between };
}
