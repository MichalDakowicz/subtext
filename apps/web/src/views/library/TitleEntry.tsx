import { useEffect, useId, useRef, useState } from 'react';
import type { TmdbResult } from '@subtext/shared';
import { ApiRequestError, type Api } from '../../api/client';
import { Banner } from '../../components/Banner';
import { useRouter } from '../../lib/router-context';
import { errorMessage, useAction } from '../../lib/useAction';
import { TitleFields } from './TitleFields';
import type { TitleSearch } from './title-search';
import { draftFrom, draftFromTmdb, type TitleDraft } from './titles';

const TYPING_PAUSE_MS = 350;

const resultLabel = ({ title, releaseYear }: Pick<TmdbResult, 'title' | 'releaseYear'>) =>
  releaseYear ? `${title} (${releaseYear})` : title;

function SettingsLink({ children }: { children: string }) {
  const { navigate } = useRouter();
  return (
    <a
      className="title-search-link"
      href="/settings"
      onClick={(event) => {
        event.preventDefault();
        navigate('/settings');
      }}
    >
      {children}
    </a>
  );
}

/** Once per dialog, not per title: why there is no search. */
export function TitleSearchNote({ search }: { search: TitleSearch }) {
  if (typeof search === 'string') return null;
  return <p className="auth-field-hint">{search.settings ? <SettingsLink>{search.off}</SettingsLink> : search.off}</p>;
}

type Answer = { query: string; results: TmdbResult[] } | { query: string; error: unknown };

interface SearchPanelProps {
  api: Api;
  initialQuery: string;
  autoFocus?: boolean;
  onPick: (draft: TitleDraft) => void;
  onManual: (query: string) => void;
}

function SearchPanel({ api, initialQuery, autoFocus, onPick, onManual }: SearchPanelProps) {
  const id = useId();
  const [text, setText] = useState(initialQuery);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [attempt, setAttempt] = useState(0);
  const pick = useAction();
  const query = text.trim();
  const settled = answer?.query === query;
  const results = query && answer && 'results' in answer ? answer.results : [];
  const failure = settled && 'error' in answer ? answer.error : null;

  useEffect(() => {
    if (!query) return;
    // A slow answer to an older query must not replace the newer one.
    let stale = false;
    const timer = setTimeout(() => {
      api.searchTmdb(query).then(
        (response) => !stale && setAnswer({ query, results: response.results }),
        (error: unknown) => !stale && setAnswer({ query, error }),
      );
    }, TYPING_PAUSE_MS);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [api, query, attempt]);

  // Somebody who went on by hand keeps what they typed there.
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);

  function choose({ mediaType, tmdbId }: TmdbResult) {
    void pick.run(async () => {
      const { title } = await api.getTmdbTitle(mediaType, tmdbId);
      if (open.current) onPick(draftFromTmdb(title));
    });
  }

  let status = '';
  if (pick.busy) status = 'Filling it in...';
  else if (query && !settled) status = 'Searching...';
  else if (query && !failure && results.length === 0) status = `TMDB has no movie or series called “${query}”.`;

  return (
    <div className="title-search">
      <div className="auth-field">
        <div className="auth-label-row">
          <label className="auth-label" htmlFor={id}>
            Search TMDB
          </label>
          <button type="button" className="auth-link-btn" onClick={() => onManual(query)}>
            Type it by hand
          </button>
        </div>
        <input
          id={id}
          type="search"
          className="auth-input"
          placeholder="Movie or series"
          maxLength={200}
          autoComplete="off"
          data-autofocus={autoFocus || undefined}
          value={text}
          onChange={(event) => {
            pick.setError(null);
            setText(event.target.value);
          }}
          onKeyDown={(event) => {
            // Would send the whole form.
            if (event.key === 'Enter') event.preventDefault();
          }}
        />
      </div>

      <p className="auth-field-hint" role="status">
        {status}
      </p>

      {failure ? (
        <>
          <Banner message={`${errorMessage(failure)} You can type the title by hand.`} />
          <div className="title-search-actions">
            <button
              type="button"
              className="btn"
              onClick={() => {
                setAnswer(null);
                setAttempt(attempt + 1);
              }}
            >
              Search again
            </button>
            {failure instanceof ApiRequestError && failure.status === 409 ? (
              <SettingsLink>Open Settings</SettingsLink>
            ) : null}
          </div>
        </>
      ) : null}
      {pick.error ? <Banner message={`${pick.error} You can type the title by hand.`} /> : null}

      {results.length > 0 ? (
        <ul className="title-results" aria-label="Search results">
          {results.map((result) => (
            <li key={`${result.mediaType}-${result.tmdbId}`}>
              <button type="button" aria-disabled={pick.busy} onClick={() => choose(result)}>
                <span className="title-result-name">{result.title}</span>
                <span className="mono">{result.releaseYear}</span>
                <span className="title-result-type">{result.mediaType === 'movie' ? 'Movie' : 'Series'}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

export interface TitleEntryProps {
  api: Api;
  search: TitleSearch;
  draft: TitleDraft;
  /** Can come later than the render it belongs to, after TMDB answered. */
  onChange: (draft: TitleDraft) => void;
  autoFocus?: boolean;
}

/** A new title: searched on TMDB, or typed by hand. */
export function TitleEntry({ api, search, draft, onChange, autoFocus }: TitleEntryProps) {
  const [byHand, setByHand] = useState(false);
  const [initialQuery, setInitialQuery] = useState('');
  const searching = search === 'ready' && !byHand && !draft.tmdb;
  const box = useRef<HTMLDivElement>(null);
  const switched = useRef(false);

  // The button that was pressed is gone, so the focus needs a new place.
  useEffect(() => {
    if (switched.current) {
      switched.current = false;
      box.current?.querySelector('input')?.focus();
    }
  }, [searching]);

  function show(manually: boolean, next: TitleDraft) {
    switched.current = true;
    setByHand(manually);
    onChange(next);
  }

  return (
    <div ref={box} className="title-entry">
      {searching ? (
        <SearchPanel
          api={api}
          initialQuery={initialQuery}
          autoFocus={autoFocus}
          onPick={(picked) => show(false, picked)}
          onManual={(query) => show(true, { ...draftFrom(), title: query })}
        />
      ) : (
        <>
          {search === 'ready' ? (
            <div className="auth-label-row">
              <span className="auth-field-hint">{draft.tmdb ? `From TMDB: ${resultLabel(draft.tmdb)}` : ''}</span>
              <button
                type="button"
                className="auth-link-btn"
                onClick={() => {
                  setInitialQuery(draft.title);
                  show(false, draftFrom());
                }}
              >
                Search TMDB
              </button>
            </div>
          ) : null}
          <TitleFields
            draft={draft}
            autoFocus={autoFocus}
            onChange={(next) => {
              // Also when it was not known yet whether there is a search: it must not take the place of what is being typed.
              setByHand(true);
              onChange(next);
            }}
          />
        </>
      )}
    </div>
  );
}
