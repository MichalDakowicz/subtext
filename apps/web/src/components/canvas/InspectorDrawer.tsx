import { useEffect, useRef, type ReactNode } from 'react';
import type { EntityKind } from '@subtext/shared';
import { useEpisodeTag } from '../../lib/episode-tag';
import { CloseIcon } from '../Icons';
import {
  describeEdge,
  confidenceOf,
  otherEnd,
  relationsOf,
  type CanvasEdge,
  type CanvasEntity,
  type CanvasFact,
  type Relation,
} from './graph';
import { Confidence } from './NodeSummary';
import { Portrait } from './Portrait';
import type { EditTarget } from './edit-target';
import './canvas.css';

const KIND_LABELS: Record<EntityKind, string> = {
  character: 'Character',
  faction: 'Faction',
  place: 'Place',
  turning_point: 'Turning point',
  subtext: 'Subtext',
  motif: 'Motif',
  glossary: 'Glossary',
};

export interface InspectorDrawerProps {
  entity: CanvasEntity;
  entities: readonly CanvasEntity[];
  facts: readonly CanvasFact[];
  relations: readonly Relation[];
  onSelect: (id: string) => void;
  onClose: () => void;
  onFocus: (id: string) => void;
  /** Without it there is no "Why does this matter?". */
  onWhy?: (id: string) => void;
  /** Not while another question is on its way. */
  canAsk?: boolean;
  /** Without it nothing can be changed. */
  onEdit?: (target: EditTarget) => void;
  /** Move keyboard focus into the drawer when it opens or changes entity. */
  takeFocus?: boolean;
}

function useSourceTag() {
  const tag = useEpisodeTag();
  return (item: CanvasEdge | CanvasFact) => tag(item.sourceTitleId, item.sourceSeason, item.sourceEpisode);
}

function EditButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" className="canvas-edit" aria-label={label} onClick={onClick}>
      Edit
    </button>
  );
}

function byEpisode(a: CanvasFact, b: CanvasFact): number {
  return a.sourceSeason - b.sourceSeason || a.sourceEpisode - b.sourceEpisode;
}

interface FactTextProps {
  fact: CanvasFact;
  onEdit?: (target: EditTarget) => void;
  children?: ReactNode;
}

function FactText({ fact, onEdit, children }: FactTextProps) {
  const tag = useSourceTag();
  return (
    <div className={`canvas-fact${fact.confidence === 'interpretation' ? ' canvas-fact--interpretation' : ''}`}>
      <p>{fact.content}</p>
      <span className="canvas-cite-row">
        <span className="canvas-cite mono">
          {tag(fact)}
          {fact.sourceTimestamp ? ` · ${fact.sourceTimestamp}` : ''}
        </span>
        {onEdit ? (
          <EditButton
            label={`Edit fact: ${fact.content}`}
            onClick={() => onEdit({ type: 'fact', entityId: fact.entityId, record: fact })}
          />
        ) : null}
      </span>
      {children}
    </div>
  );
}

