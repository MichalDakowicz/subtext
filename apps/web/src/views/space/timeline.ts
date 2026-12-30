import type { SetProgressRequest, SpaceTitle, VisibleBeat } from '@subtext/shared';
import { episodeTag } from '../../lib/episode-tag';
import { lastSeason, stepMarker } from './progress';

export type Order = 'episode' | 'story';

export interface EpisodeGroup {
  key: string;
  titleId: string;
  season: number;
  episode: number;
  beats: VisibleBeat[];
}

const episodeKey = (beat: VisibleBeat) => `${beat.titleId}:${beat.season}:${beat.episode}`;

/** `beats` come in episode order. The sort is stable, so equal positions in the story keep that order. */
export const orderBeats = (beats: readonly VisibleBeat[], order: Order): VisibleBeat[] =>
  order === 'story' ? [...beats].sort((a, b) => a.chronologyIndex - b.chronologyIndex) : [...beats];

/** Neighbours of one episode under one heading. In story order an episode can come up again. */
export function byEpisode(beats: readonly VisibleBeat[]): EpisodeGroup[] {
  const groups: EpisodeGroup[] = [];
  for (const beat of beats) {
    const last = groups.at(-1);
    if (last && episodeKey(last.beats[0]!) === episodeKey(beat)) last.beats.push(beat);
    else {
      const { titleId, season, episode } = beat;
      groups.push({ key: beat.id, titleId, season, episode, beats: [beat] });
    }
  }
  return groups;
}

/**
 * Beats shown after something that happens later in the story. `beats` come in episode order.
 * Equal positions are the same moment: neither is a flashback to the other.
 */
export function flashbacks(beats: readonly VisibleBeat[]): Set<string> {
  const shownAt = new Map<string, number>();
  for (const beat of beats) {
    if (!shownAt.has(episodeKey(beat))) shownAt.set(episodeKey(beat), shownAt.size);
  }
  const found = new Set<string>();
  const latestFirst = orderBeats(beats, 'story').reverse();
  let earliestAfter = Infinity;
  let earliestHere = Infinity;
  latestFirst.forEach((beat, index) => {
    if (beat.chronologyIndex !== latestFirst[index - 1]?.chronologyIndex) earliestAfter = earliestHere;
    const shown = shownAt.get(episodeKey(beat))!;
    if (shown > earliestAfter) found.add(beat.id);
    earliestHere = Math.min(earliestHere, shown);
  });
  return found;
}

/** What of a title is still ahead, from the episode counts alone, as a sentence. Null when nothing known is. */
export function hiddenRange(title: SpaceTitle, marker: SetProgressRequest): string | null {
  if (marker.status === 'watched') return null;
  if (title.mediaType === 'movie') return 'The film is hidden.';
  const next = stepMarker(title, marker, 1);
  if (next?.status !== 'in_progress') return null;
  const season = lastSeason(title);
  const episode = title.episodeCounts[String(season)] ?? 0;
  const from = episodeTag(false, next.season, next.episode);
  const known = episode > 0 && (season > next.season || (season === next.season && episode >= next.episode));
  if (!known) return marker.status === 'not_started' ? 'All episodes are hidden.' : `Everything from ${from} is hidden.`;
  if (season === next.season && episode === next.episode) return `${from} is hidden.`;
  const to = episodeTag(false, season, episode);
  return `${from}–${season === next.season ? to.slice(4) : to} are hidden.`;
}
