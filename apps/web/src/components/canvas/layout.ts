import { NODE_HEIGHT, NODE_WIDTH, overlaps, type Point } from './geometry';
import { canvasEntities, type CanvasEntity, type Relation, type TitleOrder } from './graph';
import { joinRegions, LOOSE, type Region, type Tie } from './regions';

/** Cards of a region stand in rows and columns. The room between two rows takes a label of two lines. */
const STEP = { x: NODE_WIDTH + 40, y: NODE_HEIGHT + 52 };
const REGION_GAP = 130;
/** Above a region, for its name. */
export const TITLE_HEIGHT = 76;
/** Between the two rows of regions, without the names of the lower one. */
const STREET = 150;
/** What a map is seen in: a screen is wide. */
const SCREEN = { width: 1316, height: 676 };
/** New regions make the map wider than a screen: what comes later makes it higher. */
const FOUNDING = 1.15;

/** What it costs when all cards were in regions between two others. */
const CLOSED_IN = 3000;

type Stage = readonly number[];

function compareStages(a: Stage, b: Stage): number {
  const at = a.findIndex((part, index) => part !== b[index]);
  return at < 0 ? 0 : a[at]! - b[at]!;
}

/** When something is first seen: title, specials last, season, episode. */
function stageOf(order: TitleOrder, titleId: string, season: number, episode: number): Stage {
  return [order[titleId] ?? 0, Number(season === 0 && episode > 0), season, episode];
}

/**
 * The ground a region stands on. Regions stand in two rows along a street and grow away from it, so
 * that none is ever closed in: later cards find a place at the edge of theirs and nothing has to move.
 */
interface Plot {
  region: Region;
  /** Above the street or below it. */
  side: -1 | 1;
  /** Where column 0 begins. Columns go from `first` to `last`, rows from 0, at the street, to `depth` - 1. */
  left: number;
  first: number;
  last: number;
  depth: number;
  cards: Map<string, Cell>;
}

interface Cell {
  column: number;
  row: number;
}

const startOf = (plot: Plot) => plot.left + plot.first * STEP.x;
const endOf = (plot: Plot) => plot.left + plot.last * STEP.x + NODE_WIDTH;
const depthOf = (plot: Plot) => plot.depth * STEP.y - (STEP.y - NODE_HEIGHT) + TITLE_HEIGHT;
const capacityOf = (plot: Plot) => (plot.last - plot.first + 1) * plot.depth;

function pointOf({ left, side }: Plot, { column, row }: Cell): Point {
  return { x: left + column * STEP.x, y: side > 0 ? STREET / 2 + TITLE_HEIGHT + row * STEP.y : -STREET / 2 - NODE_HEIGHT - row * STEP.y };
}

/** How wide the map is, or would be in the form of a screen when it is higher than that. */
function widthOnScreen(plots: readonly Plot[], stretch = 1): number {
  const width = Math.max(...plots.map(endOf)) - Math.min(...plots.map(startOf));
  const height = [-1, 1].reduce((sum, side) => sum + Math.max(0, ...plots.filter((plot) => plot.side === side).map(depthOf)), STREET);
  return Math.max(width, (height * stretch * SCREEN.width) / SCREEN.height);
}

class Town {
  readonly regions: Region[] = [];
  /** From left to right. */
  private readonly rows: Record<-1 | 1, Plot[]> = { [-1]: [], 1: [] };
  private links: ReadonlyMap<string, readonly string[]> = new Map();

  get plots(): Plot[] {
    return [...this.rows[-1], ...this.rows[1]];
  }

  add(entities: ReadonlyMap<string, CanvasEntity>, ties: readonly Tie[], fresh: readonly string[]) {
    const links = new Map<string, string[]>();
    for (const { from, to } of ties) {
      links.set(from, [...(links.get(from) ?? []), to]);
      links.set(to, [...(links.get(to) ?? []), from]);
    }
    this.links = links;
    joinRegions(this.regions, entities, ties, fresh);
    this.widen();
    this.found(this.regions.filter((region) => !this.plots.some((plot) => plot.region === region)));
    for (const plot of this.plots.sort((p, q) => q.region.members.length - p.region.members.length)) this.settle(plot);
  }

