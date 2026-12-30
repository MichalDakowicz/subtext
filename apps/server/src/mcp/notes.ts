import { createHash, randomUUID } from 'node:crypto';
import { isVisibleAtProgress, type SpaceDetail } from '@subtext/shared';
import { HTTPException } from 'hono/http-exception';
import { LANE_OF, type Before, type Change } from '../db/content.js';
import { markersOf, storyOrder, type SpaceContent, type Tag, type VisibleSpace } from '../services/spoiler-gate.js';
import { fromPlace, isSamePlace, ItemProblem, titleName, toPlace, type Place } from './places.js';
import type { AddNotes, RemoveNotes } from './schemas.js';

// How notes of a model become changes to a space. The model may write past the progress marker, so it can meet records it
// must not know about. The rule: whatever it sends, a hidden record and none at all lead to the same answer.
// - As a reference (`about`, `from`, `because_of`): refused in the same words, unless the note itself is in the call.
// - The same key again: the hidden record takes what was sent. What was left out does not come back out of it.
//   But a card stays where it is when it was sent for a later place: what it says there would be too early here.
// - Hidden and by hand, or of another title: it stays as it is and gets a key of its own. What was sent becomes a new note,
//   or goes into the one that got such a key before.
// - To remove: "not there" for both.
// A card that only the cast sync made is not there at all: its key fits nothing, and no answer mentions it.
// And what is sent for a later place never changes what can be seen now. Only a card could do that: its key names no episode.

type List = 'entities' | 'facts' | 'edges' | 'beats' | 'briefings';
type Fields = Readonly<Record<string, unknown>>;
type Row = { readonly id: string; readonly isManual: boolean } & Fields;

const TABLE_OF = {
  entities: 'entities',
  facts: 'entity_facts',
  edges: 'edges',
  beats: 'timeline_beats',
  briefings: 'space_briefings',
} as const satisfies Record<List, Change['table']>;

const PLACE_OF = {
  entities: ['debutTitleId', 'debutSeason', 'debutEpisode'],
  facts: ['sourceTitleId', 'sourceSeason', 'sourceEpisode'],
  edges: ['sourceTitleId', 'sourceSeason', 'sourceEpisode'],
  beats: ['titleId', 'season', 'episode'],
  briefings: ['titleId', 'season', 'episode'],
} as const satisfies Record<List, readonly [string, string, string]>;

const placeOf = (list: List, row: Fields): Place => {
  const [titleId, season, episode] = PLACE_OF[list];
  return { titleId: row[titleId] as string, season: row[season] as number, episode: row[episode] as number };
};
const placeFields = (list: List, place: Place): Fields => {
  const [titleId, season, episode] = PLACE_OF[list];
  return { [titleId]: place.titleId, [season]: place.season, [episode]: place.episode };
};

function isEqual(a: unknown, b: unknown): boolean {
  return Array.isArray(a) && Array.isArray(b)
    ? a.length === b.length && a.every((value) => b.includes(value))
    : a === b;
}

/** Where a note waits when its key went to another title. The same each time, so that it is found again. */
const parkedKey = (key: string, titleId: string) =>
  `note-${createHash('sha256').update(`${titleId} ${key}`).digest('hex').slice(0, 8)}-${key.split('-').at(-1)}`;

const tagOf = ({ titleId, season, episode }: Place): Tag => [titleId, season, episode];

function reachedIn(space: SpaceDetail): (place: Place) => boolean {
  const markers = markersOf(space);
  return ({ titleId, season, episode }) =>
    isVisibleAtProgress({ sourceTitleId: titleId, sourceSeason: season, sourceEpisode: episode }, markers);
}

