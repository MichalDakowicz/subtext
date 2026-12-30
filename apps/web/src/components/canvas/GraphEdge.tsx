import { BaseEdge, EdgeLabelRenderer, type Edge as FlowEdge, type EdgeProps } from '@xyflow/react';
import type { Point } from './geometry';
import type { Route } from './routing';

export type RoutedEdge = FlowEdge<
  { route: Route; label: string; interpretation: boolean; onGround: (label: Point) => boolean; labelled: boolean; lit: boolean; dimmed: boolean },
  'routed'
>;

const ARROW = { length: 9, half: 4.5 };

function arrowHead(from: Point, tip: Point): string {
  const length = Math.hypot(tip.x - from.x, tip.y - from.y) || 1;
  const x = (tip.x - from.x) / length;
  const y = (tip.y - from.y) / length;
  const back = { x: tip.x - x * ARROW.length, y: tip.y - y * ARROW.length };
  return `M ${tip.x} ${tip.y} L ${back.x - y * ARROW.half} ${back.y + x * ARROW.half} L ${back.x + y * ARROW.half} ${back.y - x * ARROW.half} Z`;
}

export function GraphEdge({ id, data }: EdgeProps<RoutedEdge>) {
  if (!data) return null;
  const { route, lit, dimmed } = data;
  const boxes = [data.labelled ? { box: route.label, far: '' } : null, route.farLabel ? { box: route.farLabel, far: ' canvas-edge-label--far' } : null].flatMap((item) => item ?? []);
  const state = `${lit ? ' is-lit' : ''}${dimmed ? ' is-dimmed' : ''}`;
  return (
    <>
      <BaseEdge
        id={id}
        path={route.path}
        interactionWidth={0}
        className={`canvas-edge${data.interpretation ? ' canvas-edge--interpretation' : ''}${route.farLabel ? ' canvas-edge--between' : ''}${state}`}
      />
      <path className={`canvas-arrow${state}`} d={arrowHead(route.points.at(-2)!, route.points.at(-1)!)} />
      <EdgeLabelRenderer>
        {boxes.map(({ box, far }) => (
          <span
            key={far}
            className={`canvas-edge-label${far}${data.onGround(box) ? ' is-on-ground' : ''}${state}`}
            style={{ transform: `translate(-50%, -50%) translate(${box.x}px, ${box.y}px)` }}
          >
            {box.text}
          </span>
        ))}
      </EdgeLabelRenderer>
    </>
  );
}
