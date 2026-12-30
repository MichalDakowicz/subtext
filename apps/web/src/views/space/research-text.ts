import type { ResearchPoint, ResearchRun, SpaceTitle } from '@subtext/shared';
import { episodeTag } from '../../lib/episode-tag';

const plural = (count: number, one: string) => `${count.toLocaleString('en-US')} ${one}${count === 1 ? '' : 's'}`;
const listed = (items: readonly string[]) =>
  items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items.at(-1)}` : (items[0] ?? '');

/** "season 1, episodes 1 to 6": what one click reads, in few words also when some in between were read before. */
export function readingRange(title: SpaceTitle, points: readonly ResearchPoint[]): string {
  if (points[0]?.season === 0) return 'what one knows before watching';
  if (title.mediaType === 'movie') return 'the film';
  const seasons = new Map<number, [first: number, last: number][]>();
  for (const { season, episode } of points) {
    const ranges = seasons.get(season) ?? [];
    seasons.set(season, ranges);
    const range = ranges.at(-1);
    if (range?.[1] === episode - 1) range[1] = episode;
    else ranges.push([episode, episode]);
  }
  return [...seasons]
    .map(([season, ranges]) => {
      const one = ranges.length === 1 && ranges[0]![0] === ranges[0]![1];
      return `season ${season}, episode${one ? '' : 's'} ${listed(ranges.map(([first, last]) => (first === last ? `${first}` : `${first} to ${last}`)))}`;
    })
    .join('; ');
}

export function leftOutText(title: SpaceTitle, points: readonly ResearchPoint[]): string {
  const why = points.length === 1 ? 'Its number differs' : 'Their numbers differ';
  return `Left out: ${readingRange(title, points)}. ${why} between the sources.`;
}

export const leftText = (left: number) =>
  `${plural(left, 'more episode')} ${left === 1 ? 'is' : 'are'} left after that. You can continue then.`;

/** What the line above the content says about a run. `title` is undefined when it was taken out of the space. */
export function runText(run: ResearchRun, title: SpaceTitle | undefined): string {
  const tags = (points: readonly ResearchPoint[]) =>
    listed(points.map(({ season, episode }) => episodeTag(title?.mediaType === 'movie', season, episode)));
  const name = title ? `${title.title}: ` : '';

  if (run.status === 'running') {
    if (run.stopping) return `${name}stopping after this answer.`;
    if (run.reading.length === 0) return `${name}fetching the texts. This can take a few minutes.`;
    const of = run.episodes.length > 1 ? `, ${run.done} of ${run.episodes.length} done` : '';
    return `${name}reading ${tags(run.reading)}${of}.`;
  }

  const tokens = run.inputTokens + run.outputTokens;
  const away = listed(run.unavailable);
  const left = run.left + run.episodes.length - run.done;
  return [
    run.error ?? `${name}${run.status === 'stopped' ? 'stopped' : 'done'}.`,
    // Of a run that never got to a question there is nothing to count.
    tokens > 0 || !run.error ? `${plural(run.notes, 'note')} added, ${plural(tokens, 'token')} used.` : '',
    // An error about the texts says so itself.
    run.withoutText.length > 0 && !(run.error && run.done === run.withoutText.length + run.leftOut.length)
      ? away
        ? `${tags(run.withoutText)} could not be read, because ${away} did not answer.`
        : `No text was found for ${tags(run.withoutText)}.`
      : away && !run.error
        ? `${away} did not answer, so there was less to read.`
        : '',
    title && run.leftOut.length > 0 ? leftOutText(title, run.leftOut) : '',
    left > 0 && !run.error ? `${plural(left, 'more episode')} to read.` : '',
  ]
    .filter(Boolean)
    .join(' ');
}

/** Whether another run would have something to do. */
export const canContinue = (run: ResearchRun) =>
  run.status !== 'completed' || run.left > 0 || (run.unavailable.length > 0 && run.withoutText.length > 0);