/** The stored records by the key a tool uses, and whether each can be seen. */
function lookup({ content, visible, keys }: Before) {
  const shown = new Set(
    [visible.entities, visible.facts, visible.edges, visible.beats, visible.briefings].flat().map(({ id }) => id),
  );
  const byKey = (rows: readonly { id: string }[]) => new Map(rows.map((row) => [keys.get(row.id)!, row as Row]));
  const stored = {
    entities: byKey(content.entities.filter(({ id }) => !content.synced.has(id))),
    facts: byKey(content.facts),
    edges: byKey(content.edges),
    beats: byKey(content.beats),
  };
  return { shown, stored };
}

type Links = Pick<SpaceContent, 'facts' | 'edges' | 'beats' | 'briefings'>;
/** The cards and beats that something the user wrote by hand points to. */
function usedByHand({ facts, edges, beats, briefings }: Links | VisibleSpace): Set<string | null> {
  const own = <T extends { isManual: boolean }>(rows: readonly T[]) => rows.filter(({ isManual }) => isManual);
  return new Set([
    ...own(facts).map((fact) => fact.entityId),
    ...own(edges).flatMap((edge) => [edge.fromEntityId, edge.toEntityId]),
    ...own(beats).flatMap((beat) => [beat.causeBeatId, ...beat.linkedEntityIds]),
    ...own(briefings).flatMap((briefing) => briefing.spotlightEntityIds),
  ]);
}

/** Cards of the user, or with something of theirs on them, that can be seen now and could not after the changes. */
function lostToUser({ content, visible }: Before, changes: readonly Change[]): string[] {
  const reached = reachedIn(content.space);
  const values = new Map<string, Fields>();
  changes.forEach(({ id, values: own }) => values.set(id, { ...values.get(id), ...own }));
  const deleted = new Set(changes.filter(({ action }) => action === 'delete').map(({ id }) => id));
  const facts = [
    ...content.facts.filter(({ id }) => !deleted.has(id)).map((fact): Fields => ({ ...fact, ...values.get(fact.id) })),
    ...changes.filter(({ table, action }) => table === 'entity_facts' && action === 'insert').map((change) => change.values!),
  ];
  const known = new Set(facts.filter((fact) => reached(placeOf('facts', fact))).map((fact) => fact.entityId));
  const used = usedByHand(visible);
  return content.entities.flatMap((card) => {
    const isTheirs = visible.entities.some(({ id }) => id === card.id) && (card.isManual || used.has(card.id));
    const isSeen = known.has(card.id) || reached(placeOf('entities', { ...card, ...values.get(card.id) }));
    return isTheirs && !isSeen ? [card.id] : [];
  });
}

/** Everything that is wrong with a call. Nothing of it was saved. */
export class NotesRefused extends Error {
  constructor(
    problems: readonly string[],
    /** The notes with a mistake, each as `facts "its-key"`. */
    readonly items: ReadonlySet<string>,
  ) {
    const more = problems.length > 20 ? `\n- and ${problems.length - 20} more` : '';
    super(`Nothing was saved. Correct this and send the whole call again:\n- ${problems.slice(0, 20).join('\n- ')}${more}`);
  }
}

function collectProblems() {
  const problems: string[] = [];
  const items = new Set<string>();
  return {
    /** Undefined when something was wrong with the item. */
    attempt<T>(item: string, work: () => T): T | undefined {
      try {
        return work();
      } catch (error) {
        if (error instanceof ItemProblem || (error instanceof HTTPException && error.status < 500)) {
          problems.push(`${item}: ${error.message}`);
          items.add(item);
          return undefined;
        }
        throw error;
      }
    },
    throwIfAny(): void {
      if (problems.length > 0) {
        throw new NotesRefused(problems, items);
      }
    },
  };
}

export interface Added {
  readonly changes: Change[];
  /** The records the notes went into. */
  readonly ids: readonly string[];
  /** What the user wrote by hand, and can see. It was left alone. */
  readonly kept: readonly string[];
}