  private linksOf(id: string): readonly string[] {
    return this.links.get(id) ?? [];
  }

  /** Makes room for fresh cards: rows, or columns for a region at an end of its row, whatever keeps the map in the form of a screen. */
  private widen() {
    const full = this.plots.filter((plot) => capacityOf(plot) < plot.region.members.length);
    const deepen = (plot: Plot) => {
      plot.depth = Math.max(plot.depth, Math.ceil(plot.region.members.length / (plot.last - plot.first + 1)));
    };
    const deep = new Map(full.map((plot) => [plot, plot.depth]));
    full.forEach(deepen);
    for (let changed = true; changed; ) {
      changed = false;
      for (const plot of full) {
        const row = this.rows[plot.side];
        const { first, last, depth } = plot;
        // Of two sides the one that leaves the best connected card more in the middle.
        const [hub] = [...plot.cards].sort(([a], [b]) => this.linksOf(b).length - this.linksOf(a).length);
        const ways = [...(plot === row.at(-1) ? [{ first, last: last + 1 }] : []), ...(plot === row[0] ? [{ first: first - 1, last }] : [])];
        if (hub && hub[1].column * 2 < first + last) ways.reverse();
        const now = widthOnScreen(this.plots);
        for (const way of ways) {
          Object.assign(plot, way, { depth: deep.get(plot) });
          deepen(plot);
          if (plot.depth < depth && widthOnScreen(this.plots) < now) {
            changed = true;
            break;
          }
          Object.assign(plot, { first, last, depth });
        }
      }
    }
  }

