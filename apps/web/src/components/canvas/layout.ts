import { along, cardCentre, insideCard, linesCross, NODE_HEIGHT, NODE_WIDTH, overlaps, type Point } from './geometry';
import { canvasEntities, type CanvasEntity, type Relation, type TitleOrder } from './graph';

/** Cards stand on this grid, so that neighbours line up. Four steps sideways leave room for a label. */
const STEP_X = 106;
const STEP_Y = 68;
/** How far from what it is linked to a card looks for a place, in steps. */
const REACH = 9;
const GAP = { x: 40, y: 32 };
/** Cards of different groups. */
const GROUP_GAP = { x: 180, y: 110 };
/** Cards that nothing links: room for both islands to grow. */
const ISLAND_GAP = { x: 420, y: 260 };
/** What the label of a line takes. The same for all: a card must not move because a relation got another name. */
const LABEL = { width: 150, height: 20 };
const COST = { crossing: 400, behind: 700, label: 140, short: 5, stranger: 70 };

type Stage = readonly number[];

function compareStages(a: Stage, b: Stage): number {
  const at = a.findIndex((part, index) => part !== b[index]);
  return at < 0 ? 0 : a[at]! - b[at]!;
}

/** When something is first seen: title, specials last, season, episode. */
function stageOf(order: TitleOrder, titleId: string, season: number, episode: number): Stage {
  return [order[titleId] ?? 0, Number(season === 0 && episode > 0), season, episode];
}

interface Link {
  a: string;
  b: string;
  stage: Stage;
}

interface Line {
  a: Point;
  b: Point;
  label: Point;
}

function lineBetween(from: Point, to: Point): Line {
  const a = cardCentre(from);
  const b = cardCentre(to);
  const start = insideCard(a, b, from)?.[1] ?? 0;
  const end = insideCard(a, b, to)?.[0] ?? 1;
  return { a, b, label: along(a, b, (start + end) / 2) };
}

function labelsMeet(a: Point, b: Point): boolean {
  return Math.abs(a.x - b.x) < LABEL.width && Math.abs(a.y - b.y) < LABEL.height;
}

/** What a line costs that runs behind a card or has its label on it. */
function costOver(line: Line, card: Point): number {
  if (insideCard(line.a, line.b, card, 12)) return COST.behind;
  const { x, y } = cardCentre(card);
  const labelled =
    Math.abs(line.label.x - x) < (LABEL.width + NODE_WIDTH) / 2 && Math.abs(line.label.y - y) < (LABEL.height + NODE_HEIGHT) / 2;
  return labelled ? COST.label : 0;
}

/** The length of the line between two cards, and more when its label does not fit. `ends`: links the less connected one has besides. */
function costOfLength(from: Point, to: Point, ends: number): number {
  const dx = Math.abs(to.x - from.x) || 1e-9;
  const dy = Math.abs(to.y - from.y) || 1e-9;
  const length = Math.hypot(dx, dy);
  const visible = length * (1 - Math.min(NODE_WIDTH / dx, NODE_HEIGHT / dy, 1));
  const label = Math.min((LABEL.width * length) / dx, (LABEL.height * length) / dy);
  // Two cards that both have others around them stand further apart.
  const wanted = label + 84 + 40 * Math.min(4, ends);
  // Up and down counts double: a screen is wide.
  return visible * (1 + dy / length) + COST.short * Math.max(0, wanted - visible);
}

class Board {
  readonly at = new Map<string, Point>();
  private readonly links: Link[];
  private readonly linked = new Map<string, string[]>();

  constructor(links: Link[]) {
    this.links = links;
    for (const { a, b } of links) {
      this.linked.set(a, [...this.neighbours(a), b]);
      this.linked.set(b, [...this.neighbours(b), a]);
    }
  }

  neighbours(id: string): readonly string[] {
    return this.linked.get(id) ?? [];
  }

  degree(id: string): number {
    return this.neighbours(id).length;
  }

  /** The best connected card next to this one, or itself: cards with the same one belong together. */
  private group(id: string): string {
    return this.neighbours(id).reduce((best, other) => (this.degree(other) > this.degree(best) ? other : best), id);
  }