export function planAdd(before: Before, notes: AddNotes): Added {
  const { content, visible } = before;
  const { space } = content;
  const { shown, stored } = lookup(before);
  const reached = reachedIn(space);
  const compare = storyOrder(space);
  const now = Date.now();
  const problems = collectProblems();
  const changes: Change[] = [];
  const ids: string[] = [];
  const kept: string[] = [];

  /** The record a note goes into. The key says the episode, so another place is another title, with a record of its own. */
  function find(list: 'facts' | 'edges' | 'beats', key: string, place: Place): Row | undefined {
    const holder = stored[list].get(key);
    if (holder && (shown.has(holder.id) || isSamePlace(placeOf(list, holder), place))) {
      return holder;
    }
    const parked = stored[list].get(parkedKey(key, place.titleId));
    return parked && isSamePlace(placeOf(list, parked), place) ? parked : holder;
  }

  /** Puts one note into its record, or into a new one. Gives back the id. */
  function save(
    list: List,
    name: string,
    row: Row | undefined,
    place: Place,
    required: Fields,
    /** `[value, value when it is empty]`. Undefined: left out. */
    optional: Readonly<Record<string, readonly [unknown, unknown]>>,
    more: { key?: string; surfaces?: boolean } = {},
  ): string {
    const table = TABLE_OF[list];
    const isShown = row !== undefined && shown.has(row.id);
    const comesOut = !isShown && (reached(place) || more.surfaces === true);
    if (row?.isManual && isShown) {
      kept.push(`${list}: ${name}`);
      return row.id;
    }
    if (row?.isManual && !more.key) {
      ids.push(row.id);
      return row.id;
    }
    let target = row;
    if (more.key && list !== 'briefings') {
      const isElsewhere = (other: Row) => list !== 'entities' && !isSamePlace(placeOf(list, other), place);
      if (row && isShown && isElsewhere(row)) {
        throw new ItemProblem(
          `this key belongs to a note of "${titleName(space, placeOf(list, row).titleId)}". Take another key, or remove that note first`,
        );
      }
      for (const old of new Set([stored[list].get(more.key), row])) {
        if (old && (old.isManual || isElsewhere(old))) {
          const parked = parkedKey(more.key, placeOf(list, old).titleId);
          // A model can have sent a parked key back as its own.
          const dedupKey = old.isManual || stored[list].has(parked) ? `manual:${old.id}` : parked;
          changes.push({ table, action: 'update', id: old.id, values: { dedupKey } });
          target = old === row ? undefined : target;
        }
      }
    }

    const fields = { ...placeFields(list, place), ...required };
    if (!target) {
      const id = randomUUID();
      const values = Object.entries(optional).map(([field, [value, empty]]) => [field, value ?? empty]);
      // The database would give all of them the same time, and then their order is chance.
      const createdAt = list === 'briefings' ? {} : { createdAt: new Date(now + changes.length).toISOString() };
      changes.push({
        table, action: 'insert', id,
        values: { ...(more.key ? { dedupKey: more.key } : {}), isManual: false, ...createdAt, ...fields, ...Object.fromEntries(values) },
      });
      ids.push(id);
      return id;
    }

    const storedPlace = placeOf(list, target);
    const keepsLeftOut = isShown ? reached(storedPlace) || isSamePlace(storedPlace, place) : isSamePlace(storedPlace, place) && !comesOut;
    const next: Record<string, unknown> = { ...fields };
    for (const [field, [value, empty]] of Object.entries(optional)) {
      next[field] = value === undefined && keepsLeftOut ? target[field] : (value ?? empty);
    }
    const changed = Object.entries(next).filter(([field, value]) => !isEqual(value, target[field]));
    if (more.key && before.keys.get(target.id) !== more.key) {
      changed.push(['dedupKey', more.key]);
    }
    if (changed.length > 0) {
      changes.push({ table, action: 'update', id: target.id, values: Object.fromEntries(changed) });
    }
    ids.push(target.id);
    return target.id;
  }

  /** Checks place and key of each item. The ones with a mistake are left out, and stop the call in the end. */
  function check<T extends { key: string; title?: string; known_from: string }>(list: List, items: readonly T[]) {
    const seen = new Set<string>();
    return items.flatMap((item) => {
      const place = problems.attempt(`${list} "${item.key}"`, () => {
        if (seen.has(item.key)) {
          throw new ItemProblem('this key is in the call twice');
        }
        seen.add(item.key);
        return toPlace(space, item);
      });
      return place ? [{ ...item, place }] : [];
    });
  }

  const sent = {
    entities: check('entities', notes.entities),
    facts: check('facts', notes.facts),
    edges: check('edges', notes.edges),
    beats: check('beats', notes.beats),
  };

  /** The id behind a key: of a note in this call, or of a record that can be seen. */
  const refer = (list: 'entities' | 'beats', saved: ReadonlyMap<string, string>, key: string): string => {
    const row = stored[list].get(key);
    const id = saved.get(key) ?? (row && shown.has(row.id) ? row.id : undefined);
    if (id === undefined && !notes[list].some((note) => note.key === key)) {
      const what = list === 'entities' ? 'entity' : 'beat';
      throw new ItemProblem(
        `no ${what} "${key}" in this call or among the notes you can read. Put that ${what} into "${list}" of this call too, also if you sent it before`,
      );
    }
    // One in this call with a mistake of its own is reported there.
    return id ?? '';
  };
  /** Links to something hidden stay when the visible ones are replaced. */
  const withHidden = (row: Row | undefined, field: string, sentIds: readonly string[] | undefined) =>
    sentIds && row && shown.has(row.id)
      ? [...new Set([...sentIds, ...(row[field] as string[]).filter((id) => !shown.has(id) && content.entities.some((e) => e.id === id))])]
      : sentIds && [...new Set(sentIds)];

  /** An actor that came from TMDB belongs to the portrait, and both stay only on a card that can be seen. */
  const actorOf = (row: Row | undefined, isShown: boolean, actor: string | null | undefined) => {
    if (isShown) {
      return row!.tmdbPersonId || actor === undefined ? row!.actorName : actor;
    }
    return row?.tmdbPersonId ? (actor ?? null) : actor;
  };

  const entityIds = new Map<string, string>();
  for (const { key, place, kind, name, subtitle, actor, department } of sent.entities) {
    const row = stored.entities.get(key);
    const debut = row && placeOf('entities', row);
    const isShown = row !== undefined && shown.has(row.id);
    // The fact would bring the card out with the name it only has later. Only what was sent counts, and in every case:
    // an answer that depends on the stored card would tell where that one is.
    const early = sent.facts.find(
      (fact) => fact.about === key && fact.place.titleId === place.titleId && compare(tagOf(place), tagOf(fact.place)) > 0,
    );
    if (early) {
      problems.attempt(`entities "${key}"`, () => {
        throw new ItemProblem(
          `the fact "${early.key}" is known before this card is, and would show its name too early. Give the card the known_from of its first fact, with the name and texts that fit there, and put what is known later into a fact of its own`,
        );
      });
      continue;
    }
    // Its texts show from its start on. When all that was sent about it is later, they are most likely from there too.
    const own = sent.facts.filter((fact) => fact.about === key && fact.place.titleId === place.titleId);
    const isNamedAtStart = [
      ...sent.edges.filter(({ from, to }) => from === key || to === key),
      ...sent.beats.filter(({ involves }) => involves?.includes(key)),
    ].some((note) => note.place.titleId === place.titleId && compare(tagOf(note.place), tagOf(place)) <= 0);
    if (!isShown && (subtitle || department) && own.length > 0 && !isNamedAtStart && own.every((fact) => compare(tagOf(fact.place), tagOf(place)) > 0)) {
      problems.attempt(`entities "${key}"`, () => {
        throw new ItemProblem(
          'its subtitle and department would show before anything you sent about it is known. Give the card the known_from of its first fact, or add a fact about what is known of it at its start',
        );
      });
      continue;
    }
    const surfaces = sent.facts.some((fact) => fact.about === key && reached(fact.place));
    // Its texts have no episode, so they would show at once. The same without them: a silent "saved" would hide that it did not move.
    if (isShown && !row.isManual && !reached(place)) {
      problems.attempt(`entities "${key}"`, () => {
        throw new ItemProblem(
          'the user can see this card already, so nothing you send for a later point can change it. Leave it out of the call: facts and edges can use its key, and what is new at that point belongs in one of them, with that known_from. If the whole card is shown too early, remove it first',
        );
      });
      continue;
    }
    // The same for a fact from a call before. That one is not mentioned: the card just stays where it is.
    const hasEarlierFact = content.facts.some(
      (fact) => fact.entityId === row?.id && fact.sourceTitleId === place.titleId && compare(tagOf(place), tagOf(placeOf('facts', fact as unknown as Fields))) > 0,
    );
    const isLater =
      debut && !row.isManual && !reached(debut) && !reached(place) && (compare(tagOf(place), tagOf(debut)) > 0 || hasEarlierFact);
    if (isLater && !surfaces) {
      entityIds.set(key, row.id);
      ids.push(row.id);
      continue;
    }
    // Known only through another title, and sent back as it was shown: its real debut stays.
    const card = visible.entities.find(({ id }) => id === row?.id);
    const isAsShown = card && isSamePlace(place, placeOf('entities', card as unknown as Fields)) && !subtitle && !department;
    const staysThere = isLater || (isAsShown && !reached(debut!));
    entityIds.set(
      key,
      save(
        'entities', key, row, staysThere ? debut! : place,
        {
          kind, lane: LANE_OF[kind], name,
          // The person belongs to the hidden card, not to what was sent.
          ...(row?.tmdbPersonId && !isShown && !row.isManual ? { tmdbPersonId: null, actorProfilePath: null } : {}),
        },
        {
          subtitle: [staysThere ? undefined : subtitle, null],
          department: [staysThere ? undefined : department, null],
          actorName: [actorOf(row, isShown, actor), null],
        },
        { key, surfaces },
      ),
    );
  }

  for (const { key, place, about, layer, content: text, confidence, source_url, source_label, timestamp } of sent.facts) {
    problems.attempt(`facts "${key}"`, () =>
      save(
        'facts', key, find('facts', key, place), place,
        { entityId: refer('entities', entityIds, about), layer, content: text, confidence },
        { sourceUrl: [source_url, null], sourceLabel: [source_label, null], sourceTimestamp: [timestamp, null] },
        { key },
      ),
    );
  }

  for (const { key, place, from, to, label, explanation, confidence, source_url } of sent.edges) {
    problems.attempt(`edges "${key}"`, () => {
      if (from === to) {
        throw new ItemProblem('"from" and "to" are the same entity');
      }
      const ends = { fromEntityId: refer('entities', entityIds, from), toEntityId: refer('entities', entityIds, to) };
      save(
        'edges', key, find('edges', key, place), place,
        { ...ends, label, confidence },
        { explanation: [explanation, null], sourceUrl: [source_url, null] },
        { key },
      );
    });
  }

  // Episode order unless the model says otherwise: 1003.02 is the second beat of S1E3. Specials come last.
  const lastPosition = new Map<number, number>();
  const nextPosition = ({ titleId, season, episode }: Place) => {
    const isSpecial = season === 0 && episode > 0;
    const start = space.titles.findIndex(({ id }) => id === titleId) * 1e8 + (isSpecial ? 9999 : season) * 1000 + episode;
    // Only visible ones count: a number after a hidden one would tell that it is there.
    const taken = visible.beats.map((beat) => beat.chronologyIndex).filter((index) => index >= start && index < start + 1);
    const next = Math.round((lastPosition.get(start) ?? Math.max(start, ...taken)) * 100 + 1) / 100;
    lastPosition.set(start, next);
    return next;
  };
  const beatIds = new Map<string, string>();
  for (const { key, place, name, summary, subtext, involves, because_of, story_position, confidence, source_url } of sent.beats) {
    problems.attempt(`beats "${key}"`, () => {
      const row = find('beats', key, place);
      const linked = involves?.map((entity) => refer('entities', entityIds, entity));
      const id = save(
        'beats', key, row, place,
        { title: name, summary, confidence },
        {
          subtext: [subtext, null],
          linkedEntityIds: [withHidden(row, 'linkedEntityIds', linked), []],
          chronologyIndex: [story_position, nextPosition(place)],
          sourceUrl: [source_url, null],
          // With a key it is set below, when every beat of the call has an id.
          ...(because_of == null ? { causeBeatId: [because_of, null] } : {}),
        },
        { key },
      );
      beatIds.set(key, id);
    });
  }
  for (const { key, because_of } of sent.beats) {
    const id = beatIds.get(key);
    if (because_of == null || id === undefined || kept.includes(`beats: ${key}`)) {
      continue;
    }
    problems.attempt(`beats "${key}"`, () => {
      if (because_of === key) {
        throw new ItemProblem('it cannot be because of itself');
      }
      const causeBeatId = refer('beats', beatIds, because_of);
      const row = content.beats.find((beat) => beat.id === id);
      if (row?.causeBeatId !== causeBeatId && !row?.isManual) {
        changes.push({ table: 'timeline_beats', action: 'update', id, values: { causeBeatId } });
      }
    });
  }

  const briefed = new Set<string>();
  for (const briefing of notes.briefings) {
    const { mode, summary, watch_order, who_to_watch, source_url } = briefing;
    const name = briefingName(briefing);
    problems.attempt(`briefings "${name}"`, () => {
      const place = toPlace(space, briefing);
      const at = `${mode} ${Object.values(place).join(' ')}`;
      if (briefed.has(at)) {
        throw new ItemProblem('this point and mode is in the call twice');
      }
      briefed.add(at);
      const row = content.briefings.find((other) => other.mode === mode && isSamePlace(other, place)) as Row | undefined;
      const spotlight = who_to_watch?.map((entity) => refer('entities', entityIds, entity));
      save(
        'briefings', name, row, place,
        { mode, summary },
        {
          watchOrderNotes: [watch_order, null],
          spotlightEntityIds: [withHidden(row, 'spotlightEntityIds', spotlight), []],
          sourceUrl: [source_url, null],
        },
      );
    });
  }

  for (const id of lostToUser(before, changes)) {
    problems.attempt(`entities "${before.keys.get(id)}"`, () => {
      throw new ItemProblem('the user wrote something on this card or connected it, and would not see that any more. Leave the card and its facts where the user can see them');
    });
  }
  problems.throwIfAny();
  return { changes, ids, kept };
}

