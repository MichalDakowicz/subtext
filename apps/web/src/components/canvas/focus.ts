import { cardCentre, insideCard, NODE_HEIGHT, NODE_WIDTH, type Point } from './geometry';
import { otherEnd, relationsOf, type Relation } from './graph';
import { CLEARANCE } from './routing';

const STEP = { x: NODE_WIDTH + 32, y: NODE_HEIGHT + 24 };
/** The form of the canvas beside the inspector. */
const ROOM_RATIO = 1.45;
/** Between the card in the middle and the ones around it, for the labels. */
const ROOM = { x: 180, y: 110 };

/**
 * One card in the middle and everything it is linked to in a ring around it, so that no line meets
 * another card. Each stands in about the direction it has on the map, `at`.
 */
export function focusOn(id: string, relations: readonly Relation[], at: ReadonlyMap<string, Point>): Map<string, Point> {
  const centre = cardCentre(at.get(id)!);
  const angle = (other: string) => {
    const { x, y } = cardCentre(at.get(other)!);
    return Math.atan2(y - centre.y, x - centre.x);
  };
  const around = relationsOf(relations, id)
    .map(({ edge }) => otherEnd(edge, id))
    .sort((a, b) => angle(a) - angle(b) || a.localeCompare(b));

  // The ring has `columns` cards above and below and `rows` at each side: the form that takes the least room on the screen.
  let best: { places: Point[]; size: number } | null = null;
  for (let columns = 1; columns <= Math.max(1, around.length); columns++) {
    const rows = Math.max(0, Math.ceil(around.length / 2) - columns);
    const nearest = Math.max(NODE_WIDTH + ROOM.x, ((columns - 1) * STEP.x) / 2);
    const above = Math.max(NODE_HEIGHT + ROOM.y, ((rows - 1) * STEP.y) / 2 + STEP.y);
    const line = (count: number, step: number) => Array.from({ length: count }, (_, i) => (i - (count - 1) / 2) * step);
    // An odd one leaves its gap at the bottom, or at the left when nothing stands there.
    const missing = 2 * (columns + rows) - around.length;
    // Further out at the sides until no card is in the way of the line to another one.
    for (let beside = nearest; beside < nearest + 10 * STEP.x; beside += 32) {
      const places = [
        ...line(columns, STEP.x).map((x) => ({ x, y: -above })),
        ...line(columns - missing, STEP.x).map((x) => ({ x, y: above })),
        ...line(rows, STEP.y).flatMap((y) => [{ x: -beside, y }, { x: beside, y }]),
      ];
      const width = (rows > 0 ? 2 * beside : (columns - 1) * STEP.x) + NODE_WIDTH;
      const size = Math.max(width / ROOM_RATIO, 2 * above + NODE_HEIGHT);
      if (best && size >= best.size - 1) break;
      const middle = cardCentre({ x: 0, y: 0 });
      if (places.some((place) => places.some((other) => other !== place && insideCard(middle, cardCentre(place), other, CLEARANCE)))) continue;
      best = { places, size };
      break;
    }
  }
  const places = best!.places.sort((p, q) => Math.atan2(p.y, p.x) - Math.atan2(q.y, q.x));

  // Both go around in the same direction; turned so that all are as near as they can be to where they are on the map.
  const off = (turn: number) =>
    around.reduce((sum, other, i) => {
      const { x, y } = places[(i + turn) % places.length]!;
      return sum - Math.cos(Math.atan2(y, x) - angle(other));
    }, 0);
  const turn = around.reduce((least, _, i) => (off(i) < off(least) - 1e-9 ? i : least), 0);
  return new Map([[id, { x: 0, y: 0 }], ...around.map((other, i) => [other, places[(i + turn) % places.length]!] as const)]);
}
