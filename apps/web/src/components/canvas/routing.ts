import { along, cardBox, cardCentre, insideBox, insideCard, linesCross, NODE_HEIGHT, NODE_WIDTH, type Box, type Point } from './geometry';
import type { Relation } from './graph';

export interface Route {
  /** From the card that acts to the one it is done to, with the corners it goes around. */
  points: Point[];
  path: string;
  label: LabelBox;
  /** Its place far out, where it is written bigger. Only for the lines between regions, when there is room. */
  farLabel: LabelBox | null;
  /** It ties two regions. */
  between: boolean;
  /** Nothing else is under the label. One that is not free shows only while its card is looked at. */
  free: boolean;
}

export interface LabelBox extends Box {
  /** The text as it is broken into lines. */
  text: string;
}

/** What a label takes. `letter` is the average width of one. */
const LABEL = { letter: 6.1, line: 14, padding: 14, spare: 4 };
const FAR_LABEL = { letter: 12.6, line: 28, padding: 16, spare: 4 };
/** In letters: about as wide as the room between two columns, so that a label fits between two rows of cards. */
const LABEL_WIDTH = 20;
const FAR_WIDTHS = [18, 15, 12];

/** The text in as few lines as `width` letters allow, all about as long. */
function labelSize(text: string, width: number, { letter, line, padding, spare }: typeof LABEL): Omit<LabelBox, 'x' | 'y'> {
  const breakAt = (most: number) =>
    text.split(' ').reduce<string[]>((lines, word) => {
      const last = lines.at(-1);
      return last !== undefined && last.length + 1 + word.length <= most ? [...lines.slice(0, -1), `${last} ${word}`] : [...lines, word];
    }, []);
  const { length } = breakAt(width);
  let least = Math.ceil(text.length / length);
  while (breakAt(least).length > length) least++;
  const lines = breakAt(least);
  return { text: lines.join('\n'), width: Math.max(...lines.map((item) => item.length)) * letter + padding, height: length * line + spare };
}

/** A line keeps this far from cards that are not its own. */
export const CLEARANCE = 8;
/** How far from the corner of a card a line turns, and how much further out the next one that turns there. */
const CORNER = 13;
const CORNER_STEP = 5;
const CORNER_LINES = 4;
const BEND = 40;
const RADIUS = 24;
/** Room between the ends of two lines on one side of a card. */
const PORT_GAP = 14;

const distance = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.y - a.y);
export const lengthOf = (points: readonly Point[]) => points.slice(1).reduce((sum, point, i) => sum + distance(points[i]!, point), 0);

interface Turn {
  x: number;
  y: number;
  /** Away from the card, on each axis. */
  out: Point;
}

const passes = (a: Point, b: Point, { x, y, width, height }: Box, gap: number) => insideBox(a, b, x - gap, y - gap, x + width + gap, y + height + gap) !== null;

/** The shortest way from `start` to `end` around these boxes. `null` when they close every way. */
function shortestWay(start: Point, end: Point, around: readonly Box[]): Turn[] | null {
  const turns: Turn[] = around.flatMap((card) =>
    [-1, 1].flatMap((x) =>
      [-1, 1].map((y) => ({
        x: x < 0 ? card.x - CORNER : card.x + card.width + CORNER,
        y: y < 0 ? card.y - CORNER : card.y + card.height + CORNER,
        out: { x, y },
      })),
    ),
  );
  const known = new Map<Point, { cost: number; from: Point | null }>([[start, { cost: 0, from: null }]]);
  const done = new Set<Point>();
  for (;;) {
    let next: Point | null = null;
    let least = Infinity;
    for (const [point, { cost }] of known) {
      const total = cost + distance(point, end);
      if (total < least && !done.has(point)) [next, least] = [point, total];
    }
    if (!next) return null;
    if (next === end) break;
    done.add(next);
    for (const point of [...turns, end]) {
      const cost = known.get(next)!.cost + distance(next, point) + BEND;
      if (done.has(point) || cost >= (known.get(point)?.cost ?? Infinity)) continue;
      if (!around.some((card) => passes(next, point, card, CLEARANCE))) known.set(point, { cost, from: next });
    }
  }
  const way: Turn[] = [];
  for (let point = known.get(end)!.from; point !== start; point = known.get(point!)!.from) way.unshift(point as Turn);
  return way;
}

