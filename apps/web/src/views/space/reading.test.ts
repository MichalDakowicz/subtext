import { describe, expect, it } from 'vitest';
import type { SpaceTitle, VisibleBeat, VisibleBriefing } from '@subtext/shared';
import { episodeTag } from '../../lib/episode-tag';
import { safeUrl } from '../../lib/safe-url';
import { pickBriefing } from './subtext';
import { byEpisode, flashbacks, hiddenRange, orderBeats } from './timeline';

const beat = (id: string, titleId: string, season: number, episode: number, chronologyIndex: number) =>
  ({ id, titleId, season, episode, chronologyIndex }) as VisibleBeat;

describe('the order of beats', () => {
  // As the server sends them: by title in watch order, then episode. Both titles number their positions alike.
  const beats = [
    beat('a1', 'first', 1, 1, 1),
    beat('a2', 'first', 1, 2, 2),
    beat('back', 'first', 1, 3, 0.5),
    beat('b1', 'second', 1, 1, 1),
    beat('b2', 'second', 1, 1, 3),
  ];
  const ids = (list: readonly { id: string }[]) => list.map((item) => item.id);

  it('keeps the server order by episode and interleaves titles by story, ties in watch order', () => {
    expect(ids(orderBeats(beats, 'episode'))).toEqual(['a1', 'a2', 'back', 'b1', 'b2']);
    expect(ids(orderBeats(beats, 'story'))).toEqual(['back', 'a1', 'b1', 'a2', 'b2']);
  });

  it('gives an episode that comes up again in the story its own heading', () => {
    expect(byEpisode(orderBeats(beats, 'story')).map((group) => group.titleId)).toEqual([
      'first',
      'first',
      'second',
      'first',
      'second',
    ]);
  });

  it('calls a flashback what is shown after something that happens later, not what shares a position', () => {
    // b1 happens with a1 but before a2, which was shown earlier.
    expect([...flashbacks(beats)].sort()).toEqual(['b1', 'back']);
    expect(flashbacks([beat('x', 't', 1, 1, 1), beat('y', 't', 1, 2, 1)]).size).toBe(0);
  });
});

const show = (episodeCounts: Record<string, number>, totalSeasons = 2) =>
  ({ mediaType: 'tv', totalSeasons, episodeCounts }) as SpaceTitle;
const at = (season: number, episode: number) => ({ status: 'in_progress', season, episode }) as const;

describe('what the curtain says is hidden', () => {
  const two = show({ 1: 10, 2: 8 });

  it('runs from the next episode to the last one, over season ends', () => {
    expect(hiddenRange(two, at(1, 4))).toBe('S01 E05–S02 E08 are hidden.');
    expect(hiddenRange(two, at(1, 10))).toBe('S02 E01–E08 are hidden.');
    expect(hiddenRange(two, at(2, 7))).toBe('S02 E08 is hidden.');
    expect(hiddenRange(two, at(2, 8))).toBeNull();
    expect(hiddenRange(two, { status: 'not_started' })).toBe('S01 E01–S02 E08 are hidden.');
    expect(hiddenRange(two, { status: 'watched' })).toBeNull();
  });

  it('names no end it does not know', () => {
    expect(hiddenRange(show({}, 0), at(1, 4))).toBe('Everything from S01 E05 is hidden.');
    expect(hiddenRange(show({ 1: 10 }), at(1, 4))).toBe('Everything from S01 E05 is hidden.');
    expect(hiddenRange(show({}, 0), { status: 'not_started' })).toBe('All episodes are hidden.');
  });

  it('hides a film until it is watched', () => {
    const film = { mediaType: 'movie', totalSeasons: 0, episodeCounts: {} } as unknown as SpaceTitle;
    expect(hiddenRange(film, { status: 'not_started' })).toBe('The film is hidden.');
    expect(hiddenRange(film, { status: 'watched' })).toBeNull();
  });
});

it('never shows a film as an episode, or "before watching" as episode zero', () => {
  expect(episodeTag(false, 1, 4)).toBe('S01 E04');
  expect(episodeTag(true, 1, 1)).toBe('Film');
  expect(episodeTag(false, 0, 0)).toBe('Before watching');
  expect(episodeTag(true, 0, 0)).toBe('Before watching');
});

it('picks the latest briefing of the chosen title and the current mode, and a special only when alone', () => {
  const briefing = (id: string, titleId: string, season: number, episode: number, mode = 'prepare') =>
    ({ id, titleId, season, episode, mode }) as VisibleBriefing;
  // Episode order, specials last, as the server sends them.
  const all = [
    briefing('start', 'show', 0, 0),
    briefing('e2', 'show', 1, 2),
    briefing('after', 'show', 1, 3, 'debrief'),
    briefing('special', 'show', 0, 1),
    briefing('film', 'movie', 0, 0),
  ];
  expect(pickBriefing(all, 'prepare', 'show')?.id).toBe('e2');
  expect(pickBriefing(all, 'prepare', 'movie')?.id).toBe('film');
  expect(pickBriefing(all, 'debrief', 'movie')?.id).toBe('after');
  expect(pickBriefing(all.slice(3, 4), 'prepare', 'show')?.id).toBe('special');
});

it('makes a link only of a web address', () => {
  expect(safeUrl('https://example.org/a')).toBe('https://example.org/a');
  expect(safeUrl('http://example.org')).toBe('http://example.org/');
  for (const bad of ['javascript:alert(1)', ' JavaScript:alert(1)', 'data:text/html,x', '//example.org', '/spaces', '', null]) {
    expect(safeUrl(bad)).toBeNull();
  }
});
