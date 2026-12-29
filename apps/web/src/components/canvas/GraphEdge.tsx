import { BaseEdge, EdgeLabelRenderer, type Edge as FlowEdge, type EdgeProps } from '@xyflow/react';
import type { Point } from './layout';

export type RoutedEdge = FlowEdge<
  { path: string; label: string; pill: Point | null; lit: boolean; dimmed: boolean },
  'routed'
>;

export function EdgePill({ label, at }: { label: string; at: Point }) {
  return (
    <span
      className="canvas-edge-pill"
      title={label}
      style={{ transform: `translate(-50%, -50%) translate(${at.x}px, ${at.y}px)` }}
    >
      {label}
    </span>
  );
}

export function GraphEdge({ id, data }: EdgeProps<RoutedEdge>) {
  if (!data) return null;
  return (
    <>
      <BaseEdge
        id={id}
        path={data.path}
        interactionWidth={0}
        className={`canvas-edge${data.lit ? ' canvas-edge--lit' : ''}${data.dimmed ? ' canvas-edge--dimmed' : ''}`}
      />
      {data.pill ? (
        <EdgeLabelRenderer>
          <EdgePill label={data.label} at={data.pill} />
        </EdgeLabelRenderer>
      ) : null}
    </>
  );
}