/** Where the line between two cards turns to go around the others and around `closed`; nowhere when it is free, `null` when there is no way. */
export function wayAround(a: string, b: string, cards: ReadonlyMap<string, Point>, closed: readonly Box[] = []): Turn[] | null {
  const start = cardCentre(cards.get(a)!);
  const end = cardCentre(cards.get(b)!);
  const others = [...[...cards].filter(([id]) => id !== a && id !== b).map(([, card]) => cardBox(card)), ...closed];
  const around = new Set<Box>();
  let way: Turn[] | null = [];
  // Only what turns out to be in the way is looked at: little, also on a big map.
  for (;;) {
    const points: Point[] = [start, ...way, end];
    const before = around.size;
    for (const box of others) {
      if (!around.has(box) && points.some((point, i) => i > 0 && passes(points[i - 1]!, point, box, CLEARANCE))) around.add(box);
    }
    if (around.size === before) return way;
    way = shortestWay(start, end, [...around]);
    if (!way) return null;
  }
}

interface End {
  point: Point;
  axis: 'x' | 'y';
  low: number;
  high: number;
}

/** Where a line towards `to` leaves its card. */
function leave(card: Point, to: Point): End {
  const centre = cardCentre(card);
  const point = along(centre, to, insideCard(centre, to, card)?.[1] ?? 0);
  const onSide = Math.min(Math.abs(point.x - card.x), Math.abs(point.x - card.x - NODE_WIDTH)) < 0.01;
  return onSide
    ? { point, axis: 'y', low: card.y + 10, high: card.y + NODE_HEIGHT - 10 }
    : { point, axis: 'x', low: card.x + 10, high: card.x + NODE_WIDTH - 10 };
}

/** Ends that meet on one side of a card stand apart, in the order their lines arrive in. */
function spreadEnds(ends: readonly End[]) {
  const sides = new Map<string, End[]>();
  for (const end of ends) {
    const key = `${end.axis} ${end.low} ${Math.round(end.axis === 'x' ? end.point.y : end.point.x)}`;
    sides.set(key, [...(sides.get(key) ?? []), end]);
  }
  for (const side of sides.values()) {
    const { axis, low, high } = side[0]!;
    const gap = Math.min(PORT_GAP, (high - low) / side.length);
    side.sort((p, q) => p.point[axis] - q.point[axis]);
    let least = low;
    for (const { point } of side) {
      point[axis] = Math.max(point[axis], least);
      least = point[axis] + gap;
    }
    let most = high;
    for (const { point } of side.reverse()) {
      point[axis] = Math.min(point[axis], most);
      most = point[axis] - gap;
    }
  }
}

function draw(points: readonly Point[]): string {
  const cut = (corner: Point, other: Point) => along(corner, other, Math.min(RADIUS / (distance(corner, other) || 1), 0.5));
  const at = ({ x, y }: Point) => `${x} ${y}`;
  const turns = points.slice(1, -1).map((corner, i) => ` L ${at(cut(corner, points[i]!))} Q ${at(corner)}, ${at(cut(corner, points[i + 2]!))}`);
  return `M ${at(points[0]!)}${turns.join('')} L ${at(points.at(-1)!)}`;
}

function pointAt(points: readonly Point[], t: number): Point {
  let left = lengthOf(points) * t;
  for (let i = 1; i < points.length; i++) {
    const length = distance(points[i - 1]!, points[i]!);
    if (left <= length) return along(points[i - 1]!, points[i]!, length ? left / length : 0);
    left -= length;
  }
  return points.at(-1)!;
}

/** Whether a line runs through the box of a label. */
function crossesLabel(a: Point, b: Point, label: LabelBox): boolean {
  const left = label.x - label.width / 2;
  const right = label.x + label.width / 2;
  const top = label.y - label.height / 2;
  const bottom = label.y + label.height / 2;
  if ((a.x < left && b.x < left) || (a.x > right && b.x > right) || (a.y < top && b.y < top) || (a.y > bottom && b.y > bottom)) return false;
  return (
    linesCross(a, b, { x: left, y: top }, { x: right, y: bottom }) || linesCross(a, b, { x: left, y: bottom }, { x: right, y: top })
  );
}

/** From the middle outwards. */
const LABEL_PLACES = Array.from({ length: 15 }, (_, step) => (step ? [0.5 - step * 0.03, 0.5 + step * 0.03] : [0.5])).flat();

/** What a line stays clear of besides the cards. */
export interface Ground {
  /** The names of the regions, as they are written. */
  names: readonly Box[];
  /** A line between two regions goes around the others, and its label is read from far away too. The most important first. */
  between: ReadonlyMap<string, readonly Box[]>;
  /** What hangs on the cards far out. */
  tabs: readonly Box[];
}