  lines(without?: string): (Line & { ends: [string, string] })[] {
    return this.links.flatMap(({ a, b }) => {
      const from = this.at.get(a);
      const to = this.at.get(b);
      return a === without || b === without || !from || !to ? [] : [{ ends: [a, b], ...lineBetween(from, to) }];
    });
  }

  /** Puts a card at the best free place near what it is linked to. Says whether it moved. */
  place(id: string): boolean {
    const near = this.neighbours(id).flatMap((other) => {
      const card = this.at.get(other);
      return card ? [{ other, card, ends: Math.min(this.degree(id), this.degree(other)) - 1 }] : [];
    });
    const now = this.at.get(id);
    if (near.length === 0) {
      if (!now) this.at.set(id, { x: 0, y: 0 });
      return !now;
    }
    const group = this.group(id);
    const related = new Set([id, ...this.neighbours(id)]);
    const others = [...this.at]
      .filter(([other]) => other !== id)
      .map(([other, card]) => ({ other, card, stranger: !related.has(other) && this.group(other) !== group }));
    const lines = this.lines(id);

    const lengths = (point: Point) => near.reduce((sum, { card, ends }) => sum + costOfLength(point, card, ends), 0);
    /** Infinity as soon as it is not better than `limit`. */
    const costAt = (point: Point, limit: number, base: number): number => {
      let cost = base;
      for (const { card } of others) if (overlaps(point, card, GAP.x, GAP.y)) return Infinity;
      const own = near.map(({ other, card }) => ({ other, ...lineBetween(point, card) }));
      own.forEach((line, i) => {
        for (const second of own.slice(i + 1)) if (labelsMeet(line.label, second.label)) cost += COST.label;
      });
      for (const { other, card, stranger } of others) {
        if (stranger && overlaps(point, card, GROUP_GAP.x, GROUP_GAP.y)) cost += COST.stranger;
        for (const line of own) if (line.other !== other) cost += costOver(line, card);
        if (cost >= limit) return Infinity;
      }
      for (const line of lines) {
        cost += costOver(line, point);
        for (const mine of own) {
          if (!line.ends.includes(mine.other) && linesCross(line.a, line.b, mine.a, mine.b)) cost += COST.crossing;
          if (labelsMeet(line.label, mine.label)) cost += COST.label;
        }
        if (cost >= limit) return Infinity;
      }
      return cost;
    };

    const places = new Map<string, { point: Point; base: number }>();
    for (const { card } of near) {
      for (let column = -REACH; column <= REACH; column++) {
        for (let row = -REACH; row <= REACH; row++) {
          const point = { x: card.x + column * STEP_X, y: card.y + row * STEP_Y };
          const key = `${point.x} ${point.y}`;
          if (!places.has(key)) places.set(key, { point, base: lengths(point) });
        }
      }
    }
    const nearest = [...places.values()].sort((p, q) => p.base - q.base || p.point.y - q.point.y || p.point.x - q.point.x);
    let best = now;
    let limit = now ? costAt(now, Infinity, lengths(now)) - 1 : Infinity;
    for (const { point, base } of nearest) {
      if (base >= limit) break;
      const cost = costAt(point, limit, base);
      if (cost < limit) [best, limit] = [point, cost];
    }
    // Everything around is taken. Below the lowest card there is always room.
    best ??= { x: near[0]!.card.x, y: Math.max(...others.map(({ card }) => card.y)) + 3 * STEP_Y };
    this.at.set(id, best);
    return best !== now;
  }

  /** Places these cards, the best connected first and then what is linked to it, and goes over them until none finds a better place. */
  grow(ids: readonly string[]) {
    const left = new Set([...ids].sort((a, b) => this.degree(b) - this.degree(a) || a.localeCompare(b)));
    const placed: string[] = [];
    while (left.size > 0) {
      const links = (id: string) => this.neighbours(id).filter((other) => this.at.has(other)).length;
      const next = [...left].reduce((best, id) => (links(id) > links(best) ? id : best));
      this.place(next);
      placed.push(next);
      left.delete(next);
    }
    for (let round = 0; round < 4; round++) {
      if (!placed.map((id) => this.place(id)).includes(true)) break;
    }
  }

