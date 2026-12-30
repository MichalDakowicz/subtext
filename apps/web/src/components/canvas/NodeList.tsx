import { useState } from 'react';
import { canvasEntities, confidenceOf, describeEdge, LANES, relationsOf, type CanvasEntity, type CanvasFact, type CanvasLane, type Relation } from './graph';
import { NodeSummary } from './NodeSummary';
import './canvas.css';

export interface NodeListProps {
  entities: readonly CanvasEntity[];
  facts: readonly CanvasFact[];
  relations: readonly Relation[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  /** Which cards are listed. Their lines still name the ones that are not. */
  keep?: (id: string) => boolean;
  /** The cards of an answer: the others step back. */
  lit?: ReadonlySet<string> | null;
}

/** The phone form of the canvas: lane filter pills over one stacked list. */
export function NodeList({ entities, facts, relations, selectedId, onSelect, keep = () => true, lit = null }: NodeListProps) {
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
        const items = shown.filter((entity) => entity.lane === lane.id && keep(entity.id));
        return (
          <section key={lane.id} aria-label={lane.label}>
            <h2 className="canvas-list-lane">
              <span>{lane.label}</span>
              <span className="mono">{items.length}</span>
            </h2>
            {items.map((entity) => {
              const backing = confidenceOf(facts, entity.id);
              return (
                <button
                  key={entity.id}
                  type="button"
                  data-node-id={entity.id}
                  className={`canvas-card${backing === 'interpretation' ? ' canvas-card--interpretation' : ''}${selectedId === entity.id ? ' canvas-card--selected' : ''}${lit && !lit.has(entity.id) ? ' canvas-card--dimmed' : ''}`}
                  aria-pressed={selectedId === entity.id}
                  onClick={() => onSelect(entity.id)}
                >
                  <NodeSummary entity={entity} backing={backing} />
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
