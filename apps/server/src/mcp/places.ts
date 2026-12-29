import type { SpaceDetail, SpaceTitle } from '@subtext/shared';
import { checkTag } from '../services/episodes.js';

// The tools say a place in the story in one word: "before", "film" or "S1E3". A model gets that right more often than two numbers.

export interface Place {
  readonly titleId: string;
  readonly season: number;
  readonly episode: number;
}

/** What is wrong with one item of a call, in words that let a model repair it. */
export class ItemProblem extends Error {
  override readonly name = 'ItemProblem';
}

export const isSamePlace = (a: Place, b: Place) =>
  a.titleId === b.titleId && a.season === b.season && a.episode === b.episode;

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const withYear = ({ title, releaseYear }: SpaceTitle) => (releaseYear ? `${title} (${releaseYear})` : title);

/** What the tools call a title: its name, with the year or the id where the name alone fits two. */
export function titleName({ titles }: SpaceDetail, id: string): string {
  const title = titles.find((other) => other.id === id)!;
  const isAlone = (name: (title: SpaceTitle) => string) =>
    titles.filter((other) => same(name(other), name(title))).length === 1;
  if (isAlone((other) => other.title)) {
    return title.title;
  }
  return isAlone(withYear) ? withYear(title) : id;
}

/** `known_from` as the end of a key: "S01E03" is "s1e3". */
export const tagOfKey = (known_from: string) => known_from.toLowerCase().replace(/([se])0+(?=\d)/g, '$1');

/** The key a note has to have at `known_from`: its own, or the same one with the right end. */
export function keyAt(key: string, known_from: string): string {
  const tag = tagOfKey(known_from);
  if (key.endsWith(`-${tag}`)) {
    return key;
  }
  const name = key.replace(/(^|-)(before|film|s\d+e\d+)$/, '').slice(0, 60).replace(/-$/, '') || 'note';
  return `${name}-${tag}`;
}

function findTitle(space: SpaceDetail, name: string | undefined): SpaceTitle {
  const { titles } = space;
  const found = name === undefined ? titles : titles.filter((title) => title.id === name || same(titleName(space, title.id), name));
  if (found.length === 1) {
    return found[0]!;
  }
  const names = titles.map(({ id }) => `"${titleName(space, id)}"`).join(', ');
  throw new ItemProblem(name === undefined ? `say in "title" which one it is: ${names}` : `there is no title "${name}" here, only ${names}`);
}

export function toPlace(space: SpaceDetail, { title: name, known_from }: { title?: string; known_from: string }): Place {
  const title = findTitle(space, name);
  const at = (season: number, episode: number) => ({ titleId: title.id, season, episode });
  const word = known_from.toLowerCase();
  if (word === 'before') {
    return at(0, 0);
  }
  if (title.mediaType === 'movie') {
    if (word === 'film') {
      return at(1, 1);
    }
    throw new ItemProblem(`"${title.title}" is a film, so known_from is "before" or "film"`);
  }
  const [, season, episode] = /^s(\d+)e(\d+)$/.exec(word) ?? [];
  if (!season || !episode) {
    throw new ItemProblem(`"${title.title}" is a series, so known_from is "before" or an episode like "S1E3"`);
  }
  // Throws what the routes answer: "Season 1 of ... has 9 episodes".
  checkTag(space, title.id, Number(season), Number(episode));
  return at(Number(season), Number(episode));
}

/** `title` only where the space has more than one. */
export function fromPlace(space: SpaceDetail, { titleId, season, episode }: Place): { title?: string; known_from: string } {
  const { mediaType } = space.titles.find((title) => title.id === titleId)!;
  const known_from = season === 0 && episode === 0 ? 'before' : mediaType === 'movie' ? 'film' : `S${season}E${episode}`;
  return space.titles.length > 1 ? { title: titleName(space, titleId), known_from } : { known_from };
}
