import type { SpaceDetail, SpaceTitle } from '@subtext/shared';
import { HTTPException } from 'hono/http-exception';
import type { Before, Change } from '../db/content.js';
import { fail } from '../http.js';
import { lastSeason } from './episodes.js';
import { storyOrder, type SpaceContent, type Tag } from './spoiler-gate.js';
import type { Credit, TmdbClient } from './tmdb.js';

// How the cast of TMDB becomes characters of a space. Who is taken is decided by billing alone, and only within the season or
// episode where it is known: a choice that looks further ahead ("only guests who come back") would tell what is ahead.
//
// A card that nobody but the sync has written is known by its key. It goes to nobody but the user (services/spoiler-gate.ts,
// mcp/notes.ts), and it is the note of somebody else as soon as that somebody writes one (settleSynced).

const FILM_CAST = 20;
const SEASON_CAST = 20;
const EPISODE_GUESTS = 5;
// Seasons asked for at once: fast enough for a long series, and few enough for the limit of TMDB.
const AT_ONCE = 5;
const MAX_NAME = 80;

type Card = SpaceContent['entities'][number];

const keyOf = ({ regularFrom, personId, name }: Role) => `tmdb:${regularFrom ?? 'guest'}:${personId}:${name}`;

/** Undefined when the key is not of the cast sync. Otherwise the season from which on it is main cast, or null for a guest. */
export function syncedFrom(key: string): number | null | undefined {
  const from = /^tmdb:(guest|\d+):/.exec(key)?.[1];
  return from === undefined ? undefined : from === 'guest' ? null : Number(from);
}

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
    return actor.slice(0, MAX_NAME).trim();
  }
  return /[\p{L}\p{N}]/u.test(name) ? name.slice(0, MAX_NAME).trim() : null;
}

const collator = new Intl.Collator('en', { sensitivity: 'base', ignorePunctuation: true });
/** Without case, accents, spaces and punctuation. A name of nothing but signs is only the same as itself. */
const isSame = (a: string, b: string) => a === b || (/[\p{L}\p{N}]/u.test(a) && collator.compare(a, b) === 0);

/** For two roles of one person: also "Ada" and "Ada Lamb". */
function isSameRole(a: string, b: string): boolean {
  const [short, long] = [a, b].map((name) => name.split(/[^\p{L}\p{N}]+/u).filter(Boolean)).sort((x, y) => x.length - y.length);
  return isSame(a, b) || short!.every((word) => long!.some((other) => isSame(word, other)));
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
  readonly regularFrom: number | null;
}

const isBefore = ([, season, episode]: Tag) => season === 0 && episode === 0;

/** One entry for each role of a person, with the name and place of the earliest. */
function toRoles(space: SpaceDetail, casts: readonly TitleCast[]): Role[] {
  const compare = storyOrder(space);
  const appearances = casts
    .flatMap(({ titleId, tmdbId, appearances: own }) => {
      // The titles as they are now, not as they were when TMDB was asked.
      const title = space.titles.find((other) => other.id === titleId && other.tmdbId === tmdbId);
      // An episode that the space does not know yet waits. "Watched" does not mean that one.
      const isKnown = ({ season, episode }: Appearance) =>
        episode === 0 || (season <= Math.max(1, lastSeason(title!)) && episode >= 1 && episode <= (title!.episodeCounts[String(season)] || Infinity));
      return title ? own.filter(isKnown).map((one) => ({ ...one, at: [titleId, one.season, one.episode] as Tag })) : [];
    })
    // Known before watching is always first: every marker is past it, whatever the order of the titles. The rest stays in billing order.
    .sort((a, b) => Number(isBefore(b.at)) - Number(isBefore(a.at)) || compare(a.at, b.at));

  const roles: Role[] = [];
  for (const { personId, actor, character, profilePath, at, regularFrom } of appearances) {
    const name = roleName({ character, actor })!;
    const index = roles.findIndex((role) => role.personId === personId && isSameRole(role.name, name));
    const known = roles[index];
    if (!known) {
      roles.push({ personId, actor, name, profilePath, at, regularFrom });
    } else if (known.regularFrom === null && known.at[0] === at[0]) {
      roles[index] = { ...known, regularFrom };
    }
  }
  return roles;
}

type Face = Pick<Role, 'personId' | 'actor' | 'name' | 'profilePath'>;
type Written = Pick<Card, 'name' | 'actorName' | 'tmdbPersonId'>;

/**
 * Which card each role belongs to: by name and actor, or else by one of them, and only when nothing else would fit as well.
 * 'unsure': something fits, but not one alone. Not in the map: nobody has written about this one.
 */
function pairUp<R extends Face, C extends Written>(roles: readonly R[], cards: readonly C[]): Map<R, C | 'unsure'> {
  const pairs = new Map<R, C | 'unsure'>();
  const taken = new Set<C>();
  const byName = (role: R, card: C) => isSame(role.name, card.name);
  const byActor = (role: R, card: C) =>
    card.tmdbPersonId === null ? card.actorName !== null && isSame(role.actor, card.actorName) : card.tmdbPersonId === role.personId;

  const match = (fits: (role: R, card: C) => boolean) => {
    const free = cards.filter((card) => !taken.has(card));
    const found = roles.filter((role) => !pairs.has(role)).map((role) => [role, free.filter((card) => fits(role, card))] as const);
    const wanted = new Map<C, number>();
    found.forEach(([, fitting]) => fitting.forEach((card) => wanted.set(card, (wanted.get(card) ?? 0) + 1)));
    for (const [role, fitting] of found) {
      const [card] = fitting;
      if (card && fitting.length === 1 && wanted.get(card) === 1) {
        pairs.set(role, card);
        taken.add(card);
      } else if (card) {
        pairs.set(role, 'unsure');
      }
    }
  };
  match((role, card) => byName(role, card) && byActor(role, card));
  // Two roles for one card are not settled by a weaker sign.
  match((role, card) => byName(role, card) || byActor(role, card));
  for (const role of roles) {
    // Somebody else with the name of a card, which can be a hidden one.
    if (!pairs.has(role) && cards.some((card) => byName(role, card))) {
      pairs.set(role, 'unsure');
    }
  }
  return pairs;
}

