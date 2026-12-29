import { useEffect, useState } from 'react';
import type { Api } from '../../api/client';
import { errorMessage } from '../../lib/useAction';

/** Whether titles can be searched on TMDB, or why not. `settings`: the way out is on the Settings page. */
export type TitleSearch = 'loading' | 'ready' | { off: string; settings: boolean };

export function useTitleSearch(api: Api): TitleSearch {
  const [search, setSearch] = useState<TitleSearch>('loading');
  useEffect(() => {
    let stale = false;
    api.listKeys().then(
      ({ keys }) => {
        if (stale) return;
        const key = keys.find(({ provider }) => provider === 'tmdb');
        if (key?.configured) return setSearch('ready');
        const off = key?.unreadable
          ? 'Enter your TMDB key again to search for titles'
          : 'Add a TMDB key to search for titles';
        setSearch({ off, settings: true });
      },
      (error: unknown) => {
        if (!stale) setSearch({ off: `Title search is not available. ${errorMessage(error)}`, settings: false });
      },
    );
    return () => {
      stale = true;
    };
  }, [api]);
  return search;
}