  /** Finds the places of new regions together: tied ones near each other, and the map in the form of a screen. */
  private found(regions: readonly Region[]) {
    if (regions.length === 0) return;
    const bySize = [...regions].sort((p, q) => q.members.length - p.members.length);
    const regionOf = new Map(this.regions.flatMap((region) => region.members.map((id) => [id, region.id] as const)));
    const pulls = new Map<string, number>();
    for (const [id, others] of this.links) {
      for (const other of others) {
        const pair = `${regionOf.get(id)} ${regionOf.get(other)}`;
        if (regionOf.has(id) && regionOf.has(other)) pulls.set(pair, (pulls.get(pair) ?? 0) + 1);
      }
    }
    interface Plan {
      side: -1 | 1;
      atEnd: boolean;
      region: Region;
    }
    const build = (plan: readonly Plan[], rows: number): Record<-1 | 1, Plot[]> => {
      const result = { [-1]: [...this.rows[-1]], 1: [...this.rows[1]] };
      for (const { side, atEnd, region } of plan) {
        const row = result[side];
        const columns = Math.max(region.id === LOOSE ? 1 : 2, Math.ceil(region.members.length / rows));
        const width = columns * STEP.x - (STEP.x - NODE_WIDTH);
        const left = row.length === 0 ? 0 : atEnd ? endOf(row.at(-1)!) + REGION_GAP : startOf(row[0]!) - REGION_GAP - width;
        const plot: Plot = { region, side, left, first: 0, last: columns - 1, depth: Math.ceil(region.members.length / columns), cards: new Map() };
        if (atEnd) row.push(plot);
        else row.unshift(plot);
      }
      // On an empty map both rows are new, and stand in the middle of each other.
      if (this.plots.length === 0 && result[1].length > 0 && result[-1].length > 0) {
        const middle = (row: Plot[]) => (startOf(row[0]!) + endOf(row.at(-1)!)) / 2;
        const shift = middle(result[-1]) - middle(result[1]);
        for (const plot of result[1]) plot.left += shift;
      }
      return result;
    };
    const costOf = (rows: Record<-1 | 1, Plot[]>) => {
      const plots = [...rows[-1], ...rows[1]];
      let far = 0;
      let count = 0;
      plots.forEach((p, i) => {
        for (const q of plots.slice(i + 1)) {
          const weight = pulls.get(`${p.region.id} ${q.region.id}`) ?? 0;
          const x = Math.abs(startOf(p) + endOf(p) - startOf(q) - endOf(q)) / 2;
          far += weight * (x + (p.side === q.side ? 0 : STREET + STEP.y));
          count += weight;
        }
      });
      // A region between two others can only grow away from the street: the large ones go to the ends.
      const closedIn = [-1, 1].flatMap((side) => plots.filter((plot) => plot.side === side).slice(1, -1));
      const crowd = closedIn.reduce((sum, { region }) => sum + (region.id === LOOSE ? 0 : region.members.length), 0) / plots.reduce((sum, { region }) => sum + region.members.length, 0);
      return widthOnScreen(plots, FOUNDING) + far / (count || 1) + crowd * CLOSED_IN;
    };
    let best: { plan: Plan[]; rows: number; cost: number } | null = null;
    for (const rows of [2, 3, 4, 5, 6]) {
      let plan: Plan[] = [];
      let cost = Infinity;
      const better = (next: Plan[]) => {
        const price = costOf(build(next, rows));
        if (price >= cost - 0.01) return false;
        [plan, cost] = [next, price];
        return true;
      };
      for (const region of bySize) {
        const before = plan;
        cost = Infinity;
        for (const side of [-1, 1] as const) for (const atEnd of [true, false]) better([...before, { side, atEnd, region }]);
      }
      const ends = ([-1, 1] as const).flatMap((side) => [true, false].map((atEnd) => ({ side, atEnd })));
      for (let round = 0; round < 12; round++) {
        const tries = plan.flatMap((item, i) => {
          const rest = plan.filter((other) => other !== item);
          return [...rest, null].flatMap((_, to) => ends.filter((end) => to !== i || end.side !== item.side || end.atEnd !== item.atEnd).map((end) => [...rest.slice(0, to), { ...item, ...end }, ...rest.slice(to)]));
        });
        if (!tries.map(better).includes(true)) break;
      }
      if (!best || cost < best.cost - 0.01) best = { plan, rows, cost };
    }
    const built = build(best!.plan, best!.rows);
    this.rows[-1] = built[-1];
    this.rows[1] = built[1];
  }

