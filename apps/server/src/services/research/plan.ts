import { isVisibleAtProgress, type ProgressCoord, type ResearchPlan, type ResearchPoint, type SpaceDetail, type SpaceTitle } from '@subtext/shared';
import type { StoredRun } from '../../db/research.js';
import { lastSeason } from '../episodes.js';
import { markersOf } from '../spoiler-gate.js';

/** Episodes of one run: what the user agrees to pay for with one click. */
export const PORTION = 6;

const keyOf = ({ season, episode }: ResearchPoint) => `${season} ${episode}`;

/** Everything a title is looked up by, and its counts, which the sources are compared with. */
export const lookupOf = ({ title, releaseYear, tvmazeId, wikipediaSlug, totalSeasons, episodeCounts }: SpaceTitle) =>
  JSON.stringify([title, releaseYear, tvmazeId, wikipediaSlug, totalSeasons, episodeCounts]);

const inOrder = (points: Iterable<ResearchPoint>) => [...points].sort((a, b) => a.season - b.season || a.episode - b.episode);

interface Season {
  readonly season: number;
  readonly count: number;
}

/** What there is up to the marker. Not each episode by itself: a title can say that it has millions. */
function seasonsUpTo(title: SpaceTitle, marker: ProgressCoord | undefined): { seasons: Season[]; uncounted: number[] } {
  if (!marker || marker.status === 'not_started') {
    return { seasons: [], uncounted: [] };
  }
  if (title.mediaType === 'movie') {
    return { seasons: marker.status === 'watched' ? [{ season: 1, count: 1 }] : [], uncounted: [] };
  }
  const last = marker.status === 'watched' ? Math.max(1, lastSeason(title)) : marker.season;
  const seasons: Season[] = [];
  const uncounted: number[] = [];
  for (let season = 1; season <= last; season++) {
    const count = marker.status === 'in_progress' && season === last ? marker.episode : (title.episodeCounts[String(season)] ?? 0);
    if (count > 0) seasons.push({ season, count });
    else uncounted.push(season);
  }
  return { seasons, uncounted };
}

/**
 * What one knows before a sequel can give away how the title before it ends. So that waits until those are watched.
 * Null: nothing to wait for.
 */
export function waitsFor(space: SpaceDetail, title: SpaceTitle): string | null {
  const earlier = space.titles.slice(0, space.titles.findIndex(({ id }) => id === title.id));
  const isWatched = (id: string) => space.progress.some(({ titleId, status }) => titleId === id && status === 'watched');
  return earlier.find(({ id }) => !isWatched(id))?.title ?? null;
}

/** What the next run of this title reads: the first episodes up to the marker that none has read in this mode. */
export function planEpisodes(
  space: SpaceDetail,
  title: SpaceTitle,
  runs: readonly StoredRun[],
): Pick<ResearchPlan, 'episodes' | 'left' | 'read' | 'uncounted' | 'leftOut' | 'waitsFor'> {
  const marker = space.progress.find(({ titleId }) => titleId === title.id);
  const { seasons, uncounted } = seasonsUpTo(title, marker);
  // Before watching there is a premise to prepare with, and nothing to look back at.
  const isBefore = space.mode === 'prepare' && (!marker || marker.status === 'not_started');
  const waiting = isBefore ? waitsFor(space, title) : null;
  if (waiting) {
    return { episodes: [], left: 0, read: 0, uncounted: [], leftOut: [], waitsFor: waiting };
  }
  const isInRange = ({ season, episode }: ResearchPoint) =>
    isBefore ? season === 0 && episode === 0 : seasons.some((other) => other.season === season && episode >= 1 && episode <= other.count);

  const done = new Set<string>();
  const withoutText = new Map<string, ResearchPoint>();
  const doubted = new Map<string, ResearchPoint>();
  for (const { run, covered, lookup } of runs) {
    if (run.titleId !== title.id || run.mode !== space.mode) continue;
    for (const { season, episode, noText, doubtful } of covered) {
      const point = { season, episode };
      if (!isInRange(point)) continue;
      if (!noText && !doubtful) done.add(keyOf(point));
      else if (lookup === lookupOf(title)) (doubtful ? doubted : withoutText).set(keyOf(point), point);
    }
  }
  done.forEach((key) => doubted.delete(key));
  [...done, ...doubted.keys()].forEach((key) => withoutText.delete(key));
  const others = { read: done.size, uncounted, leftOut: inOrder(doubted.values()), waitsFor: null };

  const total = isBefore ? 1 : seasons.reduce((sum, { count }) => sum + count, 0);
  const open = total - done.size - doubted.size - withoutText.size;
  if (open === 0) {
    // Nothing else is left, so those get another try. It costs nothing until there is a text.
    const again = inOrder(withoutText.values());
    return { episodes: again.slice(0, PORTION), left: Math.max(0, again.length - PORTION), ...others };
  }
  const episodes: ResearchPoint[] = [];
  const take = (point: ResearchPoint) => {
    if (![done, doubted, withoutText].some((some) => some.has(keyOf(point)))) episodes.push(point);
  };
  if (isBefore) take({ season: 0, episode: 0 });
  for (const { season, count } of seasons) {
    for (let episode = 1; episode <= count && episodes.length < PORTION; episode++) take({ season, episode });
  }
  return { episodes, left: open - episodes.length, ...others };
}

export const isReached = (space: SpaceDetail, titleId: string, { season, episode }: ResearchPoint) =>
  isVisibleAtProgress({ sourceTitleId: titleId, sourceSeason: season, sourceEpisode: episode }, markersOf(space));

/** The marker of somebody who is exactly there. */
export function markerAt({ id, mediaType }: Pick<SpaceTitle, 'id' | 'mediaType'>, { season, episode }: ResearchPoint): ProgressCoord {
  const status = season === 0 ? 'not_started' : mediaType === 'movie' ? 'watched' : 'in_progress';
  return { titleId: id, status, season, episode };
}

/**
 * What a question about `point` may know: nothing later of this title, although the user can be further, and nothing of the
 * titles after it in watch order. Else a note about episode 1 could say what only episode 5 shows.
 */
export function seenAt(space: SpaceDetail, title: SpaceTitle, point: ResearchPoint): SpaceDetail {
  const before = new Set(space.titles.slice(0, space.titles.findIndex(({ id }) => id === title.id)).map(({ id }) => id));
  return { ...space, progress: [...space.progress.filter(({ titleId }) => before.has(titleId)), markerAt(title, point)] };
}

/** The space as it is, but at least at `point` of this title: where the user was when the question was asked. */
export function reachedAtLeast(space: SpaceDetail, title: SpaceTitle, point: ResearchPoint): SpaceDetail {
  return isReached(space, title.id, point)
    ? space
    : { ...space, progress: [...space.progress.filter(({ titleId }) => titleId !== title.id), markerAt(title, point)] };
}
