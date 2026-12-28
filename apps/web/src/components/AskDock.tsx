import { useId, useState, type FormEvent, type ReactNode } from 'react';
import { ArrowRightIcon } from './Icons';
import './ShellChrome.css';

export interface AskDockProps {
  tools?: ReactNode;
  placeholder?: string;
  disabled?: boolean;
  statusNote?: string;
  onSubmit?: (question: string) => void;
}

export function AskDock({
  tools,
  placeholder = 'Ask the graph about characters, beats, or subtext...',
  disabled = false,
  statusNote,
  onSubmit,
}: AskDockProps) {
  const inputId = useId();
  const [query, setQuery] = useState('');
  const isDisabled = disabled || !onSubmit;

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = query.trim();
    if (isDisabled || !trimmed || !onSubmit) {
      return;
    }
    onSubmit(trimmed);
    setQuery('');
  }

  return (
    <div className="ask-dock">
      {tools ? (
        <>
          <div className="ask-dock-tools" role="group" aria-label="Canvas tools">
            {tools}
          </div>
          <span className="ask-dock-divider" aria-hidden="true" />
        </>
      ) : null}

      <form className="ask-dock-form" onSubmit={handleSubmit}>
        <label htmlFor={inputId} className="sr-only">
          Ask the spoiler-safe graph
        </label>
        <input
          id={inputId}
          type="text"
          className="ask-dock-input"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={placeholder}
          disabled={isDisabled}
          autoComplete="off"
        />
        {statusNote ? <span className="ask-dock-note">{statusNote}</span> : null}
        <button
          type="submit"
          className="ask-dock-submit"
          aria-label="Ask the graph"
          disabled={isDisabled || query.trim().length === 0}
        >
          <ArrowRightIcon size={14} />
        </button>
      </form>
    </div>
  );
}
