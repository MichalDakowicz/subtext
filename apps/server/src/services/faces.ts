import type { VisibleEntity } from '@subtext/shared';
import type { SpaceContent, Tag } from './spoiler-gate.js';

// A note and the card that the cast sync made for the same character are stored apart, and nothing written to one changes the
// other. They come together here, on every read, and only what can be seen now takes part: a face that comes later cannot show
// on a note of today, a hidden note cannot make a card go away, and when the marker goes back, so does all of it.

const KEY = /^tmdb:(guest|\d+):/;

/** Is this the key of a card that the cast sync made? */
export const isCastKey = (key: string) => KEY.test(key);

/** The season from which on it is main cast, 0 for the first one and a film, or null for a guest. */
export function regularFrom(key: string): number | null {
  const from = KEY.exec(key)?.[1] ?? 'guest';
  return from === 'guest' ? null : Number(from);
}

type Links = Pick<SpaceContent, 'facts' | 'edges' | 'beats' | 'briefings'>;
/** The cards that a note of somebody is on or points to. */
export const linkedCards = ({ facts, edges, beats, briefings }: Links): ReadonlySet<string> =>
  new Set([
    ...facts.map((fact) => fact.entityId),
    ...edges.flatMap((edge) => [edge.fromEntityId, edge.toEntityId]),
    ...beats.flatMap((beat) => beat.linkedEntityIds),
    ...briefings.flatMap((briefing) => briefing.spotlightEntityIds),
  ]);

const collator = new Intl.Collator('en', { sensitivity: 'base', ignorePunctuation: true });
/** Without case, accents, spaces and punctuation. A name of nothing but signs is only the same as itself. */
const isSame = (a: string, b: string) => a === b || (/[\p{L}\p{N}]/u.test(a) && collator.compare(a, b) === 0);

/** For two roles of one person: also "Ada" and "Ada Lamb". */
export function isSameRole(a: string, b: string): boolean {
  const [short, long] = [a, b].map((name) => name.split(/[^\p{L}\p{N}]+/u).filter(Boolean)).sort((x, y) => x.length - y.length);
  return isSame(a, b) || short!.every((word) => long!.some((other) => isSame(word, other)));
}

/** Known before watching comes first: every marker is past it, whatever the order of the titles. */
export const castOrder = (compare: (a: Tag, b: Tag) => number) => {
  const isBefore = ([, season, episode]: Tag) => season === 0 && episode === 0;
  return (a: Tag, b: Tag) => Number(isBefore(b)) - Number(isBefore(a)) || compare(a, b);
};

const tagOf = (card: VisibleEntity): Tag => [card.debutTitleId, card.debutSeason, card.debutEpisode];

/** Undefined: the note does not say who plays it. */
function isPlayedBy(note: VisibleEntity, role: VisibleEntity): boolean | undefined {
  if (note.tmdbPersonId !== null) return note.tmdbPersonId === role.tmdbPersonId;
  return note.actorName === null ? undefined : isSame(note.actorName, role.actorName!);
}

/**
 * The notes with their faces, and the cards of the sync that no note is about. All of them can be seen.
 * A note takes the role with its name and actor, or else the one with its actor, or with its name when it says no actor. Of
 * several it is the one at the place where the user made it a note, or else the earliest one. Two at the same place, or two notes for one role: nobody knows, so nobody gets it.
 */
export function showFaces(
  notes: readonly VisibleEntity[],
  synced: readonly { card: VisibleEntity; isGuest: boolean }[],
  compare: (a: Tag, b: Tag) => number,
): { shown: VisibleEntity[]; guests: string[] } {
  const order = castOrder(compare);
  const roles: { card: VisibleEntity; isGuest: boolean }[] = [];
  for (const { card, isGuest } of [...synced].sort((a, b) => order(tagOf(a.card), tagOf(b.card)))) {
    // Somebody in two titles has a card in each.
    const known = roles.find((role) => role.card.tmdbPersonId === card.tmdbPersonId && isSameRole(role.card.name, card.name));
    if (known) known.isGuest &&= isGuest;
    else roles.push({ card, isGuest });
  }

  const faces = new Map<string, VisibleEntity>();
  const taken = new Set<VisibleEntity>();
  const match = (fits: (note: VisibleEntity, role: VisibleEntity) => boolean) => {
    const wantedBy = new Map<VisibleEntity, string[]>();
    for (const note of notes.filter(({ id, kind }) => kind === 'character' && !faces.has(id))) {
      const fitting = roles.flatMap(({ card }) => (!taken.has(card) && fits(note, card) ? [card] : []));
      // The number of a person is only on a note that was a card of the sync, and that role had its place.
      const own = note.tmdbPersonId === null ? [] : fitting.filter((card) => order(tagOf(card), tagOf(note)) === 0);
      const [first, second] = own.length > 0 ? own : fitting;
      if (first && !(second && order(tagOf(first), tagOf(second)) === 0)) {
        wantedBy.set(first, [...(wantedBy.get(first) ?? []), note.id]);
      }
    }
    for (const [role, ids] of wantedBy) {
      if (ids.length === 1) {
        faces.set(ids[0]!, role);
        taken.add(role);
      }
    }
  };
  match((note, role) => isPlayedBy(note, role) === true && isSame(note.name, role.name));
  match((note, role) => isPlayedBy(note, role) ?? isSame(note.name, role.name));

  const left = roles.filter(({ card }) => !taken.has(card));
  return {
    shown: [
      ...notes.map((note) => {
        const face = faces.get(note.id);
        if (face) {
          return { ...note, tmdbPersonId: face.tmdbPersonId, actorProfilePath: face.actorProfilePath, actorName: note.actorName ?? face.actorName };
        }
        // Alone, the number would tell that a face comes later.
        return note.actorProfilePath ? note : { ...note, tmdbPersonId: null };
      }),
      ...left.map(({ card }) => card),
    ],
    guests: left.filter(({ isGuest }) => isGuest).map(({ card }) => card.id),
  };
}
