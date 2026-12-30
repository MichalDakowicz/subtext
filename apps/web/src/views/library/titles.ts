import {
  NewTitleSchema,
  type MediaType,
  type NewTitle,
  type ProgressCoord,
  type SpaceTitle,
  type TmdbResult,
  type TmdbTitle,
} from '@subtext/shared';
import { episodeTag } from '../../lib/episode-tag';

export const NOT_PICKED = 'Pick a result or type it by hand.';

/** One input per season, so the form stops somewhere. A longer series made elsewhere keeps its length. */
export const MAX_SEASON_FIELDS = 100;

export const resultLabel = ({ title, releaseYear }: Pick<TmdbResult, 'title' | 'releaseYear'>) =>
  releaseYear ? `${title} (${releaseYear})` : title;

export interface TitleDraft {
  title: string;
  mediaType: MediaType;
  year: string;
  seasons: string;
  /** Index 0 is season 1. */
  episodes: string[];
  wikipediaSlug: string;
  /** Where a new title was filled in from. Its type is fixed then. */
  tmdb: TmdbTitle | null;
  /** The search is shown instead of these fields. Null: as soon as there is one. */
  searching: boolean | null;
}

export function draftFrom(title?: SpaceTitle): TitleDraft {
  return {
    title: title?.title ?? '',
    mediaType: title?.mediaType ?? 'movie',
    year: title?.releaseYear ? String(title.releaseYear) : '',
    seasons: title?.totalSeasons ? String(title.totalSeasons) : '',
    episodes: Array.from({ length: title?.totalSeasons ?? 0 }, (_, i) =>
      String(title?.episodeCounts[String(i + 1)] ?? ''),
    ),
    wikipediaSlug: title?.wikipediaSlug ?? '',
    tmdb: null,
    searching: null,
  };
}

export function draftFromTmdb(tmdb: TmdbTitle): TitleDraft {
  return {
    ...draftFrom(),
    title: tmdb.title,
    mediaType: tmdb.mediaType,
    year: tmdb.releaseYear ? String(tmdb.releaseYear) : '',
    seasons: tmdb.totalSeasons ? String(tmdb.totalSeasons) : '',
    episodes: Array.from({ length: tmdb.totalSeasons }, (_, i) => String(tmdb.episodeCounts[String(i + 1)] ?? '')),
    tmdb,
    searching: false,
  };
}

export const seasonCount = (draft: TitleDraft, previous?: SpaceTitle) => {
  const count = Number(draft.seasons);
  const max = Math.max(MAX_SEASON_FIELDS, previous?.totalSeasons ?? 0, draft.tmdb?.totalSeasons ?? 0);
  return Number.isInteger(count) && count >= 0 && count <= max ? count : null;
};

/** The fields of a title as the server takes them, or what is wrong with them. */
export function parseDraft(draft: TitleDraft, previous?: SpaceTitle): { value: NewTitle } | { error: string } {
  const year = draft.year.trim();
  if (year && !(Number.isInteger(Number(year)) && Number(year) >= 1800 && Number(year) <= 2200)) {
    return { error: 'Year must be a whole number from 1800 to 2200.' };
  }
  const value: NewTitle = {
    title: draft.title,
    mediaType: draft.mediaType,
    wikipediaSlug: draft.wikipediaSlug.trim() || null,
    ...(draft.tmdb ? { tmdbId: draft.tmdb.tmdbId } : {}),
    // Emptied on a title that has one: cleared.
    ...(year ? { releaseYear: Number(year) } : previous ? { releaseYear: null } : {}),
  };
  if (draft.mediaType === 'tv') {
    const seasons = seasonCount(draft, previous);
    if (seasons === null) {
      return { error: `Seasons must be a whole number from 0 to ${MAX_SEASON_FIELDS}.` };
    }
    // Season 0 (specials) has no field here and stays as it was.
    const counts: Record<string, number> = {};
    const specials = previous?.episodeCounts['0'];
    if (specials !== undefined) counts['0'] = specials;
    for (let season = 1; season <= seasons; season += 1) {
      const text = draft.episodes[season - 1]?.trim();
      if (!text) continue;
      const count = Number(text);
      if (!Number.isInteger(count) || count < 0 || count > 9998) {
        return { error: `Episodes in season ${season} must be a whole number from 0 to 9998.` };
      }
      counts[String(season)] = count;
    }
    value.totalSeasons = seasons;
    value.episodeCounts = counts;
  }
  const parsed = NewTitleSchema.safeParse(value);
  return parsed.success ? { value: parsed.data } : { error: parsed.error.issues[0]!.message };
}

export const sortByWatchOrder = (titles: readonly SpaceTitle[]) =>
  [...titles].sort((a, b) => a.watchOrder - b.watchOrder);

/**
 * Moves one title and numbers the list again. Swapping the two numbers would not do:
 * the server allows two titles with the same watchOrder.
 */
export function moveTitle(titles: readonly SpaceTitle[], index: number, delta: -1 | 1) {
  const next = [...titles];
  const [moved] = next.splice(index, 1);
  next.splice(index + delta, 0, moved!);
  return next.flatMap((title, watchOrder) => (title.watchOrder === watchOrder ? [] : [{ id: title.id, watchOrder }]));
}

export function typeLabel(title: SpaceTitle): string {
  if (title.mediaType === 'movie') return 'Movie';
  if (!title.totalSeasons) return 'Series';
  return `Series, ${title.totalSeasons} ${title.totalSeasons === 1 ? 'season' : 'seasons'}`;
}

export function progressLabel(title: SpaceTitle, progress: ProgressCoord | undefined): string {
  if (!progress || progress.status === 'not_started') return 'Not started';
  if (progress.status === 'watched') return 'Watched';
  if (title.mediaType === 'movie') return 'In progress';
  return episodeTag(false, progress.season, progress.episode);
}