  /** Whether the cards can stand there: not near another card, and not on a line. */
  isFree(cards: readonly Point[], gap: Point): boolean {
    const lines = this.lines();
    return cards.every(
      (card) =>
        [...this.at.values()].every((other) => !overlaps(card, other, gap.x, gap.y)) &&
        lines.every((line) => costOver(line, card) === 0),
    );
  }
}

/** Cards that are linked to each other, directly or through others: the largest group first. */
function islandsOf(ids: readonly string[], board: Board): string[][] {
  const left = new Set(ids);
  const islands: string[][] = [];
  for (const id of ids) {
    if (!left.delete(id)) continue;
    const island = [id];
    for (const member of island) {
      for (const other of board.neighbours(member)) if (left.delete(other)) island.push(other);
    }
    islands.push(island);
  }
  return islands.sort((a, b) => b.length - a.length);
}

function boxOf(cards: Iterable<Point>) {
  const all = [...cards];
  const left = Math.min(...all.map((card) => card.x));
  const top = Math.min(...all.map((card) => card.y));
  const right = Math.max(...all.map((card) => card.x)) + NODE_WIDTH;
  const bottom = Math.max(...all.map((card) => card.y)) + NODE_HEIGHT;
  return { left, top, right, bottom, x: (left + right) / 2, y: (top + bottom) / 2 };
}

/** The first place that `fits`, going outwards from `from`. */
function nearestPlace(from: Point, step: Point, fits: (point: Point) => boolean, leftOnly = false): Point {
  for (let ring = 0; ; ring++) {
    const places: Point[] = [];
    for (let column = -ring; column <= (leftOnly ? 0 : ring); column++) {
      const row = ring - Math.abs(column);
      for (const y of row ? [row, -row] : [0]) places.push({ x: from.x + column * step.x, y: from.y + y * step.y });
    }
    const place = places.find(fits);
    if (place) return place;
  }
}

function addIsland(board: Board, island: ReadonlyMap<string, Point>) {
  let shift = { x: 0, y: 0 };
  if (board.at.size > 0) {
    const [map, own] = [boxOf(board.at.values()), boxOf(island.values())];
    const from = {
      x: Math.round((map.x - own.x) / STEP_X) * STEP_X,
      y: Math.round((map.y - own.y) / STEP_Y) * STEP_Y,
    };
    const moved = ({ x, y }: Point) => [...island.values()].map((card) => ({ x: card.x + x, y: card.y + y }));
    shift = nearestPlace(from, { x: 2 * STEP_X, y: 2 * STEP_Y }, (point) => board.isFree(moved(point), ISLAND_GAP));
  }
  for (const [id, card] of island) board.at.set(id, { x: card.x + shift.x, y: card.y + shift.y });
}

/** Where a card stands, and the only card it was linked to when it came, if there was just one. */
export interface Placed extends Point {
  leafOf: string | null;
}

/**
 * A place for every card from its links alone, so the same data gives the same picture. It grows with
 * the story: what is seen first is placed first, and what comes later fits in around it, so a step
 * forward moves nothing. `before` keeps the cards of the picture on screen in place also when
 * something older is added, such as a note on an episode long seen.
 */