export function InspectorDrawer({
  entity,
  entities,
  facts,
  relations,
  onSelect,
  onClose,
  onFocus,
  onWhy,
  canAsk = true,
  onEdit,
  takeFocus = false,
}: InspectorDrawerProps) {
  const title = useRef<HTMLHeadingElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const tag = useSourceTag();
  useEffect(() => {
    scroller.current?.scrollTo(0, 0);
    // No scrolling: the phone sheet is still sliding in, and the browser would shift the frame to chase it.
    if (takeFocus) title.current?.focus({ preventScroll: true });
  }, [entity.id, takeFocus]);

  const backing = confidenceOf(facts, entity.id);
  const own = facts.filter((fact) => fact.entityId === entity.id).sort(byEpisode);
  const cues = own.filter((fact) => fact.layer === 'visual_cue');
  const onScreen = own.filter((fact) => fact.layer === 'on_screen');
  const subtext = own.filter((fact) => fact.layer === 'subtext');
  const connections = relationsOf(relations, entity.id);
  const names = new Map(entities.map((item) => [item.id, item.name]));

  return (
    <aside className="canvas-inspector" aria-label={`Details: ${entity.name}`}>
      <div className="canvas-inspector-scroll" ref={scroller}>
        <div className="canvas-inspector-top">
          <span className="canvas-badge">{KIND_LABELS[entity.kind]}</span>
          {backing ? (
            <span className="canvas-badge">
              <Confidence interpretation={backing === 'interpretation'} />
            </span>
          ) : null}
          <button type="button" className="canvas-close" aria-label="Close details" onClick={onClose}>
            <CloseIcon />
          </button>
        </div>
        <div>
          <h2 className="canvas-inspector-title" tabIndex={-1} ref={title}>
            {entity.name}
          </h2>
          {entity.subtitle ? <p className="canvas-inspector-sub">{entity.subtitle}</p> : null}
        </div>

        {entity.actorName || entity.actorProfilePath || cues.length > 0 ? (
          <div className="canvas-actor">
            <Portrait entity={entity} large />
            <div className="canvas-actor-text">
              {entity.actorName || entity.actorProfilePath ? (
                <div className="canvas-head">
                  <strong>{entity.actorName}</strong>
                  {entity.actorProfilePath ? <span className="canvas-cite mono">TMDB</span> : null}
                </div>
              ) : null}
              {cues.map((fact) => (
                <div key={fact.id}>
                  <p>{fact.content}</p>
                  {onEdit ? (
                    <EditButton
                      label={`Edit visual cue: ${fact.content}`}
                      onClick={() => onEdit({ type: 'fact', entityId: entity.id, record: fact })}
                    />
                  ) : null}
                </div>
              ))}
            </div>
          </div>
        ) : null}

        {onScreen.length > 0 ? (
          <section className="canvas-section">
            <h3>On screen</h3>
            {onScreen.map((fact) => (
              <FactText key={fact.id} fact={fact} onEdit={onEdit} />
            ))}
          </section>
        ) : null}

        {subtext.length > 0 ? (
          <section className="canvas-section canvas-section--subtext">
            <h3>Subtext</h3>
            {subtext.map((fact) => (
              <FactText key={fact.id} fact={fact} onEdit={onEdit}>
                {fact.sourceLabel ? <span className="canvas-cite">{fact.sourceLabel}</span> : null}
                {fact.confidence === 'interpretation' ? <Confidence interpretation /> : null}
              </FactText>
            ))}
          </section>
        ) : null}

        {onEdit ? (
          <button type="button" className="canvas-btn canvas-add" onClick={() => onEdit({ type: 'fact', entityId: entity.id })}>
            Add fact
          </button>
        ) : null}

        {connections.length > 0 ? (
          <section className="canvas-section">
            <div className="canvas-head">
              <h3>Connected to</h3>
              <span className="canvas-cite mono">{connections.length}</span>
            </div>
            <ul className="canvas-connections">
              {connections.map(({ edge, history }) => {
                const { outgoing, other, sentence } = describeEdge(edge, entity.id, names);
                return (
                  <li key={edge.id}>
                    <div className="canvas-connection">
                      <button type="button" aria-label={sentence} onClick={() => onSelect(otherEnd(edge, entity.id))}>
                        {outgoing ? <span className="canvas-relation">{edge.label} →</span> : null}
                        <span>{other}</span>
                        {outgoing ? null : <span className="canvas-relation">→ {edge.label}</span>}
                      </button>
                      {onEdit ? (
                        <EditButton label={`Edit connection: ${sentence}`} onClick={() => onEdit({ type: 'edge', record: edge })} />
                      ) : null}
                    </div>
                    {history.length > 0 ? (
                      <ul className="canvas-history" aria-label="Earlier">
                        {history.map((older) => (
                          <li key={older.id}>
                            <span aria-hidden="true">Earlier: {describeEdge(older, entity.id, names).text}</span>
                            <span className="sr-only">Earlier: {describeEdge(older, entity.id, names).sentence}</span>
                            <span className="mono">{tag(older)}</span>
                            {onEdit ? (
                              <EditButton
                                label={`Edit earlier connection: ${describeEdge(older, entity.id, names).sentence}`}
                                onClick={() => onEdit({ type: 'edge', record: older })}
                              />
                            ) : null}
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </section>
        ) : null}

        {onEdit ? (
          <button type="button" className="canvas-btn canvas-add" onClick={() => onEdit({ type: 'edge', from: entity.id })}>
            Connect
          </button>
        ) : null}
      </div>
      <div className="canvas-actions">
        {onEdit ? (
          <button type="button" className="canvas-btn" onClick={() => onEdit({ type: 'note', record: entity })}>
            Edit note
          </button>
        ) : null}
        <button type="button" className="canvas-btn" onClick={() => onFocus(entity.id)}>
          Focus on canvas
        </button>
        {onWhy ? (
          <button type="button" className="canvas-btn canvas-btn--primary" disabled={!canAsk} onClick={() => onWhy(entity.id)}>
            Why does this matter?
          </button>
        ) : null}
      </div>
    </aside>
  );
}
