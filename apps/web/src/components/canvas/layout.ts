import { forceCollide, forceLink, forceSimulation, forceY, type SimulationNodeDatum } from 'd3-force';
import type { Entity } from '@subtext/shared';
import { canvasEntities, LANES, type Relation } from './graph';

export const NODE_WIDTH = 224;
export const NODE_HEIGHT = 100;
export const LANE_GAP = 112;
export const ROW_GAP = 24;
export const LANE_STEP = NODE_WIDTH + LANE_GAP;
export const GRAPH_WIDTH = LANES.length * LANE_STEP - LANE_GAP;

export interface Point {
  x: number;
  y: number;
}

export function overlaps(a: Point, b: Point): boolean {
  return Math.abs(a.x - b.x) < NODE_WIDTH && Math.abs(a.y - b.y) < NODE_HEIGHT;
}

interface SimNode extends SimulationNodeDatum {
  id: string;
  lane: number;
}

/**
 * Top-left position per canvas node. The force run only decides the order inside a lane (neighbours
 * drift level with each other); rows are then assigned exactly. d3-force seeds its own random source,
 * so the same data gives the same picture. Saved positions are applied last and only push away the
 * cards they cover, so saving one drag does not reshuffle the rest.
 */
export function layoutGraph(
  entities: readonly Entity[],
  relations: readonly Relation[],
): Map<string, Point> {
  const shown = canvasEntities(entities).sort(
    (a, b) =>
      a.debutSeason - b.debutSeason ||
      a.debutEpisode - b.debutEpisode ||
      a.id.localeCompare(b.id),
  );
  const rows = LANES.map(() => 0);
  const nodes: SimNode[] = shown.map((entity) => {
    const lane = LANES.findIndex((item) => item.id === entity.lane);
    const row = rows[lane]!++;
    return { id: entity.id, lane, x: lane * LANE_STEP, fx: lane * LANE_STEP, y: row * (NODE_HEIGHT + ROW_GAP) };
  });
  const links = relations
    .map(({ edge }) => ({ source: edge.fromEntityId, target: edge.toEntityId }))
    .sort((a, b) => a.source.localeCompare(b.source) || a.target.localeCompare(b.target));

  forceSimulation(nodes)
    .force('link', forceLink<SimNode, { source: string; target: string }>(links).id((n) => n.id).distance(LANE_STEP).strength(0.2))
    .force('collide', forceCollide((NODE_HEIGHT + ROW_GAP) / 2))
    .force('y', forceY(0).strength(0.02))
    .stop()
    .tick(200);

  const positions = new Map<string, Point>();
  const saved: Point[] = [];
  for (const entity of shown) {
    if (entity.positionX !== null && entity.positionY !== null) {
      const point = { x: entity.positionX, y: entity.positionY };
      positions.set(entity.id, point);
      saved.push(point);
    }
  }
  LANES.forEach((_, lane) => {
    const column = nodes.filter((n) => n.lane === lane).sort((a, b) => a.y! - b.y! || a.id.localeCompare(b.id));
    let y = 0;
    for (const node of column) {
      if (positions.has(node.id)) continue;
      const point = { x: lane * LANE_STEP, y };
      let blocker: Point | undefined;
      while ((blocker = saved.find((other) => overlaps(point, other)))) {
        point.y = blocker.y + NODE_HEIGHT + ROW_GAP;
      }
      positions.set(node.id, point);
      y = point.y + NODE_HEIGHT + ROW_GAP;
    }
  });
  return positions;
}
