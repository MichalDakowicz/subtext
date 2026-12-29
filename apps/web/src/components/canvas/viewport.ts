import type { Viewport } from '@xyflow/react';
import { GRAPH_WIDTH, NODE_HEIGHT, NODE_WIDTH, type Point } from './layout';

/** Width the docked inspector takes from the right side of the canvas. */
export const INSPECTOR_SPACE = 352;
export const HEADER_HEIGHT = 56;
const MARGIN = 24;
/** Room left of the first lane for edges inside it and their labels. */
const LEFT_MARGIN = 100;
/** Below this the card text is too small to read; only the Fit button goes lower. */
const MIN_OPENING_ZOOM = 0.9;

export function motionDuration(): number {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 200;
}

/**
 * The opening view: the lanes across the width left of the inspector. What does not fit at a
 * readable size starts at the left and top and is reached by panning.
 */
export function openingViewport(width: number, height: number, positions: Iterable<Point>): Viewport {
  const points = [...positions];
  const top = Math.min(0, ...points.map((p) => p.y)) - HEADER_HEIGHT;
  const bottom = Math.max(NODE_HEIGHT, ...points.map((p) => p.y + NODE_HEIGHT));
  const free = width - INSPECTOR_SPACE;
  const zoom = Math.min(1, Math.max(MIN_OPENING_ZOOM, (free - LEFT_MARGIN - MARGIN) / GRAPH_WIDTH));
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
