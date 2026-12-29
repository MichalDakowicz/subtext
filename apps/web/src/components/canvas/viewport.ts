import type { Viewport } from '@xyflow/react';
import { cardCentre, NODE_HEIGHT, NODE_WIDTH, type Point } from './geometry';

/** Width the docked inspector takes from the right side of the canvas. */
export const INSPECTOR_SPACE = 352;
export const MIN_ZOOM = 0.15;
/** Below this the small text cannot be read: labels go, and cards show their name only, bigger. */
export const FAR_ZOOM = 0.7;
/** The canvas goes no further out by itself, so that everything it brings into view can be read. */
const MIN_FRAME_ZOOM = 0.75;
const MIN_OPENING_ZOOM = 0.9;
const MARGIN = 24;

export interface Size {
  width: number;
  height: number;
}

export function motionDuration(): number {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 200;
}

function boxOf(cards: readonly Point[]) {
  const left = Math.min(...cards.map((card) => card.x));
  const top = Math.min(...cards.map((card) => card.y));
  const width = Math.max(...cards.map((card) => card.x)) + NODE_WIDTH - left;
  const height = Math.max(...cards.map((card) => card.y)) + NODE_HEIGHT - top;
  return { left, top, width, height };
}

/** All of `cards` in the middle of the room, as large as they fit. When they would get too small: `main`, with what is around it. */
export function frame(room: Size, main: Point, cards: readonly Point[], minZoom = MIN_FRAME_ZOOM, otherwise = minZoom): Viewport {
  const box = boxOf([main, ...cards]);
  const zoom = Math.min(1, (room.width - 2 * MARGIN) / box.width, (room.height - 2 * MARGIN) / box.height);
  const fits = zoom >= minZoom;
  const centre = fits ? { x: box.left + box.width / 2, y: box.top + box.height / 2 } : cardCentre(main);
  const scale = fits ? zoom : otherwise;
  return { x: room.width / 2 - centre.x * scale, y: room.height / 2 - centre.y * scale, zoom: scale };
}

/** Text at about its real size: everything if it fits, or else the best connected card with what it is linked to. */
export function openingViewport(room: Size, main: Point, linked: readonly Point[], all: readonly Point[]): Viewport {
  const whole = frame(room, main, all, MIN_OPENING_ZOOM, 0);
  return whole.zoom > 0 ? whole : frame(room, main, linked, MIN_OPENING_ZOOM, 1);
}

export function isInView({ x, y, zoom }: Viewport, room: Size, card: Point): boolean {
  const left = card.x * zoom + x;
  const top = card.y * zoom + y;
  return left >= 0 && top >= 0 && left + NODE_WIDTH * zoom <= room.width && top + NODE_HEIGHT * zoom <= room.height;
}

/** The cards that can be read together with the most others of them: the ones around the card returned first. */
export function densestPart(room: Size, cards: readonly Point[]): Point[] {
  const reach = { x: (room.width - 2 * MARGIN) / MIN_FRAME_ZOOM / 2 - NODE_WIDTH / 2, y: (room.height - 2 * MARGIN) / MIN_FRAME_ZOOM / 2 - NODE_HEIGHT / 2 };
  const around = cards.map((card) => [
    card,
    ...cards.filter((other) => other !== card && Math.abs(other.x - card.x) <= reach.x && Math.abs(other.y - card.y) <= reach.y),
  ]);
  return around.reduce((best, part) => (part.length > best.length ? part : best));
}
