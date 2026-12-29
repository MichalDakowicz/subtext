import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import type { CanvasEntity } from './graph';
import { NodeSummary } from './NodeSummary';

export type CardNode = Node<
  {
    entity: CanvasEntity;
    interpretation: boolean;
    selected: boolean;
    dimmed: boolean;
    onSelect: (id: string, fromKeyboard: boolean) => void;
    onFocusChange: (id: string | null) => void;
  },
  'card'
>;

export function GraphNodeCard({ data }: NodeProps<CardNode>) {
  const { entity, interpretation, selected, dimmed } = data;
  const className = [
    'canvas-card',
    `canvas-card--${entity.lane}`,
    interpretation ? 'canvas-card--interpretation' : '',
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
        <NodeSummary entity={entity} interpretation={interpretation} />
      </button>
      <Handle type="source" position={Position.Right} isConnectable={false} />
    </>
  );
}