const briefingName = ({ mode, title, known_from }: { mode: string; title?: string; known_from: string }) =>
  [mode, title, known_from].filter(Boolean).join(' ');

export interface Removed {
  readonly changes: Change[];
  readonly removed: number;
  readonly kept: readonly string[];
  /** Something hidden and by hand points to one that was asked for, so that one stayed. Which one is not said. */
  readonly keptForHidden: boolean;
  readonly notThere: readonly string[];
  /** Something hidden pointed to what is gone now. */
  readonly hiddenLostLink: boolean;
}

export function planRemove(before: Before, request: RemoveNotes): Removed {
  const { content, visible } = before;
  const { shown, stored } = lookup(before);
  const reached = reachedIn(content.space);
  const compare = storyOrder(content.space);
  const [used, usedByHidden] = [usedByHand(visible), usedByHand(content)];
  const problems = collectProblems();
  const changes: Change[] = [];
  const kept: string[] = [];
  const notThere: string[] = [];
  let removed = 0;
  let keptForHidden = false;

  function remove(list: List, name: string, row: Row | undefined, work: (row: Row) => boolean = () => false): void {
    if (!row || !shown.has(row.id)) {
      notThere.push(`${list}: ${name}`);
    } else if (row.isManual || used.has(row.id)) {
      kept.push(`${list}: ${name}`);
    } else if (usedByHidden.has(row.id)) {
      keptForHidden = true;
    } else if (!work(row)) {
      changes.push({ table: TABLE_OF[list], action: 'delete', id: row.id });
      removed++;
    }
  }

  /** True when it was dealt with here: something on the card must stay, so the card has to stay too. */
  function removeCard({ id }: Row): boolean {
    const touches = (edge: { fromEntityId: string; toEntityId: string }) => [edge.fromEntityId, edge.toEntityId].includes(id);
    const seen = {
      facts: visible.facts.filter((fact) => fact.entityId === id),
      edges: visible.edges.filter(touches),
    };
    // What is still hidden on it is not lost, and not mentioned: the card goes until the first of that is reached.
    const debutOf = (entityId: string) => placeOf('entities', content.entities.find((entity) => entity.id === entityId)! as unknown as Fields);
    const [later] = [
      debutOf(id),
      ...content.facts.filter((fact) => fact.entityId === id).map((fact) => placeOf('facts', fact as unknown as Fields)),
      ...content.edges.filter(touches).flatMap((edge) => [placeOf('edges', edge as unknown as Fields), debutOf(edge.fromEntityId), debutOf(edge.toEntityId)]),
    ]
      .filter((place) => !reached(place))
      .sort((a, b) => compare(tagOf(a), tagOf(b)));
    if (!later) {
      return false;
    }
    for (const list of ['facts', 'edges'] as const) {
      changes.push(...seen[list].map((row): Change => ({ table: TABLE_OF[list], action: 'delete', id: row.id })));
    }
    if (reached(debutOf(id))) {
      changes.push({ table: 'entities', action: 'update', id, values: placeFields('entities', later) });
    }
    removed++;
    return true;
  }

  /** True when it was all that shows a card the user needs. */
  function isLastSign(name: string, { id }: Row): boolean {
    const isLast = lostToUser(before, [...changes, { table: 'entity_facts', action: 'delete', id }]).length > 0;
    if (isLast) {
      kept.push(`facts: ${name}`);
    }
    return isLast;
  }

  new Set(request.facts).forEach((key) => remove('facts', key, stored.facts.get(key), (row) => isLastSign(key, row)));
  for (const list of ['edges', 'beats'] as const) {
    new Set(request[list]).forEach((key) => remove(list, key, stored[list].get(key)));
  }
  new Set(request.entities).forEach((key) => remove('entities', key, stored.entities.get(key), removeCard));
  for (const briefing of request.briefings) {
    const name = briefingName(briefing);
    problems.attempt(`briefings "${name}"`, () => {
      const place = toPlace(content.space, briefing);
      const row = content.briefings.find((other) => other.mode === briefing.mode && isSamePlace(other, place));
      remove('briefings', name, row as Row | undefined);
    });
  }

  problems.throwIfAny();
  const gone = new Set<string | null>(changes.filter(({ action }) => action === 'delete').map(({ id }) => id));
  const hiddenLostLink =
    content.beats.some((beat) => !shown.has(beat.id) && [beat.causeBeatId, ...beat.linkedEntityIds].some((id) => gone.has(id))) ||
    content.briefings.some((briefing) => !shown.has(briefing.id) && briefing.spotlightEntityIds.some((id) => gone.has(id)));
  return { changes, removed, kept, keptForHidden, notThere, hiddenLostLink };
}

