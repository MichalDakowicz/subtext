import { useEffect, useId, useRef, useState } from 'react';
import type { SpaceTitle, TmdbResult } from '@subtext/shared';
import { ApiRequestError, type Api } from '../../api/client';
import { Banner } from '../../components/Banner';
import { errorMessage } from '../../lib/useAction';
import { TitleFields } from './TitleFields';
import { isSearching, type TitleSearch } from './title-search';
import { draftFrom, draftFromTmdb, resultLabel, type TitleDraft } from './titles';

const TYPING_PAUSE_MS = 350;

/** In a new tab: this one has a dialog that is being filled in. */
function SettingsLink({ children }: { children: string }) {
  return (
    <a className="title-search-link" href="/settings" target="_blank" rel="noreferrer">
      {children}
      <span className="sr-only"> (opens in a new tab)</span>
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
  /** A title that is there already: only its type, and its year first. */
  only?: Pick<SpaceTitle, 'mediaType' | 'releaseYear'>;
  onPick: (draft: TitleDraft) => void;
  onManual?: (query: string) => void;
}

export function SearchPanel({ api, initialQuery, autoFocus, only, onPick, onManual }: SearchPanelProps) {
  const id = useId();
  const [text, setText] = useState(initialQuery);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [picking, setPicking] = useState(false);
  const [pickError, setPickError] = useState<string | null>(null);
  const query = text.trim();
  const settled = answer?.query === query;
  const found = query && answer && 'results' in answer ? answer.results : [];
  const isYear = ({ releaseYear }: TmdbResult) => Number(releaseYear !== null && releaseYear === only?.releaseYear);
  const results = only
    ? found.filter(({ mediaType }) => mediaType === only.mediaType).sort((a, b) => isYear(b) - isYear(a))
    : found;
  const kinds = only ? (only.mediaType === 'movie' ? 'movie' : 'series') : 'movie or series';
  const byHand = onManual ? ' You can type the title by hand.' : '';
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

  // Another pick, new text or going on by hand: from then on the answer to the pick before counts for nothing.
  const latestPick = useRef(0);
  useEffect(
    () => () => {
      latestPick.current += 1;
    },
    [],
  );

  function dropPick() {
    latestPick.current += 1;
    setPicking(false);
    setPickError(null);
  }

  async function choose({ mediaType, tmdbId }: TmdbResult) {
    dropPick();
    const turn = latestPick.current;
    setPicking(true);
    try {
      const { title } = await api.getTmdbTitle(mediaType, tmdbId);
      if (turn === latestPick.current) onPick(draftFromTmdb(title));
    } catch (error) {
      if (turn !== latestPick.current) return;
      setPicking(false);
      setPickError(errorMessage(error));
    }
  }

  let status = '';
  if (picking) status = 'Filling it in...';
  else if (query && !settled) status = 'Searching...';
  else if (query && !failure && results.length === 0) status = `TMDB has no ${kinds} called “${query}”.`;

  return (
    <div className="title-search">
      <div className="auth-field">
        <div className="auth-label-row">
          <label className="auth-label" htmlFor={id}>
            Search TMDB
          </label>
          {onManual ? (
            <button type="button" className="auth-link-btn" onClick={() => onManual(query)}>
              Type it by hand
            </button>
          ) : null}
        </div>
        <input
          id={id}
          type="search"
          className="auth-input"
          placeholder={`${kinds[0]!.toUpperCase()}${kinds.slice(1)}`}
          maxLength={200}
          autoComplete="off"
          data-autofocus={autoFocus || undefined}
          value={text}
          onChange={(event) => {
            dropPick();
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
          <Banner message={`${errorMessage(failure)}${byHand}`} />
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
      {pickError ? <Banner message={`${pickError}${byHand}`} /> : null}

      {results.length > 0 ? (
        <ul className="title-results" aria-label="Search results">
          {results.map((result) => (
            <li key={`${result.mediaType}-${result.tmdbId}`}>
              <button type="button" onClick={() => void choose(result)}>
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
  const searching = isSearching(draft, search);
  const box = useRef<HTMLDivElement>(null);
  const switched = useRef(false);

  // The button that was pressed is gone, so the focus needs a new place.
  useEffect(() => {
    if (switched.current) {
      switched.current = false;
      box.current?.querySelector('input')?.focus();
    }
  }, [searching]);

  function show(next: TitleDraft) {
    switched.current = true;
    onChange(next);
  }

  function goByHand(query: string) {
    // A title from TMDB that is not the one wanted: its number must not stay behind on another title.
    const replaced = draft.tmdb && query && query !== draft.title.trim();
    const kept = replaced ? draftFrom() : draft;
    show({ ...kept, title: kept.title || query, searching: false });
  }

  return (
    <div ref={box} className="title-entry">
      {searching ? (
        <SearchPanel api={api} initialQuery={draft.title} autoFocus={autoFocus} onPick={show} onManual={goByHand} />
      ) : (
        <>
          {search === 'ready' ? (
            <div className="auth-label-row">
              <span className="auth-field-hint">{draft.tmdb ? `From TMDB: ${resultLabel(draft.tmdb)}` : ''}</span>
              <button type="button" className="auth-link-btn" onClick={() => show({ ...draft, searching: true })}>
                Search TMDB
              </button>
            </div>
          ) : null}
          <TitleFields
            draft={draft}
            autoFocus={autoFocus}
            // Also when it was not known yet whether there is a search: it must not take the place of what is being typed.
            onChange={(next) => onChange({ ...next, searching: false })}
          />
        </>
      )}
    </div>
  );
}