  /** Gives the fresh cards of a region the free cells where their lines are short and cross little. */
  private settle(plot: Plot) {
    const fresh = plot.region.members.filter((id) => !plot.cards.has(id));
    if (fresh.length === 0) return;
    const inside = new Set(plot.region.members);
    const near = (id: string) => this.linksOf(id).filter((other) => inside.has(other));
    const where = new Map(this.plots.flatMap((other) => other.region.members.map((id) => {
      const cell = other.cards.get(id);
      return [id, cell ? pointOf(other, cell) : { x: (startOf(other) + endOf(other) - NODE_WIDTH) / 2, y: pointOf(other, { column: 0, row: (other.depth - 1) / 2 }).y }] as const;
    })));
    const outside = new Map(fresh.map((id) => [id, this.linksOf(id).filter((other) => !inside.has(other)).map((other) => where.get(other)!)]));
    const keyOf = ({ column, row }: Cell) => `${column} ${row}`;
    const taken = new Set([...plot.cards.values()].map(keyOf));
    const cells: Cell[] = [];
    for (let row = 0; row < plot.depth; row++) {
      for (let column = plot.first; column <= plot.last; column++) if (!taken.has(keyOf({ column, row }))) cells.push({ column, row });
    }

    const at = new Map<string, Cell>();
    const cardAt = new Map<string, string>();
    const put = (id: string, cell: Cell | undefined) => {
      const now = at.get(id);
      if (now && cardAt.get(keyOf(now)) === id) cardAt.delete(keyOf(now));
      if (!cell) return void at.delete(id);
      at.set(id, cell);
      cardAt.set(keyOf(cell), id);
    };
    const costAt = (id: string): number => {
      const { column, row } = at.get(id)!;
      let cost = row * 0.06;
      const own = near(id);
      for (const other of own) {
        const cell = at.get(other);
        if (!cell) continue;
        const x = Math.abs(cell.column - column);
        const y = Math.abs(cell.row - row);
        // A card with few links has to stand at one of them.
        const weight = 1 + 2 / Math.min(own.length, near(other).length);
        // Beside each other there is no room for a label.
        cost += weight * (x > 1 || y > 1 ? 2.5 + Math.hypot(x, y) : y === 0 ? 1.8 : x === 0 ? 1 : 1.25);
        if (x !== 1 || y !== 1) continue;
        const [p, q] = [cardAt.get(keyOf({ column, row: cell.row })), cardAt.get(keyOf({ column: cell.column, row }))];
        if (p && q && this.linksOf(p).includes(q)) cost += 1;
      }
      const point = pointOf(plot, at.get(id)!);
      for (const other of outside.get(id) ?? []) cost += (Math.abs(other.x - point.x) / STEP.x + Math.abs(other.y - point.y) / STEP.y) * 0.12;
      return cost;
    };

    let best: { places: Map<string, Cell>; cost: number } | null = null;
    let random = 7;
    const next = () => (random = (random * 16807) % 2147483647) / 2147483647;
    for (let start = 0; start < (fresh.length > 40 ? 2 : 14); start++) {
      at.clear();
      cardAt.clear();
      for (const [id, cell] of plot.cards) put(id, cell);
      const left = new Map(fresh.map((id) => [id, start === 0 ? 0 : next() * 3]));
      while (left.size > 0) {
        const placed = (id: string) => near(id).filter((other) => at.has(other)).length;
        const id = [...left.keys()].reduce((p, q) => (placed(q) * 3 + near(q).length + left.get(q)! > placed(p) * 3 + near(p).length + left.get(p)! ? q : p));
        left.delete(id);
        let [place, least]: [Cell | undefined, number] = [undefined, Infinity];
        for (const cell of cells) {
          if (cardAt.has(keyOf(cell))) continue;
          put(id, cell);
          // The first one goes to the middle.
          const middle = placed(id) > 0 ? 0 : Math.abs(cell.column - (plot.first + plot.last) / 2) + Math.abs(cell.row - (plot.depth - 1) / 2);
          const cost = costAt(id) + middle;
          if (cost < least) [place, least] = [cell, cost];
        }
        put(id, place);
      }
      for (let round = 0; round < 40; round++) {
        let changed = false;
        for (const id of fresh) {
          for (const cell of cells) {
            const from = at.get(id)!;
            if (cell === from) continue;
            const other = cardAt.get(keyOf(cell));
            const before = costAt(id) + (other ? costAt(other) : 0);
            put(id, undefined);
            if (other) put(other, from);
            put(id, cell);
            if (costAt(id) + (other ? costAt(other) : 0) < before - 1e-6) {
              changed = true;
              continue;
            }
            put(id, undefined);
            if (other) put(other, cell);
            put(id, from);
          }
        }
        if (!changed) break;
      }
      const cost = fresh.reduce((sum, id) => sum + costAt(id), 0);
      if (!best || cost < best.cost - 1e-6) best = { places: new Map(at), cost };
    }
    for (const id of fresh) plot.cards.set(id, best!.places.get(id)!);
  }
}

/** Where a card stands, and the only card it was linked to when it came, if there was just one. */
export interface Placed extends Point {
  leafOf: string | null;
  /** The region it is in. */
  region: string;
}

export interface Picture {
  cards: Map<string, Placed>;
  regions: Region[];
}

/**
 * A place for every card from what can be seen alone, so the same data gives the same picture. It grows
 * with the story: what is seen first is placed first, and what comes later fits in around it, so a step
 * forward moves nothing.
 */
