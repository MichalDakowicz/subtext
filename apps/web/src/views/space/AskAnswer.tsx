import type { RefObject } from 'react';
import type { AskSource, SpaceTitle } from '@subtext/shared';
import { Banner } from '../../components/Banner';
import { CloseIcon } from '../../components/Icons';
import { useWhere } from '../../lib/episode-tag';
import type { Asked } from './useAsk';

interface AskAnswerProps {
  asked: Asked;
  titles: readonly SpaceTitle[];
  /** Opens what a source is about. Undefined when no view shows it. */
  openerOf: (source: AskSource) => (() => void) | undefined;
  box: RefObject<HTMLElement | null>;
  canResearch: boolean;
  onStop: () => void;
  onClose: () => void;
  onSettings: () => void;
  onResearch: () => void;
  onAddNote: () => void;
}

/** What lies above the Ask bar: the question on its way, the answer with what it rests on, or what went wrong. */
export function AskAnswer({ asked, titles, openerOf, box, canResearch, onStop, onClose, onSettings, onResearch, onAddNote }: AskAnswerProps) {
  const where = useWhere(titles);
  const { question, answer, error } = asked;

  /** Several notes about one card at one point look the same here. */
  const chipsOf = (sources: readonly AskSource[]) => [
    ...new Map(sources.map((source) => {
      const at = where(source.titleId, source.season, source.episode);
      return [`${source.label} ${at}`, { source, at }];
    })).values(),
  ];

  return (
    <section className="ask-answer" aria-label="Answer" ref={box}>
      <header className="ask-answer-head">
        <h2>{question}</h2>
        {answer || error ? (
          <button type="button" className="icon-btn" aria-label="Close answer" onClick={onClose}>
            <CloseIcon />
          </button>
        ) : (
          <button type="button" className="btn" onClick={onStop}>
            Stop
          </button>
        )}
      </header>
      <div className="ask-answer-body" aria-live="polite">
        {error ? (
          <>
            <Banner message={error.message} />
            {error.fix ? (
              <div className="ask-answer-actions">
                <button type="button" className="btn" onClick={onSettings}>
                  Open Settings
                </button>
              </div>
            ) : null}
          </>
        ) : !answer ? (
          <p className="ask-answer-note">Reading your notes...</p>
        ) : answer.statements.length === 0 ? (
          <>
            <p>Your notes do not say. Research up to here or add a note, then ask again.</p>
            <div className="ask-answer-actions">
              <button type="button" className="btn" disabled={!canResearch} onClick={onResearch}>
                Research up to here
              </button>
              <button type="button" className="btn" onClick={onAddNote}>
                Add note
              </button>
            </div>
          </>
        ) : (
          <>
            {answer.statements.map(({ text, sources }, index) => (
              <div key={index}>
                <p>{text}</p>
                <ul className="ask-sources" aria-label="From">
                  {chipsOf(sources).map(({ source, at }) => {
                    const open = openerOf(source);
                    const chip = (
                      <>
                        <span>{source.label}</span>
                        <span className="mono">{at}</span>
                      </>
                    );
                    return (
                      <li key={source.id}>
                        {open ? (
                          <button type="button" className="ask-source" title={source.label} onClick={open}>
                            {chip}
                          </button>
                        ) : (
                          <span className="ask-source" title={source.label}>
                            {chip}
                          </span>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
            {answer.complete ? null : <p className="ask-answer-note">Your notes say nothing more about this.</p>}
          </>
        )}
      </div>
    </section>
  );
}