export function arrange(
  entities: readonly CanvasEntity[],
  relations: readonly Relation[],
  order: TitleOrder = {},
  before: ReadonlyMap<string, Point> = new Map(),
): Map<string, Placed> {
  const seen = new Map(
    canvasEntities(entities)
      .map((entity) => [entity.id, stageOf(order, entity.debutTitleId, entity.debutSeason, entity.debutEpisode)] as const)
      .sort(([a, p], [b, q]) => compareStages(p, q) || a.localeCompare(b)),
  );
  const links = relations
    .map(({ edge, history }): Link => {
      const [a, b] = edge.fromEntityId < edge.toEntityId ? [edge.fromEntityId, edge.toEntityId] : [edge.toEntityId, edge.fromEntityId];
      const [first] = [edge, ...history]
        .map((item) => stageOf(order, item.sourceTitleId, item.sourceSeason, item.sourceEpisode))
        .sort(compareStages);
      return { a, b, stage: [first!, seen.get(a)!, seen.get(b)!].sort(compareStages)[2]! };
    })
    .sort((p, q) => p.a.localeCompare(q.a) || p.b.localeCompare(q.b));

  const at = new Map<string, Point>();
  for (const [id, point] of before) if (seen.has(id)) at.set(id, point);
  const loose: string[] = [];
  const leafOf = new Map<string, string>();
  const stages = [...seen.values()].filter((stage, i, all) => i === 0 || compareStages(all[i - 1]!, stage) !== 0);
  for (const stage of stages) {
    const known = links.filter((link) => compareStages(link.stage, stage) <= 0);
    const board = new Board(known);
    for (const [id, point] of at) board.at.set(id, point);
    const ids = [...seen].filter(([, own]) => compareStages(own, stage) === 0).map(([id]) => id);
    const fresh = ids.filter((id) => !at.has(id));

    const linked = fresh.filter((id) => board.degree(id) > 0);
    const islands = islandsOf(linked, board);
    const touches = (island: string[]) => island.some((id) => board.neighbours(id).some((other) => at.has(other)));
    board.grow(islands.filter(touches).flat());
    for (const island of islands.filter((item) => !touches(item))) {
      const own = new Board(known);
      own.grow(island);
      addIsland(board, own.at);
    }

    // Without a link: together, to the left of what was there when the first of them came.
    for (const id of ids.filter((item) => board.degree(item) === 0)) {
      if (!board.at.has(id)) {
        const first = loose.map((item) => board.at.get(item)).find(Boolean);
        const box = boxOf(board.at.values());
        const from = first ?? (board.at.size > 0 ? { x: Math.floor((box.left - NODE_WIDTH - GROUP_GAP.x) / STEP_X) * STEP_X, y: Math.round(box.y / STEP_Y) * STEP_Y } : { x: 0, y: 0 });
        board.at.set(id, nearestPlace(from, { x: 3 * STEP_X, y: 2 * STEP_Y }, (point) => board.isFree([point], GAP), true));
      }
      loose.push(id);
    }

    for (const [id, point] of board.at) at.set(id, point);
    const rank = new Map([...at.keys()].map((id, index) => [id, index]));
    for (const id of ids) {
      const [only, ...more] = board.neighbours(id);
      if (only && more.length === 0 && rank.get(only)! < rank.get(id)!) leafOf.set(id, only);
    }
  }
  return new Map([...at].map(([id, { x, y }]) => [id, { x, y, leafOf: leafOf.get(id) ?? null }]));
}

/**
 * The picture with the cards the user moved: they stand exactly where they were put. A card that was
 * linked to nothing else goes with them, and what would be covered makes room.
 */
export function withMoved(
  placed: ReadonlyMap<string, Placed>,
  moved: ReadonlyMap<string, Point>,
  makeRoom = true,
): Map<string, Point> {
  if (moved.size === 0) return new Map(placed);
  const shiftOf = (id: string): Point => {
    const own = placed.get(id)!;
    const to = moved.get(id);
    if (to) return { x: to.x - own.x, y: to.y - own.y };
    return own.leafOf !== null && placed.has(own.leafOf) ? shiftOf(own.leafOf) : { x: 0, y: 0 };
  };
  const targets = [...placed].map(([id, own]) => {
    const shift = shiftOf(id);
    const point = moved.get(id) ?? { x: own.x + shift.x, y: own.y + shift.y };
    return { id, point, rank: moved.has(id) ? 0 : shift.x || shift.y ? 2 : 1 };
  });
  const result = new Map(targets.map(({ id, point }) => [id, point]));
  if (!makeRoom) return result;
  const taken: Point[] = [];
  for (const { id, point, rank } of targets.sort((a, b) => a.rank - b.rank)) {
    const fits = (place: Point) => taken.every((other) => !overlaps(place, other, 16));
    const place = rank === 0 ? point : nearestPlace(point, { x: STEP_X / 2, y: STEP_Y / 2 }, fits);
    taken.push(place);
    result.set(id, place);
  }
  return result;
}
