export interface Point {
  x: number;
  y: number;
}

export const NODE_WIDTH = 224;
export const NODE_HEIGHT = 100;

export interface Box extends Point {
  width: number;
  height: number;
}

/** What a card takes. */
export const cardBox = ({ x, y }: Point): Box => ({ x, y, width: NODE_WIDTH, height: NODE_HEIGHT });

/** The tab with the number of lines not drawn, which hangs on a card far out. As in the styles. */
export function tabBox({ x, y }: Point, count: number): Box {
  const width = 20 + 14.4 * `+${count}`.length;
  return { x: x + NODE_WIDTH - 36 - width, y: y + NODE_HEIGHT, width, height: 29 };
}

/** The box around all of these cards. */
export function boxOf(cards: readonly Point[]) {
  const left = Math.min(...cards.map((card) => card.x));
  const top = Math.min(...cards.map((card) => card.y));
  const width = Math.max(...cards.map((card) => card.x)) + NODE_WIDTH - left;
  const height = Math.max(...cards.map((card) => card.y)) + NODE_HEIGHT - top;
  return { left, top, width, height };
}

export function cardCentre(card: Point): Point {
  return { x: card.x + NODE_WIDTH / 2, y: card.y + NODE_HEIGHT / 2 };
}

export function overlaps(a: Point, b: Point, gapX = 0, gapY = gapX): boolean {
  return Math.abs(a.x - b.x) < NODE_WIDTH + gapX && Math.abs(a.y - b.y) < NODE_HEIGHT + gapY;
}

export function along(a: Point, b: Point, t: number): Point {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

const side = (a: Point, b: Point, c: Point) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);

/** Whether the lines a-b and c-d cross; a shared end or a mere touch does not count. */
export function linesCross(a: Point, b: Point, c: Point, d: Point): boolean {
  return side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0;
}

/** The part of the line a-b inside a card grown by `gap`, as two fractions of its length. */
export function insideCard(a: Point, b: Point, card: Point, gap = 0): [number, number] | null {
  return insideBox(a, b, card.x - gap, card.y - gap, card.x + NODE_WIDTH + gap, card.y + NODE_HEIGHT + gap);
}

export function insideBox(a: Point, b: Point, left: number, top: number, right: number, bottom: number): [number, number] | null {
  // Most cards are nowhere near: this runs for every line and card.
  if ((a.x <= left && b.x <= left) || (a.x >= right && b.x >= right)) return null;
  if ((a.y <= top && b.y <= top) || (a.y >= bottom && b.y >= bottom)) return null;
  // An upright or level line divides by zero here, and the infinities say what is true: between those two sides all along.
  const x1 = (left - a.x) / (b.x - a.x);
  const x2 = (right - a.x) / (b.x - a.x);
  const y1 = (top - a.y) / (b.y - a.y);
  const y2 = (bottom - a.y) / (b.y - a.y);
  const from = Math.max(0, Math.min(x1, x2), Math.min(y1, y2));
  const to = Math.min(1, Math.max(x1, x2), Math.max(y1, y2));
  return from < to ? [from, to] : null;
}