/** One line per relation, with its label at a free place on it. */
export function routeEdges(relations: readonly Relation[], cards: ReadonlyMap<string, Point>, { names, between, tabs }: Ground = { names: [], between: new Map(), tabs: [] }): Map<string, Route> {
  const ends: End[] = [];
  const turnsAt = new Map<string, number>();
  const lines = relations.map(({ edge }) => {
    const from = cards.get(edge.fromEntityId)!;
    const to = cards.get(edge.toEntityId)!;
    // Cards the user put on top of each other can close every way.
    const turns = wayAround(edge.fromEntityId, edge.toEntityId, cards, [...names, ...(between.get(edge.id) ?? [])]) ?? wayAround(edge.fromEntityId, edge.toEntityId, cards) ?? [];
    const way = turns.map(({ x, y, out }): Point => {
      const key = `${x} ${y}`;
      const used = turnsAt.get(key) ?? 0;
      turnsAt.set(key, used + 1);
      const further = (used % CORNER_LINES) * CORNER_STEP;
      return { x: x + out.x * further, y: y + out.y * further };
    });
    const start = leave(from, way[0] ?? cardCentre(to));
    const end = leave(to, way.at(-1) ?? cardCentre(from));
    ends.push(start, end);
    const clear = [leave(from, turns[0] ?? cardCentre(to)).point, ...turns, leave(to, turns.at(-1) ?? cardCentre(from)).point];
    return { edge, points: [start.point, ...way, end.point], clear };
  });
  spreadEnds(ends);
  for (const line of lines) {
    // Keeping a distance from the next line must not push this one behind a card.
    const { fromEntityId, toEntityId } = line.edge;
    const others = [...[...cards].filter(([id]) => id !== fromEntityId && id !== toEntityId).map(([, card]) => cardBox(card)), ...names];
    const behind = others.some((box) => line.points.some((point, i) => i > 0 && passes(line.points[i - 1]!, point, box, 1)));
    if (behind) line.points = line.clear;
  }

  const routes = new Map<string, Route>();
  // The shortest first: they have the fewest places to choose from.
  const shortestFirst = lines
    .map((line) => ({ ...line, length: lengthOf(line.points) }))
    .sort((p, q) => p.length - q.length || p.edge.id.localeCompare(q.edge.id));
  const meet = (a: Box, b: Box, gap: number) => Math.abs(a.x - b.x) < (a.width + b.width) / 2 + gap && Math.abs(a.y - b.y) < (a.height + b.height) / 2 + gap;
  const centred = (box: Box) => ({ ...box, x: box.x + box.width / 2, y: box.y + box.height / 2 });
  const boxes = [...[...cards.values()].map(cardBox), ...names].map(centred);
  const placeLabel = ({ edge, points }: (typeof lines)[number], sizes: readonly Omit<LabelBox, 'x' | 'y'>[], around: readonly Box[], taken: Box[], gap: number, apart: number) => {
    let best: { label: LabelBox; hits: number; score: number } | null = null;
    for (const [size, t] of sizes.flatMap((size) => LABEL_PLACES.map((t) => [size, t] as const))) {
      const label = { ...pointAt(points, t), ...size };
      const hits = around.filter((box) => meet(box, label, gap)).length + taken.filter((box) => meet(box, label, apart)).length;
      let score = hits * 1000 + Math.abs(t - 0.5);
      if (best && score >= best.score) continue;
      for (const line of lines) {
        if (line.edge !== edge && line.points.some((point, i) => i > 0 && crossesLabel(line.points[i - 1]!, point, label))) score += 10;
      }
      if (!best || score < best.score) best = { label, hits, score };
      if (best.score < 0.01) break;
    }
    if (best!.hits === 0) taken.push(best!.label);
    return best!;
  };
  const [near, far]: [Box[], Box[]] = [[], []];
  const farBoxes = [...boxes, ...tabs.map(centred)];
  // Far out there is little room: the most important ones choose first.
  const farLabels = new Map<string, LabelBox>();
  for (const id of between.keys()) {
    const line = lines.find(({ edge }) => edge.id === id);
    const placed = line && placeLabel(line, FAR_WIDTHS.map((width) => labelSize(line.edge.label, width, FAR_LABEL)), farBoxes, far, 0, FAR_LABEL.line);
    if (placed?.hits === 0) farLabels.set(id, placed.label);
  }
  for (const line of shortestFirst) {
    const { edge, points } = line;
    const { label, hits } = placeLabel(line, [labelSize(edge.label, LABEL_WIDTH, LABEL)], boxes, near, 3, 3);
    routes.set(edge.id, { points, path: draw(points), label, farLabel: farLabels.get(edge.id) ?? null, between: between.has(edge.id), free: hits === 0 });
  }
  return routes;
}
