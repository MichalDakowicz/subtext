import type { ProgressCoord, SetProgressRequest, SpaceTitle } from '@subtext/shared';
import { progressLabel } from '../library/titles';

// shortcut: a season or series of unknown length offers this many in the list; the counts come from Manage titles.
const UNKNOWN_EPISODES = 30;
const UNKNOWN_SEASONS = 5;

type Marker = SetProgressRequest;

export function toMarker(progress: ProgressCoord | undefined): Marker {
  if (!progress || progress.status === 'not_started') return { status: 'not_started' };
  if (progress.status === 'watched') return { status: 'watched' };
  return { status: 'in_progress', season: progress.season, episode: progress.episode };
}

export const markerLabel = (title: SpaceTitle, marker: Marker): string =>
  progressLabel(title, { titleId: title.id, season: 0, episode: 0, ...marker });

const at = (season: number, episode: number): Marker => ({ status: 'in_progress', season, episode });

/** 0 when nobody said. */
const episodeCount = (title: SpaceTitle, season: number) => title.episodeCounts[String(season)] ?? 0;

/** The same rule as the server: the highest season that is named or counted. 0 when unknown. Specials do not count. */
export function lastSeason(title: SpaceTitle): number {
  const counted = Object.entries(title.episodeCounts).filter(([, count]) => count > 0);
  return Math.max(title.totalSeasons, ...counted.map(([season]) => Number(season)));
}

/** One episode further or back, over season ends. Null where there is nothing further. Going back errs on the early side. */
export function stepMarker(title: SpaceTitle, marker: Marker, delta: 1 | -1): Marker | null {
  const film = title.mediaType === 'movie';
  if (delta === 1) {
    if (marker.status === 'watched') return null;
    if (marker.status === 'not_started') return film ? { status: 'watched' } : at(1, 1);
    const count = episodeCount(title, marker.season);
    if (!count || marker.episode < count) return at(marker.season, marker.episode + 1);
    return marker.season < lastSeason(title) ? at(marker.season + 1, 1) : { status: 'watched' };
  }
  if (marker.status === 'not_started') return null;
  if (film) return { status: 'not_started' };
  if (marker.status === 'watched') {
    const last = lastSeason(title) || 1;
    return at(last, episodeCount(title, last) || 1);
  }
  if (marker.episode > 1) return at(marker.season, marker.episode - 1);
  if (marker.season > 1) return at(marker.season - 1, episodeCount(title, marker.season - 1) || 1);
  return { status: 'not_started' };
}

export function isForward(from: Marker, to: Marker): boolean {
  const rank = (marker: Marker): [number, number] =>
    marker.status === 'in_progress'
      ? [marker.season, marker.episode]
      : marker.status === 'watched'
        ? [Infinity, 0]
        : [0, 0];
  const [a, b] = [rank(from), rank(to)];
  return b[0] > a[0] || (b[0] === a[0] && b[1] > a[1]);
}

/** Every episode that can be chosen directly, per season. The current one is always among them. */
export function seasonChoices(title: SpaceTitle, marker: Marker): { season: number; episodes: number[] }[] {
  if (title.mediaType === 'movie') return [];
  const current = marker.status === 'in_progress' ? marker : { season: 0, episode: 0 };
  const seasons = Math.max(lastSeason(title) || UNKNOWN_SEASONS, current.season);
  return Array.from({ length: seasons }, (_, index) => {
    const season = index + 1;
    const here = current.season === season ? current.episode : 0;
    const length = Math.max(episodeCount(title, season) || Math.max(UNKNOWN_EPISODES, here + 10), here);
    return { season, episodes: Array.from({ length }, (_, i) => i + 1) };
  });
}
