import { useId, type FormEvent, type ReactNode, type RefObject } from 'react';
import { MAX_QUESTION } from '@subtext/shared';
import { ArrowRightIcon } from './Icons';
import './ShellChrome.css';

export interface AskDockProps {
  tools?: ReactNode;
  placeholder?: string;
  value: string;
  onChange: (question: string) => void;
  onSubmit: (question: string) => void;
  /** A question can be typed, but not sent now. */
  disabled?: boolean;
  input?: RefObject<HTMLInputElement | null>;
}

export function AskDock({
  tools,
  placeholder = 'Ask the graph about characters, beats, or subtext...',
  value,
  onChange,
  onSubmit,
  disabled = false,
  input,
}: AskDockProps) {
  const inputId = useId();
  const question = value.trim();

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!disabled && question) onSubmit(question);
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
          ref={input}
          type="text"
          className="ask-dock-input"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder={placeholder}
          maxLength={MAX_QUESTION}
          autoComplete="off"
          enterKeyHint="send"
        />
        <button type="submit" className="ask-dock-submit" aria-label="Ask the graph" disabled={disabled || !question}>
          <ArrowRightIcon size={14} />
        </button>
      </form>
    </div>
  );
}
