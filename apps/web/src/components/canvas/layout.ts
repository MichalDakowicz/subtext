import { boxOf, NODE_HEIGHT, NODE_WIDTH, overlaps, type Box, type Point } from './geometry';
import { canvasEntities, type CanvasEntity, type Relation, type TitleOrder } from './graph';
import { joinRegions, LOOSE, NAMED_FROM, type Region, type Tie } from './regions';

/** Cards of a region stand in rows and columns. The room between two rows takes a label of two lines. */
const STEP = { x: NODE_WIDTH + 40, y: NODE_HEIGHT + 52 };
const REGION_GAP = 200;
/** Above a region, for its name. */
export const TITLE_HEIGHT = 68;
/** Between the two rows of regions, without the names of the lower one. */
const STREET = 140;
/** What a map is seen in: a screen is wide. */
const SCREEN = { width: 1316, height: 664 };
/** How much a region is expected to grow with the story. The same for all, whatever is still to come. */
const GROWTH = 2.5;
/** The room a new region has for it in its width. */
const SPARE = 1.6;
/** A region uses the free width of the map before it gets deeper. */
const FLAT = 0.2;

/** What it costs per step when the best connected card of a region is not in its middle. */
const OFF_CENTRE = 200;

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
  /** The row that is filled first. */
  start: number;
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
function widthOnScreen(plots: readonly Plot[]): number {
  const width = Math.max(...plots.map(endOf)) - Math.min(...plots.map(startOf));
  const height = [-1, 1].reduce((sum, side) => sum + Math.max(0, ...plots.filter((plot) => plot.side === side).map(depthOf)), STREET);
  return Math.max(width, (height * SCREEN.width) / SCREEN.height);
}

type Rows = Record<-1 | 1, Plot[]>;

/**
 * Makes room for the cards a region gets: more rows, or columns for a region at an end of its row, whatever
 * keeps the map in the form of a screen. `offCentre` is what a plot costs beyond its size.
 */
function enlarge(rows: Rows, sizeOf: (plot: Plot) => number, offCentre: (plot: Plot) => number = () => 0) {
  const plots = [...rows[-1], ...rows[1]];
  const full = plots.filter((plot) => capacityOf(plot) < sizeOf(plot));
  const before = new Map(full.map((plot) => [plot, plot.depth]));
  const deepen = (plot: Plot) => {
    plot.depth = Math.max(before.get(plot)!, Math.ceil(sizeOf(plot) / (plot.last - plot.first + 1)));
  };
  full.forEach(deepen);
  for (let changed = true; changed; ) {
    changed = false;
    for (const plot of full) {
      const { first, last, depth } = plot;
      const row = rows[plot.side];
      const ways = [...(plot === row.at(-1) ? [{ first, last: last + 1 }] : []), ...(plot === row[0] ? [{ first: first - 1, last }] : [])];
      const costNow = () => widthOnScreen(plots) + offCentre(plot) + depthOf(plot) * FLAT;
      let least = costNow() - 0.01;
      let best = { first, last, depth };
      for (const way of ways) {
        Object.assign(plot, way);
        deepen(plot);
        const cost = costNow();
        if (plot.depth < depth && cost < least) [best, least, changed] = [{ ...way, depth: plot.depth }, cost, true];
      }
      Object.assign(plot, best);
    }
  }
}

/** The map when the story has gone on for a while. */
function grown(rows: Rows): Rows {
  const later: Rows = { [-1]: rows[-1].map((plot) => ({ ...plot })), 1: rows[1].map((plot) => ({ ...plot })) };
  enlarge(later, ({ region }) => region.members.length * GROWTH);
  return later;
}

