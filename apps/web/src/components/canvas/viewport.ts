import type { Viewport } from '@xyflow/react';
import { GRAPH_WIDTH, NODE_HEIGHT, NODE_WIDTH, type Point } from './layout';

/** Width the docked inspector takes from the right side of the canvas. */
export const INSPECTOR_SPACE = 352;
export const HEADER_HEIGHT = 56;
const MARGIN = 24;
/** Room left of the first lane for edges inside it and their labels. */
const LEFT_MARGIN = 88;

export function motionDuration(): number {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 200;
}

/**
 * The opening view: all lanes across the width left of the inspector, never so small that the text
 * is unreadable. A graph taller than the canvas starts at the top and is reached by panning.
 */
export function openingViewport(width: number, height: number, positions: Iterable<Point>): Viewport {
  const points = [...positions];
  const top = Math.min(0, ...points.map((p) => p.y)) - HEADER_HEIGHT;
  const bottom = Math.max(NODE_HEIGHT, ...points.map((p) => p.y + NODE_HEIGHT));
  const free = width - INSPECTOR_SPACE;
  const zoom = Math.min(1, Math.max(0.65, (free - LEFT_MARGIN - MARGIN) / GRAPH_WIDTH));
  const slack = height - (bottom - top) * zoom;
  return {
    x: Math.max(LEFT_MARGIN, (free - GRAPH_WIDTH * zoom) / 2),
    y: Math.max(MARGIN / 2, slack / 2) - top * zoom,
    zoom,
  };
}

export function cardCentre(point: Point): Point {
  return { x: point.x + NODE_WIDTH / 2, y: point.y + NODE_HEIGHT / 2 };
}
