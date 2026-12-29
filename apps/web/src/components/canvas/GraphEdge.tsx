import { BaseEdge, EdgeLabelRenderer, type Edge as FlowEdge, type EdgeProps } from '@xyflow/react';
import type { Point } from './geometry';
import { LABEL_HEIGHT, LABEL_MAX, type Route } from './routing';

export type RoutedEdge = FlowEdge<
  { route: Route; label: string; interpretation: boolean; labelled: boolean; lit: boolean; dimmed: boolean },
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
  const { route, label, lit, dimmed } = data;
  const state = `${lit ? ' is-lit' : ''}${dimmed ? ' is-dimmed' : ''}`;
  return (
    <>
      <BaseEdge
        id={id}
        path={route.path}
        interactionWidth={0}
        className={`canvas-edge${data.interpretation ? ' canvas-edge--interpretation' : ''}${state}`}
      />
      <path className={`canvas-arrow${state}`} d={arrowHead(route.points.at(-2)!, route.points.at(-1)!)} />
      {data.labelled ? (
        <EdgeLabelRenderer>
          <span
            className={`canvas-edge-label${state}`}
            title={label}
            style={{
              maxWidth: LABEL_MAX,
              height: LABEL_HEIGHT,
              transform: `translate(-50%, -50%) translate(${route.label.x}px, ${route.label.y}px)`,
            }}
          >
            {label}
          </span>
        </EdgeLabelRenderer>
      ) : null}
    </>
  );
}
