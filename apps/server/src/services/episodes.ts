import type { SetProgressRequest, SpaceDetail, SpaceTitle } from '@subtext/shared';
import { fail } from '../http.js';

/** The highest season the title is known to have. 0 when nobody said how many there are. */
export function lastSeason({ totalSeasons, episodeCounts }: SpaceTitle): number {
  const counted = Object.entries(episodeCounts).filter(([, count]) => count > 0);
  return Math.max(totalSeasons, ...counted.map(([season]) => Number(season)));
}

/** A 400 for an episode the title does not have. A mistyped season as marker would show the whole series. */
function checkEpisode(title: SpaceTitle, season: number, episode: number): void {
  const count = Object.entries(title.episodeCounts).find(([key]) => Number(key) === season)?.[1];
  const last = lastSeason(title);
  if (episode < 1 || (season === 0 && !count)) {
    return fail(400, 'Seasons and episodes start at 1');
  }
  if (count && episode > count) {
    return fail(400, `Season ${season} of ${title.title} has ${count} episodes`);
  }
  if (!count && last > 0 && season > last) {
    return fail(400, `${title.title} has ${last} seasons`);
  }
}

export function findTitle(space: SpaceDetail, titleId: string): SpaceTitle {
  return space.titles.find((title) => title.id === titleId) ?? fail(404, 'Title not found');
}

/** Where the marker goes, or a 400. */
export function toMarker(title: SpaceTitle, request: SetProgressRequest) {
  const isFilm = title.mediaType === 'movie';
  switch (request.status) {
    case 'not_started':
      return { status: request.status, season: 0, episode: 0 };
    case 'watched':
      return { status: request.status, season: isFilm ? 1 : 9999, episode: isFilm ? 1 : 9999 };
    case 'in_progress':
      if (isFilm) {
        return fail(400, 'A film is either not started or watched');
      }
      if (request.season === 0) {
        return fail(400, 'Specials become visible when the series is marked watched');
      }
      checkEpisode(title, request.season, request.episode);
      return request;
  }
}

/** A 400 when a record says it happens where the title has nothing, because no marker would ever fit it. (0, 0) is before watching. */
export function checkTag(space: SpaceDetail, titleId: string, season: number, episode: number): void {
  const title = findTitle(space, titleId);
  if (season === 0 && episode === 0) {
    return;
  }
  if (title.mediaType === 'movie') {
    return season === 1 && episode === 1 ? undefined : fail(400, 'A film has only season 1, episode 1');
  }
  checkEpisode(title, season, episode);
}
