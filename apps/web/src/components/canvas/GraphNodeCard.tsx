import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import type { Confidence } from '@subtext/shared';
import type { CanvasEntity } from './graph';
import { NodeSummary } from './NodeSummary';

export type CardNode = Node<
  {
    entity: CanvasEntity;
    backing: Confidence | null;
    selected: boolean;
    dimmed: boolean;
    /** Lines of this card that are not drawn. */
    more: number;
    onSelect: (id: string, fromKeyboard: boolean) => void;
    onFocusChange: (id: string | null) => void;
  },
  'card'
>;

export function GraphNodeCard({ data }: NodeProps<CardNode>) {
  const { entity, backing, selected, dimmed, more } = data;
  const className = [
    'canvas-card',
    `canvas-card--${entity.lane}`,
    backing === 'interpretation' ? 'canvas-card--interpretation' : '',
    selected ? 'canvas-card--selected' : '',
    dimmed ? 'canvas-card--dimmed' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <>
      {/* React Flow draws an edge only between handles; the route itself is our own. */}
      <Handle type="target" position={Position.Left} isConnectable={false} />
      <button
        type="button"
        className={className}
        data-node-id={entity.id}
        aria-pressed={selected}
        onClick={(event) => data.onSelect(entity.id, event.detail === 0)}
        onFocus={(event) => {
          if (event.currentTarget.matches(':focus-visible')) data.onFocusChange(entity.id);
        }}
        onBlur={() => data.onFocusChange(null)}
      >
        <NodeSummary entity={entity} backing={backing} />
        {more > 0 ? <span className="sr-only">{more === 1 ? '1 more link' : `${more} more links`}</span> : null}
      </button>
      {more > 0 ? (
        <span className="canvas-more" aria-hidden="true">
          +{more}
        </span>
      ) : null}
      <Handle type="source" position={Position.Right} isConnectable={false} />
    </>
  );
}
