import { getViewportForBounds, type Viewport } from '@xyflow/react';
import { boxOf, cardCentre, NODE_HEIGHT, NODE_WIDTH, type Point } from './geometry';
import { TITLE_HEIGHT } from './layout';

/** Width the docked inspector takes from the right side of the canvas. */
export const INSPECTOR_SPACE = 352;
export const MIN_ZOOM = 0.15;
/** Below this the small text cannot be read: labels go, and cards show their name only, bigger. */
export const FAR_ZOOM = 0.7;
/** Below this not even the bigger names can be read: only the names of the regions stay. */
export const DISTANT_ZOOM = 0.32;
/** The canvas goes no further out by itself, so that everything it brings into view can be read. */
const MIN_FRAME_ZOOM = 0.75;
const MIN_OPENING_ZOOM = 0.9;
const MARGIN = 24;
/** Names of cards are at most 27px on the map, as in the styles, and need 11px on the screen to be read. */
export const MIN_NAMES_ZOOM = 11 / 27;

export interface Size {
  width: number;
  height: number;
}

export function motionDuration(): number {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 200;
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

/** Every card with the names of the regions above them. */
export function mapBounds(cards: readonly Point[]) {
  const { left, top, width, height } = boxOf(cards);
  return { x: left, y: top - TITLE_HEIGHT, width, height: height + TITLE_HEIGHT };
}

/** `top`: what covers the canvas there. */
export const mapPadding = (top: number) => ({ top: `${top}px`, x: '32px', bottom: '24px' }) as const;

/** What a space opens on: the whole map, as long as the names of its cards can be read there. */
export function firstViewport(room: Size, cards: readonly Point[], top: number): Viewport | null {
  const whole = getViewportForBounds(mapBounds(cards), room.width, room.height, MIN_ZOOM, 1, mapPadding(top));
  return whole.zoom >= MIN_NAMES_ZOOM ? whole : null;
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
