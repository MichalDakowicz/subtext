import type { SpaceTitle } from '@subtext/shared';
import { createContext, useCallback, useContext } from 'react';

/** How a place in a story is written, everywhere in the app. */
export function episodeTag(film: boolean, season: number, episode: number): string {
  if (season === 0 && episode === 0) return 'Before watching';
  if (film) return 'Film';
  return `S${String(season).padStart(2, '0')} E${String(episode).padStart(2, '0')}`;
}

/** The ids of the titles that are films. */
export const FilmTitles = createContext<ReadonlySet<string>>(new Set());

export function useEpisodeTag() {
  const films = useContext(FilmTitles);
  return useCallback(
    (titleId: string, season: number, episode: number) => episodeTag(films.has(titleId), season, episode),
    [films],
  );
}

/** Which title and episode something is about. */
export function useWhere(titles: readonly SpaceTitle[]) {
  const tag = useEpisodeTag();
  return (titleId: string, season: number, episode: number) => {
    const title = titles.length > 1 ? titles.find((item) => item.id === titleId)?.title : undefined;
    return [title, tag(titleId, season, episode)].filter(Boolean).join(', ');
  };
}