class Town {
  readonly regions: Region[] = [];
  /** From left to right. */
  private rows: Rows = { [-1]: [], 1: [] };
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
    enlarge(
      this.rows,
      ({ region }) => region.members.length,
      // Of two sides the one that leaves the best connected card more in the middle.
      ({ cards, first, last }) => {
        const [hub] = [...cards].sort(([a], [b]) => this.linksOf(b).length - this.linksOf(a).length);
        return hub ? OFF_CENTRE * Math.abs(hub[1].column - (first + last) / 2) : 0;
      },
    );
    this.found(this.regions.filter((region) => !this.plots.some((plot) => plot.region === region)));
    for (const plot of this.plots.sort((p, q) => q.region.members.length - p.region.members.length)) this.settle(plot);
  }

  /** Goes on from a picture. What cannot be seen any more leaves no trace. */
  restore(plots: readonly Plot[], isThere: (id: string) => boolean) {
    for (const plot of [...plots].sort((p, q) => p.left - q.left)) {
      const { id, name, team } = plot.region;
      const members = plot.region.members.filter(isThere);
      if (members.length === 0) continue;
      const isNamed = name !== null && isThere(name) && members.length >= NAMED_FROM;
      const region = { id: id === LOOSE || isThere(id) ? id : members[0]!, name: isNamed ? name : null, team, members };
      this.regions.push(region);
      this.rows[plot.side].push({ ...plot, region, cards: new Map([...plot.cards].filter(([card]) => isThere(card))) });
    }
  }

  /** Cards that stood without a link and have one now leave their place, to get one where they belong. */
  release(ties: readonly Tie[]): string[] {
    const linked = new Set(ties.flatMap(({ from, to }) => [from, to]));
    const plot = this.plots.find(({ region }) => region.id === LOOSE);
    const free = plot?.region.members.filter((id) => linked.has(id)) ?? [];
    if (!plot || free.length === 0) return [];
    plot.region.members = plot.region.members.filter((id) => !linked.has(id));
    for (const id of free) plot.cards.delete(id);
    const cells = [...plot.cards.values()];
    if (cells.length === 0) {
      this.regions.splice(this.regions.indexOf(plot.region), 1);
      this.rows[plot.side] = this.rows[plot.side].filter((other) => other !== plot);
    } else {
      const columns = cells.map(({ column }) => column);
      Object.assign(plot, { first: Math.min(...columns), last: Math.max(...columns), depth: Math.max(...cells.map(({ row }) => row)) + 1 });
    }
    return free;
  }

  private linksOf(id: string): readonly string[] {
    return this.links.get(id) ?? [];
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
    const build = (plan: readonly Plan[], rows: number): Rows => {
      const result = { [-1]: [...this.rows[-1]], 1: [...this.rows[1]] };
      for (const { side, atEnd, region } of plan) {
        const row = result[side];
        const columns = Math.max(region.id === LOOSE ? 1 : 2, Math.ceil((region.members.length * SPARE) / rows));
        const width = columns * STEP.x - (STEP.x - NODE_WIDTH);
        const left = row.length === 0 ? 0 : atEnd ? endOf(row.at(-1)!) + REGION_GAP : startOf(row[0]!) - REGION_GAP - width;
        const plot: Plot = { region, side, left, first: 0, last: columns - 1, depth: Math.ceil(region.members.length / columns), start: 0, cards: new Map() };
        if (atEnd) row.push(plot);
        else row.unshift(plot);
      }
      // On an empty map both rows are new, and stand in the middle of each other.
      if (this.plots.length === 0 && result[1].length > 0 && result[-1].length > 0) {
        const later = grown(result);
        const middle = (row: Plot[]) => (startOf(row[0]!) + endOf(row.at(-1)!)) / 2;
        const shift = Math.round(middle(later[-1]) - middle(later[1]));
        for (const plot of result[1]) plot.left += shift;
      }
      return result;
    };
    const costOf = (rows: Rows) => {
      const now = [...rows[-1], ...rows[1]];
      let far = 0;
      let count = 0;
      now.forEach((p, i) => {
        for (const q of now.slice(i + 1)) {
          const weight = pulls.get(`${p.region.id} ${q.region.id}`) ?? 0;
          const x = Math.abs(startOf(p) + endOf(p) - startOf(q) - endOf(q)) / 2;
          far += weight * (x + (p.side === q.side ? 0 : STREET + STEP.y));
          count += weight;
        }
      });
      // A region between two others can only grow away from the street. So what counts is the map after it has grown.
      const later = grown(rows);
      const [upper, lower] = [later[-1], later[1]].map((row) => (row.length > 0 ? endOf(row.at(-1)!) - startOf(row[0]!) : 0));
      return widthOnScreen(now) / 2 + widthOnScreen([...later[-1], ...later[1]]) + Math.abs(upper! - lower!) / 2 + far / (count || 1);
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
    // A story that starts with a card or two: a row stays free on the side of the street, so that the first ones end up in the middle.
    const isFirst = this.plots.length === 0 && regions.length === 1 && bySize[0]!.members.length < NAMED_FROM;
    const built = build(best!.plan, best!.rows);
    if (isFirst) for (const plot of [...built[-1], ...built[1]]) Object.assign(plot, { depth: 2, start: 1 });
    this.rows = built;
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
    // The best connected card in the middle has room for its lines on all sides.
    const hub = plot.region.members.filter((id) => near(id).length > 3).sort((p, q) => near(q).length - near(p).length || p.localeCompare(q))[0];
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
      const own = near(id);
      let cost = Math.abs(row - plot.start) * 0.06;
      if (id === hub) cost += own.length * 0.3 * (Math.abs(column - (plot.first + plot.last) / 2) + Math.abs(row - (plot.depth - 1) / 2));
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
  /** The pairs of cards that are linked in it. */
  links: string[];
  regions: Region[];
  plots: Plot[];
}

const pairOf = ({ edge }: Relation) => [edge.fromEntityId, edge.toEntityId].sort().join(' ');

/** Whether a picture has a card or a link that is not there any more: its gaps and its regions would still tell of it. */
export function tellsMore({ cards, links }: Picture, entities: readonly CanvasEntity[], relations: readonly Relation[]): boolean {
  const there = new Set([...entities.map(({ id }) => id), ...relations.map(pairOf)]);
  return [...cards.keys(), ...links].some((item) => !there.has(item));
}

/**
 * A place for every card from what can be seen alone, so the same data gives the same picture. It grows
 * with the story: what is seen first is placed first, and what comes later fits in around it, so a step
 * forward moves nothing but a card that nothing was linked to until then. `before` is the picture on
 * screen: its cards stay where they are also when something older is added, such as a note on an episode
 * long seen.
 */
export function arrange(entities: readonly CanvasEntity[], relations: readonly Relation[], order: TitleOrder = {}, before?: Picture): Picture {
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

  const picture = (town: Town, parts: readonly (readonly [came: string[], known: readonly Tie[]])[], leafOf = new Map<string, string | null>()): Picture => {
    for (const [came, known] of parts) {
      const fresh = [...came, ...town.release(known)];
      town.add(byId, known, fresh);
      const linked = (id: string) => known.flatMap(({ from, to }) => (from === id ? [to] : to === id ? [from] : []));
      for (const id of fresh) {
        const [only, ...more] = linked(id);
        if (only && more.length === 0 && (!fresh.includes(only) || linked(only).length > 1)) leafOf.set(id, only);
      }
    }
    const cards = new Map(town.plots.flatMap((plot) => [...plot.cards].map(([id, cell]) => [id, { ...pointOf(plot, cell), leafOf: leafOf.get(id) ?? null, region: plot.region.id }] as const)));
    return { cards, links: relations.map(pairOf), regions: town.regions, plots: town.plots };
  };

  // Also those at which only a link comes: it may tie cards that stood without one.
  const stages = [...seen.values(), ...links.map(({ stage }) => stage)].sort(compareStages).filter((stage, i, all) => i === 0 || compareStages(all[i - 1]!, stage) !== 0);
  const fromStart = picture(
    new Town(),
    stages.map((stage) => [
      [...seen].filter(([, own]) => compareStages(own, stage) === 0).map(([id]) => id),
      links.filter((link) => compareStages(link.stage, stage) <= 0),
    ]),
  );
  const isAsBefore = [...(before?.cards ?? [])].every(([id, { x, y, region }]) => {
    const now = fromStart.cards.get(id);
    return !now || (now.x === x && now.y === y) || (region === LOOSE && now.region !== LOOSE);
  });
  if (!before || isAsBefore) return fromStart;
  const town = new Town();
  town.restore(before.plots, (id) => seen.has(id));
  const leaves = new Map([...before.cards].map(([id, { leafOf }]) => [id, leafOf]));
  return picture(town, [[[...seen.keys()].filter((id) => !before.cards.has(id)), links]], leaves);
}

export interface RegionBox extends Box {
  id: string;
  /** The card it is named after. */
  name: string;
}

/** How large the name of a region is written when the whole map is in view; closer it is as large on the screen. */
export function nameSize(cards: ReadonlyMap<string, Point>): number {
  const { width, height } = boxOf([...cards.values()]);
  return Math.min(58, Math.max(24, NAME_ON_SCREEN * Math.max(width / SCREEN.width, (height + TITLE_HEIGHT) / SCREEN.height)));
}

/** In pixels on the screen, as in the styles. */
const NAME_ON_SCREEN = 21;

/** Where the name of a region is written, as large as it gets. */
export function nameBox(ground: Box, title: string, size: number): Box {
  const room = ground.width - 2 * GROUND;
  return { x: ground.x + GROUND, y: ground.y + TITLE_HEIGHT - 10 - size, width: Math.min(room, title.length * size * 0.58), height: size };
}

/** How far the ground of a region reaches around its cards. */
const GROUND = 28;

/** The ground of the named regions, with the room for the name at the top. It stretches a little for a card the user moved, but not to one they took elsewhere. */
export function regionBoxes({ regions, cards }: Picture, at: ReadonlyMap<string, Point>): RegionBox[] {
  return regions.flatMap(({ id, name, members }) => {
    const home = boxOf(members.map((member) => cards.get(member)!));
    const own = members.filter((member) => {
      const { x, y } = at.get(member)!;
      const isNear = (value: number, start: number, end: number, reach: number) => value >= start - reach && value <= end + reach;
      return isNear(x, home.left, home.left + home.width - NODE_WIDTH, STEP.x / 2) && isNear(y, home.top, home.top + home.height - NODE_HEIGHT, STEP.y / 2);
    });
    if (name === null || own.length === 0) return [];
    const { left, top, width, height } = boxOf(own.map((member) => at.get(member)!));
    return [{ id, name, x: left - GROUND, y: top - TITLE_HEIGHT, width: width + 2 * GROUND, height: height + TITLE_HEIGHT + GROUND }];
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
