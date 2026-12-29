import type { FactLayer, VisibleBeat } from '@subtext/shared';
import type { CanvasEdge, CanvasEntity, CanvasFact } from './graph';

/** What the edit dialog is opened for. Without a record it makes a new one. */
export type EditTarget =
  | { type: 'note'; record?: CanvasEntity }
  | { type: 'fact'; entityId: string; record?: CanvasFact; /** What a new one starts as. */ layer?: FactLayer }
  | { type: 'edge'; from?: string; record?: CanvasEdge }
  | { type: 'beat'; record?: VisibleBeat };
