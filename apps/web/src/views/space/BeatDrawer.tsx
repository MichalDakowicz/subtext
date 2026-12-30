import { useEffect, useRef } from 'react';
import type { VisibleBeat, VisibleEntity } from '@subtext/shared';
import { CloseIcon } from '../../components/Icons';
import { Confidence } from '../../components/canvas/NodeSummary';
import { useEpisodeTag } from '../../lib/episode-tag';
import { Source } from './reading';
import '../../components/canvas/canvas.css';

interface BeatDrawerProps {
  beat: VisibleBeat;
  involved: readonly VisibleEntity[];
  /** The card on the graph this beat opens, if there is one. */
  node: string | null;
  onOpen: (entityId: string) => void;
  onEdit: (beat: VisibleBeat) => void;
  onClose: () => void;
}

/** The panel of the graph, for one beat of the timeline. */
export function BeatDrawer({ beat, involved, node, onOpen, onEdit, onClose }: BeatDrawerProps) {
  const tag = useEpisodeTag();
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    title.current?.focus({ preventScroll: true });
  }, [beat.id]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      // Not the Escape of a dialog above it.
      if (event.key === 'Escape' && !event.defaultPrevented && !document.querySelector('dialog[open]')) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  return (
    <>
      <div className="canvas-scrim read-scrim" onClick={onClose} />
      <aside className="canvas-inspector read-inspector" aria-label={`Details: ${beat.title}`}>
        <div className="canvas-inspector-scroll">
          <div className="canvas-inspector-top">
            <span className="canvas-badge">Beat</span>
            <span className="canvas-badge">
              <Confidence interpretation={beat.confidence === 'interpretation'} />
            </span>
            <button type="button" className="canvas-close" aria-label="Close details" onClick={onClose}>
              <CloseIcon />
            </button>
          </div>
          <div>
            <h2 className="canvas-inspector-title" tabIndex={-1} ref={title}>
              {beat.title}
            </h2>
            <p className="canvas-inspector-sub mono">{tag(beat.titleId, beat.season, beat.episode)}</p>
          </div>
          <section className="canvas-section">
            <h3>On screen</h3>
            <p>{beat.summary}</p>
          </section>
          {beat.subtext ? (
            <section className="canvas-section canvas-section--subtext">
              <h3>Subtext</h3>
              <p>{beat.subtext}</p>
            </section>
          ) : null}
          <Source url={beat.sourceUrl} label={null} />
          {involved.length > 0 ? (
            <section className="canvas-section">
              <h3>In it</h3>
              <ul className="canvas-connections">
                {involved.map((entity) => (
                  <li key={entity.id}>
                    <button type="button" aria-label={`Open ${entity.name} in graph`} onClick={() => onOpen(entity.id)}>
                      {entity.name}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>
        <div className="canvas-actions">
          <button type="button" className="canvas-btn" onClick={() => onEdit(beat)}>
            Edit beat
          </button>
          {node ? (
            <button type="button" className="canvas-btn" onClick={() => onOpen(node)}>
              Open in graph
            </button>
          ) : null}
        </div>
      </aside>
    </>
  );
}
