import { MiniMap, useViewportStore } from '@xyflow/react';
import type { Point } from './geometry';
import type { CardNode } from './GraphNodeCard';
import { isInView } from './viewport';

/** Where you are on the map. Only there while some of it is out of view. */
export function OverviewMap({ cards }: { cards: ReadonlyMap<string, Point> }) {
  const allInView = useViewportStore(({ transform: [x, y, zoom], width, height }) =>
    [...cards.values()].every((card) => isInView({ x, y, zoom }, { width, height }, card)),
  );
  if (allInView) return null;
  return (
    <MiniMap<CardNode>
      className="canvas-map"
      style={{ width: 184, height: 128 }}
      position="bottom-left"
      ariaLabel="Overview of the graph"
      pannable
      zoomable
      nodeBorderRadius={24}
      nodeClassName={({ data }) => (data.selected ? 'is-selected' : data.entity.kind === 'character' ? 'is-character' : '')}
    />
  );
}