/** Large enough for most spaces in two or three pages, small enough for the answer limits of the clients. */
const PAGE_LENGTH = 24_000;

/** What can be seen, in the form in which add_notes takes it. Never anything that came from TMDB. */
export function readPage(space: SpaceDetail, visible: VisibleSpace, keys: ReadonlyMap<string, string>, page: number) {
  const key = (id: string) => keys.get(id)!;
  const by = ({ isManual }: { isManual: boolean }) => (isManual ? { by_user: true } : {});
  const at = (list: List, row: object) => fromPlace(space, placeOf(list, row as Fields));
  const items: [List, Fields][] = [
    ...visible.entities.map((e): [List, Fields] => ['entities', {
      key: key(e.id), kind: e.kind, name: e.name, subtitle: e.subtitle,
      actor: e.tmdbPersonId === null ? e.actorName : null, department: e.department, ...at('entities', e), ...by(e),
    }]),
    ...visible.entities.flatMap((e) => e.facts).map((f): [List, Fields] => ['facts', {
      key: key(f.id), about: key(f.entityId), layer: f.layer, content: f.content, ...at('facts', f), confidence: f.confidence,
      source_url: f.sourceUrl, source_label: f.sourceLabel, timestamp: f.sourceTimestamp, ...by(f),
    }]),
    ...visible.edges.map((e): [List, Fields] => ['edges', {
      key: key(e.id), from: key(e.fromEntityId), to: key(e.toEntityId), label: e.label, explanation: e.explanation,
      ...at('edges', e), confidence: e.confidence, source_url: e.sourceUrl, ...by(e),
    }]),
    ...visible.beats.map((b): [List, Fields] => ['beats', {
      key: key(b.id), name: b.title, summary: b.summary, subtext: b.subtext, involves: b.linkedEntityIds.map(key),
      because_of: b.causeBeatId && key(b.causeBeatId), story_position: b.chronologyIndex, ...at('beats', b),
      confidence: b.confidence, source_url: b.sourceUrl, ...by(b),
    }]),
    ...visible.briefings.map((b): [List, Fields] => ['briefings', {
      mode: b.mode, ...at('briefings', b), summary: b.summary, watch_order: b.watchOrderNotes,
      who_to_watch: b.spotlightEntityIds.map(key), source_url: b.sourceUrl, ...by(b),
    }]),
  ];

  const pages: Partial<Record<List, Fields[]>>[] = [{}];
  let length = 0;
  for (const [list, item] of items) {
    const filled = Object.fromEntries(Object.entries(item).filter(([, value]) => value !== null));
    const size = JSON.stringify(filled).length;
    if (length > 0 && length + size > PAGE_LENGTH) {
      pages.push({});
      length = 0;
    }
    length += size;
    (pages.at(-1)![list] ??= []).push(filled);
  }
  if (page > pages.length) {
    throw new ItemProblem(`There are only ${pages.length} pages.`);
  }
  return { page, pages: pages.length, ...pages[page - 1] };
}

/** How many notes there are for each episode: those that can be read, and those that wait. */
export function coverage(space: SpaceDetail, visible: VisibleSpace) {
  const lists: List[] = ['entities', 'facts', 'edges', 'beats', 'briefings'];
  const places = lists.flatMap((list) => visible[list].map((row) => placeOf(list, row as unknown as Fields)));
  const count = (counts: Record<string, number>, place: Place, number: number) => {
    const { known_from } = fromPlace(space, place);
    counts[known_from] = (counts[known_from] ?? 0) + number;
  };
  return (titleId: string) => {
    const [readable, hidden]: Record<string, number>[] = [{}, {}];
    places.filter((place) => place.titleId === titleId).forEach((place) => count(readable!, place, 1));
    visible.lockedEpisodes.filter((place) => place.titleId === titleId).forEach((place) => count(hidden!, place, place.count));
    return { notes: readable, hidden_notes: hidden };
  };
}
