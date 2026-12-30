import { randomUUID } from 'node:crypto';
import type { SpaceDetail, SpaceTitle } from '@subtext/shared';
import { HTTPException } from 'hono/http-exception';
import type { Before, Change } from '../db/content.js';
import { fail } from '../http.js';
import { lastSeason } from './episodes.js';
import { castOrder, isSameRole, linkedCards } from './faces.js';
import { storyOrder, type Tag } from './spoiler-gate.js';
import { cut, type Credit, type TmdbClient } from './tmdb.js';

// How the cast of TMDB becomes characters of a space. Who is taken is decided by billing alone, and only within the season or
// episode where it is known: a choice that looks further ahead ("only guests who come back") would tell what is ahead.
//
// The sync writes its own cards and no others, and nobody else writes those. How they meet the notes: services/faces.ts.

const FILM_CAST = 20;
const SEASON_CAST = 20;
const EPISODE_GUESTS = 5;
// Seasons asked for at once: fast enough for a long series, and few enough for the limit of TMDB.
const AT_ONCE = 5;
const MAX_NAME = 80;

const keyOf = ({ regularFrom, at: [titleId], personId, name }: Role) => `tmdb:${regularFrom ?? 'guest'}:${titleId}:${personId}:${name}`;

/** The name in the text of a role: "A / B (voice)" is "A". The second name of somebody is often the twist. Null: leave it out. */
export function roleName({ character, actor }: Pick<Credit, 'character' | 'actor'>): string | null {
  // An uncredited role is a surprise that somebody typed in.
  if (/uncredited/i.test(character)) {
    return null;
  }
  const name = character
    .replace(/[([].*?[)\]]/g, ' ')
    .split(/[([/|;]|\s(?:aka|a\.k\.a\.?|alias)\s/i)[0]!
    .replace(/\s+/g, ' ')
    .trim();
  if (/^(self|himself|herself|themselves|themself)\b/i.test(name)) {
    return cut(actor, MAX_NAME);
  }
  return /[\p{L}\p{N}]/u.test(name) ? cut(name, MAX_NAME) : null;
}

interface Appearance extends Credit {
  readonly season: number;
  readonly episode: number;
  /** The season of a regular, 0 for the first one and a film. Null for a guest. */
  readonly regularFrom: number | null;
}

export interface TitleCast {
  readonly titleId: string;
  readonly tmdbId: number;
  readonly appearances: readonly Appearance[];
}

const billed = (credits: readonly Credit[], count: number) => credits.filter((credit) => roleName(credit)).slice(0, count);

async function castOf(tmdb: TmdbClient, userId: string, key: string, title: SpaceTitle): Promise<Appearance[]> {
  const tmdbId = title.tmdbId!;
  const before = { season: 0, episode: 0, regularFrom: 0 };
  if (title.mediaType === 'movie') {
    return billed(await tmdb.filmCredits(userId, key, tmdbId), FILM_CAST).map((credit) => ({ ...credit, ...before }));
  }
  const { episodeCounts } = await tmdb.title(userId, key, 'tv', tmdbId);
  const seasons = Object.keys(episodeCounts).map(Number).filter((season) => season <= Math.max(1, lastSeason(title)));
  const appearances: Appearance[] = [];
  for (let start = 0; start < seasons.length; start += AT_ONCE) {
    const loaded = await Promise.all(
      seasons.slice(start, start + AT_ONCE).map(async (season) => ({ season, ...(await tmdb.seasonCredits(userId, key, tmdbId, season)) })),
    );
    for (const { season, regulars, episodes } of loaded) {
      const from = season === 1 ? before : { season, episode: 1, regularFrom: season };
      appearances.push(
        ...billed(regulars, SEASON_CAST).map((credit) => ({ ...credit, ...from })),
        ...episodes.flatMap(({ episode, guests }) =>
          billed(guests, EPISODE_GUESTS).map((credit) => ({ ...credit, season, episode, regularFrom: null }))),
      );
    }
  }
  return appearances;
}

/** The cast of every title that TMDB knows. One that is gone there does not stop the others. */
export async function fetchCast(tmdb: TmdbClient, userId: string, key: string, titles: readonly SpaceTitle[]): Promise<TitleCast[]> {
  const casts: TitleCast[] = [];
  let missing: HTTPException | undefined;
  for (const title of titles.filter(({ tmdbId }) => tmdbId !== null)) {
    try {
      casts.push({ titleId: title.id, tmdbId: title.tmdbId!, appearances: await castOf(tmdb, userId, key, title) });
    } catch (error) {
      if (!(error instanceof HTTPException && error.status === 404)) {
        throw error;
      }
      missing = error;
    }
  }
  // Not a 404 of ours: that one means the space is gone.
  return casts.length === 0 && missing ? fail(409, missing.message) : casts;
}

interface Role {
  readonly personId: number;
  readonly actor: string;
  readonly name: string;
  readonly profilePath: string | null;
  readonly at: Tag;
  regularFrom: number | null;
}

const isBefore = ([, season, episode]: Tag) => season === 0 && episode === 0;

/**
 * One entry for each role of a person, with the name and place of the earliest. Without a place before watching it is one for
 * each title: the user can reach any of them first.
 */
function toRoles(space: SpaceDetail, casts: readonly TitleCast[]): Role[] {
  const order = castOrder(storyOrder(space));
  const appearances = casts
    .flatMap(({ titleId, tmdbId, appearances: own }) => {
      // The titles as they are now, not as they were when TMDB was asked.
      const title = space.titles.find((other) => other.id === titleId && other.tmdbId === tmdbId);
      // An episode that the space does not know yet waits. "Watched" does not mean that one.
      const isKnown = ({ season, episode }: Appearance) =>
        episode === 0 || (season <= Math.max(1, lastSeason(title!)) && episode >= 1 && episode <= (title!.episodeCounts[String(season)] || Infinity));
      return title ? own.filter(isKnown).map((one) => ({ ...one, at: [titleId, one.season, one.episode] as Tag })) : [];
    })
    // In one place they stay in billing order.
    .sort((a, b) => order(a.at, b.at));

  const roles: Role[] = [];
  for (const { personId, actor, character, profilePath, at, regularFrom } of appearances) {
    const name = roleName({ character, actor })!;
    const same = roles.filter((role) => role.personId === personId && isSameRole(role.name, name));
    const known = same.find((role) => isBefore(role.at)) ?? same.find((role) => role.at[0] === at[0]);
    if (!known) {
      roles.push({ personId, actor, name, profilePath, at, regularFrom });
    } else if (known.regularFrom === null) {
      known.regularFrom = regularFrom;
    }
  }
  return roles;
}

/** What the sync changes: its own cards, so that they are what TMDB says. What somebody wrote on one before is not the sync's. */
export function planSync({ content, castKeys }: Pick<Before, 'content' | 'castKeys'>, casts: readonly TitleCast[]): Change[] {
  const linked = linkedCards(content);
  const left = new Map(content.entities.filter(({ id }) => content.synced.has(id) && !linked.has(id)).map((card) => [card.id, card]));
  const taken = new Set([...castKeys].flatMap(([id, key]) => (left.has(id) ? [] : [key])));
  const now = Date.now();
  const changes: Change[] = [];

  for (const role of toRoles(content.space, casts)) {
    const [debutTitleId, debutSeason, debutEpisode] = role.at;
    const mine = [...left.values()].filter((card) => card.tmdbPersonId === role.personId && card.debutTitleId === debutTitleId);
    const own = mine.find((card) => card.name === role.name) ?? mine.find((card) => isSameRole(card.name, role.name));
    if (own) {
      left.delete(own.id);
    }
    const values: Record<string, unknown> = {
      dedupKey: keyOf(role), name: role.name, debutTitleId, debutSeason, debutEpisode,
      tmdbPersonId: role.personId, actorName: role.actor, actorProfilePath: role.profilePath,
    };
    if (own) {
      const stored: Record<string, unknown> = { ...own, dedupKey: castKeys.get(own.id) };
      const changed = Object.entries(values).filter(([field, value]) => stored[field] !== value);
      if (changed.length > 0) {
        changes.push({ table: 'entities', action: 'update', id: own.id, values: Object.fromEntries(changed) });
      }
    } else if (!taken.has(keyOf(role))) {
      changes.push({
        table: 'entities', action: 'insert', id: randomUUID(),
        // The database would give all of them the same time, and then the billing order is lost.
        values: { ...values, kind: 'character', lane: 'characters', isManual: false, createdAt: new Date(now + changes.length).toISOString() },
      });
    }
  }
  const asked = new Set(casts.map(({ titleId }) => titleId));
  const gone = [...left.values()].filter((card) => asked.has(card.debutTitleId));
  return [...gone.map(({ id }): Change => ({ table: 'entities', action: 'delete', id })), ...changes];
}

/**
 * For every write to a space. A card of the sync that the user edits, describes or connects becomes their note, without the actor
 * and the picture, which they did not write. The sync gets its card back at once, so the note has its face like any other one.
 * An actor that they type says who it is from then on, also on a note that was such a card.
 */
export function keepSynced({ content, castKeys }: Pick<Before, 'content' | 'castKeys'>, changes: readonly Change[]): Change[] {
  const edits = new Map(changes.flatMap(({ table, id, values }) => (table === 'entities' && values?.isManual ? [[id, values] as const] : [])));
  const used = new Set(
    changes.flatMap(({ table, values = {} }) =>
      table === 'entities'
        ? []
        : ['entityId', 'fromEntityId', 'toEntityId', 'linkedEntityIds'].flatMap((field) => (values[field] ?? []) as string | string[]),
    ),
  );
  const claimed = content.entities.filter(({ id }) => content.synced.has(id) && (used.has(id) || edits.has(id)));
  return [
    ...changes,
    ...[...edits].flatMap(([id, { actorName }]): Change[] =>
      actorName ? [{ table: 'entities', action: 'update', id, values: { tmdbPersonId: null, actorProfilePath: null } }] : [],
    ),
    ...claimed.flatMap((card): Change[] => {
      const { kind, lane, name, debutTitleId, debutSeason, debutEpisode, tmdbPersonId, actorName, actorProfilePath } = card;
      return [
        {
          table: 'entities', action: 'update', id: card.id,
          // The number of the person stays: it is what finds the face again when the note gets another name.
          values: { dedupKey: `manual:${card.id}`, isManual: true, actorName: edits.get(card.id)?.actorName ?? null, actorProfilePath: null },
        },
        {
          table: 'entities', action: 'insert', id: randomUUID(),
          values: { dedupKey: castKeys.get(card.id), isManual: false, kind, lane, name, debutTitleId, debutSeason, debutEpisode, tmdbPersonId, actorName, actorProfilePath },
        },
      ];
    }),
  ];
}