export function arrange(entities: readonly CanvasEntity[], relations: readonly Relation[], order: TitleOrder = {}): Picture {
  const byId = new Map(entities.map((entity) => [entity.id, entity]));
  const seen = new Map(
    canvasEntities(entities)
      .map((entity) => [entity.id, stageOf(order, entity.debutTitleId, entity.debutSeason, entity.debutEpisode)] as const)
      .sort(([a, p], [b, q]) => compareStages(p, q) || a.localeCompare(b)),
  );
  const links = relations
    .map(({ edge, history }) => {
      const [first] = [edge, ...history]
        .map((item) => ({ item, stage: stageOf(order, item.sourceTitleId, item.sourceSeason, item.sourceEpisode) }))
        .sort((p, q) => compareStages(p.stage, q.stage));
      const { fromEntityId: from, toEntityId: to, confidence } = first!.item;
      return { from, to, confirmed: confidence === 'confirmed', stage: [first!.stage, seen.get(from)!, seen.get(to)!].sort(compareStages)[2]! };
    })
    .sort((p, q) => p.from.localeCompare(q.from) || p.to.localeCompare(q.to));

  const town = new Town();
  const leafOf = new Map<string, string>();
  const before = new Set<string>();
  const stages = [...seen.values()].filter((stage, i, all) => i === 0 || compareStages(all[i - 1]!, stage) !== 0);
  for (const stage of stages) {
    const known = links.filter((link) => compareStages(link.stage, stage) <= 0);
    const fresh = [...seen].filter(([, own]) => compareStages(own, stage) === 0).map(([id]) => id);
    town.add(byId, known, fresh);
    for (const id of fresh) {
      const own = known.filter(({ from, to }) => from === id || to === id).map(({ from, to }) => (from === id ? to : from));
      if (own.length === 1 && (before.has(own[0]!) || known.filter(({ from, to }) => from === own[0] || to === own[0]).length > 1)) leafOf.set(id, own[0]!);
    }
    fresh.forEach((id) => before.add(id));
  }
  const cards = new Map(town.plots.flatMap((plot) => [...plot.cards].map(([id, cell]) => [id, { ...pointOf(plot, cell), leafOf: leafOf.get(id) ?? null, region: plot.region.id }] as const)));
  return { cards, regions: town.regions };
}

export interface RegionBox extends Point {
  id: string;
  /** The card it is named after. */
  name: string;
  width: number;
  height: number;
}

/** The ground of the named regions, with the room for the name at the top. A card the user took elsewhere does not stretch it. */
export function regionBoxes({ regions, cards }: Picture, at: ReadonlyMap<string, Point>): RegionBox[] {
  return regions.flatMap(({ id, name, members }) => {
    const own = members.filter((member) => at.get(member)!.x === cards.get(member)!.x && at.get(member)!.y === cards.get(member)!.y);
    if (name === null || own.length === 0) return [];
    const x = Math.min(...own.map((member) => at.get(member)!.x));
    const y = Math.min(...own.map((member) => at.get(member)!.y)) - TITLE_HEIGHT;
    const width = Math.max(...own.map((member) => at.get(member)!.x)) + NODE_WIDTH - x;
    const height = Math.max(...own.map((member) => at.get(member)!.y)) + NODE_HEIGHT - y;
    return [{ id, name, x, y, width, height }];
  });
}

/** The first place that `fits`, going outwards from `from`. */
function nearestPlace(from: Point, step: Point, fits: (point: Point) => boolean): Point {
  for (let ring = 0; ; ring++) {
    const places: Point[] = [];
    for (let column = -ring; column <= ring; column++) {
      const row = ring - Math.abs(column);
      for (const y of row ? [row, -row] : [0]) places.push({ x: from.x + column * step.x, y: from.y + y * step.y });
    }
    const place = places.find(fits);
    if (place) return place;
  }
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
    const place = rank === 0 ? point : nearestPlace(point, { x: STEP.x / 2, y: STEP.y / 2 }, fits);
    taken.push(place);
    result.set(id, place);
  }
  return result;
}