const personOf = (role: Face, card: Written) => ({
  tmdbPersonId: role.personId,
  actorProfilePath: role.profilePath,
  actorName: card.actorName ?? role.actor,
});

const updateCard = (id: string, stored: object, values: Readonly<Record<string, unknown>>): Change[] => {
  const changed = Object.entries(values).filter(([field, value]) => (stored as Record<string, unknown>)[field] !== value);
  return changed.length > 0 ? [{ table: 'entities', action: 'update', id, values: Object.fromEntries(changed) }] : [];
};

/**
 * What the sync changes: a note about a character gets the actor and the picture and nothing else, hidden or not, by hand or not.
 * Who has no note gets a card of the sync. Those follow TMDB: what is gone or has a note by now is taken away.
 */
export function planSync({ content, keys }: Before, casts: readonly TitleCast[]): Change[] {
  const roles = toRoles(content.space, casts);
  const characters = content.entities.filter(({ kind }) => kind === 'character');
  const notes = characters.filter(({ id }) => !content.synced.has(id));
  const left = new Set(content.entities.filter(({ id }) => content.synced.has(id)));
  const pairs = pairUp(roles, notes);
  const now = Date.now();
  const gone: string[] = [];
  const changes: Change[] = [];

  for (const role of roles) {
    const note = pairs.get(role);
    const mine = [...left].filter((card) => card.tmdbPersonId === role.personId);
    const own = mine.find((card) => card.name === role.name) ?? mine.find((card) => isSameRole(card.name, role.name));
    if (own) {
      left.delete(own);
    }
    if (note === 'unsure') {
      continue;
    }
    if (note) {
      if (own) gone.push(own.id);
      changes.push(...updateCard(note.id, note, personOf(role, note)));
      continue;
    }
    const [debutTitleId, debutSeason, debutEpisode] = role.at;
    const values = {
      dedupKey: keyOf(role), name: role.name, debutTitleId, debutSeason, debutEpisode,
      tmdbPersonId: role.personId, actorName: role.actor, actorProfilePath: role.profilePath,
    };
    if (own) {
      changes.push(...updateCard(own.id, { ...own, dedupKey: keys.get(own.id) }, values));
    } else {
      changes.push({
        table: 'entities', action: 'insert', id: crypto.randomUUID(),
        // The database would give all of them the same time, and then the billing order is lost.
        values: { ...values, kind: 'character', lane: 'characters', isManual: false, createdAt: new Date(now + changes.length).toISOString() },
      });
    }
  }
  const asked = new Set(casts.map(({ titleId }) => titleId));
  gone.push(...[...left].filter((card) => asked.has(card.debutTitleId)).map(({ id }) => id));
  return [...gone.map((id): Change => ({ table: 'entities', action: 'delete', id })), ...changes];
}

/**
 * For every write to a space, whoever it is from. A card of the cast sync becomes the user's when they write on it or connect
 * it. And when somebody writes a character that such a card is about, the card goes and leaves actor and picture to the note.
 */
export function settleSynced({ content }: Pick<Before, 'content'>, changes: readonly Change[]): Change[] {
  const deleted = new Set(changes.filter(({ action }) => action === 'delete').map(({ id }) => id));
  const synced = new Map(content.entities.filter(({ id }) => content.synced.has(id) && !deleted.has(id)).map((card) => [card.id, card]));
  if (synced.size === 0) {
    return [...changes];
  }

  const used = new Set<string>();
  const written = new Map<string, Card>();
  for (const { table, id, values = {} } of changes) {
    if (table !== 'entities') {
      ['entityId', 'fromEntityId', 'toEntityId', 'linkedEntityIds', 'spotlightEntityIds']
        .flatMap((field) => (values[field] ?? []) as string | string[])
        .forEach((ref) => used.add(ref));
    } else if (synced.has(id)) {
      if (values.isManual) used.add(id);
    } else if (['name', 'actorName', 'kind'].some((field) => field in values)) {
      const nobody = { actorName: null, tmdbPersonId: null };
      const before = written.get(id) ?? content.entities.find((card) => card.id === id) ?? nobody;
      written.set(id, { ...before, ...values, id } as Card);
    }
  }

  const claims = [...synced.keys()].filter((id) => used.has(id));
  const faces = [...synced.values()]
    .filter(({ id }) => !used.has(id))
    .map((card) => ({ id: card.id, name: card.name, actor: card.actorName!, personId: card.tmdbPersonId!, profilePath: card.actorProfilePath }));
  const notes = [...written.values()].filter(
    (card) => card.kind === 'character' && card.tmdbPersonId === null && !String((card as { dedupKey?: string }).dedupKey).startsWith('tmdb:'),
  );
  const pairs = [...pairUp(faces, notes)].flatMap(([face, note]) => (note === 'unsure' ? [] : [{ face, note }]));
  return [
    ...changes,
    ...claims.map((id): Change => ({ table: 'entities', action: 'update', id, values: { dedupKey: `manual:${id}`, isManual: true } })),
    ...pairs.flatMap(({ face, note }): Change[] => [
      { table: 'entities', action: 'delete', id: face.id },
      { table: 'entities', action: 'update', id: note.id, values: personOf(face, note) },
    ]),
  ];
}
