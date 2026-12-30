import { useId } from 'react';
import type { SpaceTitle } from '@subtext/shared';
import { seasonCount, type TitleDraft } from './titles';

export interface TitleFieldsProps {
  draft: TitleDraft;
  onChange: (draft: TitleDraft) => void;
  /** The title being edited: its type cannot change. */
  previous?: SpaceTitle;
  autoFocus?: boolean;
}

export function TitleFields({ draft, onChange, previous, autoFocus }: TitleFieldsProps) {
  const id = useId();
  const seasons = draft.mediaType === 'tv' ? (seasonCount(draft, previous) ?? 0) : 0;

  return (
    <>
      <div className="auth-field">
        <label className="auth-label" htmlFor={`${id}-title`}>
          Title
        </label>
        <input
          id={`${id}-title`}
          className="auth-input"
          value={draft.title}
          maxLength={300}
          autoComplete="off"
          data-autofocus={autoFocus || undefined}
          onChange={(event) => onChange({ ...draft, title: event.target.value })}
        />
      </div>

      {previous || draft.tmdb ? null : (
        <fieldset className="type-choice">
          <legend className="auth-label">Type</legend>
          {(['movie', 'tv'] as const).map((type) => (
            <label key={type}>
              <input
                type="radio"
                name={`${id}-type`}
                checked={draft.mediaType === type}
                onChange={() => onChange({ ...draft, mediaType: type })}
              />
              {type === 'movie' ? 'Movie' : 'Series'}
            </label>
          ))}
        </fieldset>
      )}

      <div className="auth-field">
        <label className="auth-label" htmlFor={`${id}-year`}>
          Year (optional)
        </label>
        <input
          id={`${id}-year`}
          className="auth-input auth-input--mono season-count"
          inputMode="numeric"
          maxLength={4}
          value={draft.year}
          autoComplete="off"
          onChange={(event) => onChange({ ...draft, year: event.target.value })}
        />
      </div>

      {draft.mediaType === 'tv' ? (
        <div className="auth-field">
          <label className="auth-label" htmlFor={`${id}-seasons`}>
            Seasons
          </label>
          <input
            id={`${id}-seasons`}
            className="auth-input auth-input--mono season-count"
            inputMode="numeric"
            value={draft.seasons}
            autoComplete="off"
            onChange={(event) => onChange({ ...draft, seasons: event.target.value })}
          />
        </div>
      ) : null}

      {seasons > 0 ? (
        <fieldset className="season-grid">
          <legend className="auth-label">Episodes per season</legend>
          {Array.from({ length: seasons }, (_, index) => (
            <label key={index} className="mono">
              <span aria-hidden="true">S{index + 1}</span>
              <input
                className="auth-input auth-input--mono"
                aria-label={`Episodes in season ${index + 1}`}
                inputMode="numeric"
                value={draft.episodes[index] ?? ''}
                autoComplete="off"
                onChange={(event) => {
                  const episodes = Array.from({ length: Math.max(seasons, draft.episodes.length) }, (_, i) =>
                    i === index ? event.target.value : (draft.episodes[i] ?? ''),
                  );
                  onChange({ ...draft, episodes });
                }}
              />
            </label>
          ))}
        </fieldset>
      ) : null}

      {previous ? (
        <div className="auth-field">
          <label className="auth-label" htmlFor={`${id}-slug`}>
            Wikipedia page name (optional)
          </label>
          <input
            id={`${id}-slug`}
            className="auth-input"
            value={draft.wikipediaSlug}
            maxLength={300}
            autoComplete="off"
            onChange={(event) => onChange({ ...draft, wikipediaSlug: event.target.value })}
          />
        </div>
      ) : null}
    </>
  );
}
