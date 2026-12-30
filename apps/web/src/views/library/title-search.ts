import { useCallback, useEffect, useRef, useState } from 'react';
import type { Api } from '../../api/client';
import { errorMessage } from '../../lib/useAction';
import type { TitleDraft } from './titles';

/** Whether titles can be searched on TMDB, or why not. `settings`: the way out is on the Settings page. */
export type TitleSearch = 'loading' | 'ready' | { off: string; settings: boolean };

const RETRY_MS = 10_000;

/** Whether this title shows the search now. Its fields are hidden then and must not be saved. */
export const isSearching = (draft: TitleDraft, search: TitleSearch) => search === 'ready' && (draft.searching ?? true);

export function useTitleSearch(api: Api, purpose = 'search for titles'): TitleSearch {
  const [search, setSearch] = useState<TitleSearch>('loading');
  const latest = useRef(0);

  const load = useCallback(async () => {
    const turn = ++latest.current;
    let next: TitleSearch;
    try {
      const { keys } = await api.listKeys();
      const key = keys.find(({ provider }) => provider === 'tmdb');
      if (key?.configured) next = 'ready';
      else if (key?.unreadable) next = { off: `Enter your TMDB key again to ${purpose}`, settings: true };
      else next = { off: `Add a TMDB key to ${purpose}`, settings: true };
    } catch (error) {
      next = { off: `TMDB is not available. ${errorMessage(error)}`, settings: false };
    }
    if (turn === latest.current) setSearch(next);
  }, [api, purpose]);

  useEffect(() => {
    void load();
  }, [load]);

  // A status that could not be loaded is asked for again. Every failure is a new `search`, which starts the next wait.
  useEffect(() => {
    if (typeof search === 'string' || search.settings) return;
    const timer = setTimeout(() => void load(), RETRY_MS);
    return () => clearTimeout(timer);
  }, [load, search]);

  // The key is entered in another tab or window. Whoever comes back finds the search without closing the dialog.
  const ready = search === 'ready';
  useEffect(() => {
    if (ready) return;
    const reload = () => {
      if (document.visibilityState === 'visible') void load();
    };
    document.addEventListener('visibilitychange', reload);
    window.addEventListener('focus', reload);
    return () => {
      document.removeEventListener('visibilitychange', reload);
      window.removeEventListener('focus', reload);
    };
  }, [load, ready]);

  return search;
}
