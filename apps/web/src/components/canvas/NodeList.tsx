import { useState } from 'react';
import type { Entity, EntityFact } from '@subtext/shared';
import { canvasEntities, describeEdge, isInterpretation, LANES, relationsOf, type CanvasLane, type Relation } from './graph';
import { NodeSummary } from './NodeSummary';
import './canvas.css';

export interface NodeListProps {
  entities: readonly Entity[];
  facts: readonly EntityFact[];
  relations: readonly Relation[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}

/** The phone form of the canvas: lane filter pills over one stacked list. */
export function NodeList({ entities, facts, relations, selectedId, onSelect }: NodeListProps) {
  const [filter, setFilter] = useState<CanvasLane | 'all'>('all');
  const shown = canvasEntities(entities);
  const names = new Map(shown.map((entity) => [entity.id, entity.name]));

  return (
    <div className="canvas-list">
      <div className="canvas-filters" role="group" aria-label="Filter by lane">
        {[{ id: 'all' as const, pill: 'All' }, ...LANES].map((lane) => (
          <button key={lane.id} type="button" aria-pressed={filter === lane.id} onClick={() => setFilter(lane.id)}>
            {lane.pill}
          </button>
        ))}
      </div>
      {LANES.filter((lane) => filter === 'all' || filter === lane.id).map((lane) => {
        const items = shown.filter((entity) => entity.lane === lane.id);
        return (
          <section key={lane.id} aria-label={lane.label}>
            <h2 className="canvas-list-lane">
              <span>{lane.label}</span>
              <span className="mono">{items.length}</span>
            </h2>
            {items.map((entity) => {
              const interpretation = isInterpretation(facts, entity.id);
              return (
                <button
                  key={entity.id}
                  type="button"
                  data-node-id={entity.id}
                  className={`canvas-card${interpretation ? ' canvas-card--interpretation' : ''}${selectedId === entity.id ? ' canvas-card--selected' : ''}`}
                  aria-pressed={selectedId === entity.id}
                  onClick={() => onSelect(entity.id)}
                >
                  <NodeSummary entity={entity} interpretation={interpretation} />
                  <span className="canvas-chips">
                    {relationsOf(relations, entity.id).map(({ edge }) => {
                      const { text, sentence } = describeEdge(edge, entity.id, names);
                      return (
                        <span key={edge.id}>
                          <span aria-hidden="true">{text}</span>
                          <span className="sr-only">{sentence}. </span>
                        </span>
                      );
                    })}
                  </span>
                </button>
              );
            })}
          </section>
        );
      })}
    </div>
  );
}
