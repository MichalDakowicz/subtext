import { NODE_HEIGHT, NODE_WIDTH, LANE_GAP, type Point } from './layout';

export interface Route {
  path: string;
  /** Where the edge leaves its two cards. */
  ends: [Point, Point];
  /** Label anchor next to each end, in the empty strip beside that card. */
  labels: [Point, Point];
}

const CLEARANCE = 8;
const BULGE = 56;

function curve(a: Point, b: Point): string {
  const mid = (a.x + b.x) / 2;
  return `C ${mid} ${a.y}, ${mid} ${b.y}, ${b.x} ${b.y}`;
}

/** The free height in a column of cards that lies closest to `wanted`. */
function freeHeight(column: readonly Point[], wanted: number): number {
  const blocked = (y: number) =>
    column.some((card) => y > card.y - CLEARANCE && y < card.y + NODE_HEIGHT + CLEARANCE);
  if (!blocked(wanted)) return wanted;
  return column
    .flatMap((card) => [card.y - CLEARANCE, card.y + NODE_HEIGHT + CLEARANCE])
    .filter((y) => !blocked(y))
    .reduce((best, y) => (Math.abs(y - wanted) < Math.abs(best - wanted) ? y : best), Infinity);
}

/**
 * A dashed connector from card `a` to card `b` that goes around the other cards: it crosses a
 * column in between through a gap, and curves only in the empty strips between columns.
 */
export function routeEdge(a: Point, b: Point, cards: readonly Point[]): Route {
  const flipped = a.x > b.x;
  const [left, right] = flipped ? [b, a] : [a, b];
  const order = (start: Point, end: Point): [Point, Point] => (flipped ? [end, start] : [start, end]);

  if (right.x - left.x < NODE_WIDTH) {
    const start = { x: left.x, y: left.y + NODE_HEIGHT / 2 };
    const end = { x: right.x, y: right.y + NODE_HEIGHT / 2 };
    const out = Math.min(start.x, end.x) - BULGE;
    // A cubic reaches three quarters of the way to its control points.
    const control = Math.min(start.x, end.x) - (BULGE * 4) / 3;
    return {
      path: `M ${start.x} ${start.y} C ${control} ${start.y}, ${control} ${end.y}, ${end.x} ${end.y}`,
      ends: order(start, end),
      labels: order(
        { x: out, y: start.y + (end.y - start.y) * 0.2 },
        { x: out, y: end.y - (end.y - start.y) * 0.2 },
      ),
    };
  }

  const start = { x: left.x + NODE_WIDTH, y: left.y + NODE_HEIGHT / 2 };
  const end = { x: right.x, y: right.y + NODE_HEIGHT / 2 };
  const between = cards
    .filter((card) => card.x >= start.x && card.x + NODE_WIDTH <= end.x)
    .sort((p, q) => p.x - q.x);
  const columns: Point[][] = [];
  let edge = -Infinity;
  for (const card of between) {
    if (card.x >= edge) columns.push([]);
    columns[columns.length - 1]!.push(card);
    edge = Math.max(edge, card.x + NODE_WIDTH);
  }

  const points: Point[] = [start];
  let path = `M ${start.x} ${start.y}`;
  for (const column of columns) {
    const from = column[0]!.x;
    const to = Math.max(...column.map((card) => card.x)) + NODE_WIDTH;
    const wanted = start.y + ((end.y - start.y) * ((from + to) / 2 - start.x)) / (end.x - start.x);
    const y = freeHeight(column, wanted);
    path += ` ${curve(points[points.length - 1]!, { x: from, y })} L ${to} ${y}`;
    points.push({ x: from, y }, { x: to, y });
  }
  path += ` ${curve(points[points.length - 1]!, end)}`;
  points.push(end);

  const beside = (card: Point, next: Point, direction: 1 | -1): Point => {
    const width = Math.min(LANE_GAP, Math.abs(next.x - card.x));
    return { x: card.x + (direction * width) / 2, y: (card.y + next.y) / 2 };
  };
  return {
    path,
    ends: order(start, end),
    labels: order(beside(start, points[1]!, 1), beside(end, points[points.length - 2]!, -1)),
  };
}

export const PILL_HEIGHT = 20;
export const PILL_MAX_WIDTH = 104;

/** Moves labels that would sit on each other down until none do. */
export function separateLabels(labels: ReadonlyMap<string, Point>): Map<string, Point> {
  const placed = new Map<string, Point>();
  const ordered = [...labels].sort(([a, p], [b, q]) => p.y - q.y || a.localeCompare(b));
  for (const [id, label] of ordered) {
    const point = { ...label };
    let hit: Point | undefined;
    while (
      (hit = [...placed.values()].find(
        (other) => Math.abs(other.x - point.x) < PILL_MAX_WIDTH && Math.abs(other.y - point.y) < PILL_HEIGHT + 2,
      ))
    ) {
      point.y = hit.y + PILL_HEIGHT + 2;
    }
    placed.set(id, point);
  }
  return placed;
}
