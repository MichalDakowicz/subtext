import { randomUUID } from 'node:crypto';
import { compareNumericCoords, type ResearchPoint, type SpaceMode, type SpaceTitle } from '@subtext/shared';
import type { Before, Change } from '../../db/content.js';
import { NotesRefused, planAdd } from '../../mcp/notes.js';
import { fromPlace, keyAt, tagOfKey } from '../../mcp/places.js';
import { AddNotesSchema, type AddNotes } from '../../mcp/schemas.js';
import type { AiSource } from '../ai/index.js';
import type { SourceText } from '../sources/index.js';
import { gateSpace, storyOrder, type Tag } from '../spoiler-gate.js';
import { reachedAtLeast, seenAt } from './plan.js';
import type { Answer } from './question.js';

// From the answer of the AI to changes of the space. The writing itself, with its checks, is the one of MCP (`planAdd`).
// Before that the rules that only hold here. This run was given texts of its own episodes and nothing else, so:
// - A note for any other episode is a guess or a leak. It is thrown away, not stored for later.
// - What happens on screen needs one of those texts, not from a later episode than the note. "Confirmed" needs it too.
// - A card nobody says anything about goes as well: its name alone would tell that there is such a person.
// - It only adds. What is there stays as it was written, also when the AI hits the key of a card it was not shown.
// One bad note does not cost the user the others, which they have paid for.

export interface Batch {
  readonly title: SpaceTitle;
  readonly mode: SpaceMode;
  readonly points: readonly ResearchPoint[];
  readonly texts: readonly SourceText[];
}

type Notes = Omit<AddNotes, 'space_id'>;
const LISTS = ['entities', 'facts', 'edges', 'beats', 'briefings'] as const;
/** What `AddNotesSchema` takes of one kind. */
const MAX_NOTES = 60;

const slug = (text: string, max: number) =>
  text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, max)
    .replace(/^-+|-+$/g, '');

const sizeOf = (notes: Notes) => LISTS.reduce((sum, list) => sum + notes[list].length, 0);

const without = (notes: Notes, isWrong: (list: (typeof LISTS)[number], index: number) => boolean) =>
  Object.fromEntries(LISTS.map((list) => [list, notes[list].filter((_, index) => !isWrong(list, index))])) as unknown as Notes;

/** Google hands out addresses of its own, and the site as the title. */
const GOOGLE_REDIRECT = 'vertexaisearch.cloud.google.com';

/** The name of a page can tell how it all ends, and it would stand next to the note. So only the site. */
function siteOf({ url, title }: AiSource): string {
  const { hostname } = new URL(url);
  return hostname === GOOGLE_REDIRECT && /^[\w-]+(\.[\w-]+)+$/.test(title) ? title.slice(0, 150) : hostname.replace(/^www\./, '');
}

/** "Walt" and "Walter White", but not "Skyler White" and "Walter White". */
function canBeOne(a: string, b: string): boolean {
  const words = (name: string): string[] => name.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const [short, long] = words(a).length > words(b).length ? [words(b), words(a)] : [words(a), words(b)];
  const isIn = (word: string) => long.some((other) => other === word || (word.length > 2 && other.startsWith(word)));
  return short.length > 0 && short.every(isIn);
}

export interface Planned {
  readonly changes: Change[];
  readonly added: number;
  /** Thrown away. */
  readonly refused: number;
  /** Left out because it is there already. */
  readonly known: number;
}

export function planNotes(before: Before, answer: Answer, sources: readonly AiSource[], batch: Batch): Planned {
  const { title, mode, points, texts } = batch;
  // The user may have gone back meanwhile. The notes are planned as if not, and what is past the marker now is hidden.
  const space = reachedAtLeast(before.content.space, title, points.at(-1)!);
  const content = { ...before.content, space };
  const seen: Before = { ...before, content, visible: gateSpace(content) };
  const { visible } = seen;
  const keyOf = (id: string) => before.keys.get(id)!;
  const wordOf = ({ season, episode }: ResearchPoint) => fromPlace(space, { titleId: title.id, season, episode }).known_from;
  const coord = ({ season, episode }: ResearchPoint) => [season, episode] as const;

  // ---- The keys that are there
  // What the AI was shown. It can guess the key of a card that is only known later, and must not get to use that one.
  const shown = gateSpace({ ...content, space: seenAt(space, title, points.at(-1)!) });
  const cards = new Map(shown.entities.map((card) => [keyOf(card.id), card]));
  const visibleCards = new Map(visible.entities.map((card) => [keyOf(card.id), card]));
  const takenKeys = new Set(content.entities.map(({ id }) => keyOf(id)));
  // An edge waits for both its ends, so one of these episodes can still be hidden.
  const hiddenEdges = new Set(content.edges.filter(({ id }) => !visible.edges.some((edge) => edge.id === id)).map(({ id }) => keyOf(id)));
  const beatKeys = new Set(shown.beats.map(({ id }) => keyOf(id)));
  const ofTitle = {
    facts: new Set(visible.facts.filter((fact) => fact.sourceTitleId === title.id).map(({ id }) => keyOf(id))),
    edges: new Set(visible.edges.filter((edge) => edge.sourceTitleId === title.id).map(({ id }) => keyOf(id))),
    beats: new Set(visible.beats.filter((beat) => beat.titleId === title.id).map(({ id }) => keyOf(id))),
  };
  /** The keys of new cards that belong to another one already. */
  const renamed = new Map<string, string>();
  const cardKey = (key: string) => {
    const own = cards.has(key) ? key : slug(key, 60);
    return renamed.get(own) ?? own;
  };
  // Two films both have a "-film": the name of the title keeps their notes apart. Not every name has letters for a key.
  const nameOf = (other: SpaceTitle) => [slug(other.title, 16), other.releaseYear].filter(Boolean).join('-');
  const isAlone = slug(title.title, 16) !== '' && space.titles.filter((other) => nameOf(other) === nameOf(title)).length === 1;
  const prefix = space.titles.length > 1 ? (isAlone ? nameOf(title) : `${nameOf(title)}-${title.id.slice(0, 8)}`.replace(/^-/, '')) : '';
  const noteKey = (list: keyof typeof ofTitle, key: string, known_from: string) => {
    if (ofTitle[list].has(key)) return key;
    const at = (name: string) => keyAt([prefix, name].filter(Boolean).join('-'), known_from);
    const own = at(slug(key, 55));
    return list === 'edges' && hiddenEdges.has(own) ? at(`${slug(key, 24)}-${randomUUID().slice(0, 8)}`) : own;
  };

  // ---- Which notes count
  const pointOf = new Map(points.map((point) => [tagOfKey(wordOf(point)), point]));
  /** Null: the note is thrown away. `given` is the text it rests on. */
  function check(note: { known_from: string; text?: number }) {
    const point = pointOf.get(tagOfKey(note.known_from.trim()));
    const given = note.text ? texts[note.text - 1] : undefined;
    const isTooLate = point && given && compareNumericCoords(coord(given), coord(point)) > 0;
    return point && !isTooLate ? { at: { title: title.id, known_from: wordOf(point) }, given } : null;
  }
  type Rest = Pick<Answer['facts'][number], 'confidence' | 'sources'>;
  function sourceOf(note: Rest, given: SourceText | undefined) {
    const page = sources.find(({ number, url }) => note.sources.includes(number) && url.length <= 2000);
    if (given && (note.confidence === 'confirmed' || !page)) {
      return { confidence: note.confidence, source_url: given.url, source_label: `${given.source}, ${wordOf(given)}` };
    }
    return { confidence: 'interpretation' as const, source_url: page?.url ?? null, source_label: page ? siteOf(page) : null };
  }

  // The AI made this key up without knowing that there is such a card. Either it is the same person, whose card then stays as
  // it is, or somebody else, who gets a card. One that is still hidden is never touched, and nothing says that it is there.
  for (const { key, name, known_from } of answer.entities) {
    const own = cardKey(key);
    if (!takenKeys.has(own) || cards.has(own) || !check({ known_from })) continue;
    const card = visibleCards.get(own);
    if (card && canBeOne(card.name, name)) {
      cards.set(own, card);
    } else {
      const other = keyAt(own, known_from);
      renamed.set(own, takenKeys.has(other) ? `${own.slice(0, 50)}-${randomUUID().slice(0, 8)}` : other);
    }
  }

  const beatKey = new Map<string, string>();
  const sent: Notes = {
    entities: answer.entities.flatMap(({ key, known_from, ...card }) => {
      const checked = check({ known_from });
      return checked ? [{ ...card, key: cardKey(key), ...checked.at }] : [];
    }),
    facts: answer.facts.flatMap(({ key, about, layer, content: text, ...note }) => {
      const checked = check(note);
      if (!checked || (layer !== 'subtext' && !checked.given)) return [];
      const { at, given } = checked;
      return [{ key: noteKey('facts', key, at.known_from), about: cardKey(about), layer, content: text, ...at, ...sourceOf(note, given) }];
    }),
    edges: answer.edges.flatMap(({ key, from, to, label, explanation, ...note }) => {
      const checked = check(note);
      if (!checked) return [];
      const { at, given } = checked;
      const { source_label: _label, ...source } = sourceOf(note, given);
      // How two people stand to each other is never only an idea of the AI.
      if (!source.source_url) return [];
      return [{ key: noteKey('edges', key, at.known_from), from: cardKey(from), to: cardKey(to), label, explanation, ...at, ...source }];
    }),
    beats: answer.beats.flatMap(({ key, name, summary, subtext, involves, because_of, ...note }) => {
      const checked = check(note);
      if (!checked?.given) return [];
      const { at, given } = checked;
      const { source_label: _label, ...source } = sourceOf(note, given);
      const own = noteKey('beats', key, at.known_from);
      beatKey.set(key, own);
      return [{ key: own, name, summary, subtext, involves: involves.map(cardKey), because_of, ...at, ...source }];
    }),
    briefings: [
      {
        mode, title: title.id, known_from: wordOf(points.at(-1)!),
        summary: answer.briefing.summary, who_to_watch: answer.briefing.who_to_watch.map(cardKey),
      },
    ],
  };
  const total = LISTS.slice(0, 4).reduce((sum, list) => sum + answer[list as 'facts'].length, 1);

  // ---- What is there already
  const compare = storyOrder(space);
  const tagAt = (known_from: string): Tag => [title.id, ...coord(pointOf.get(tagOfKey(known_from))!)];
  const isKnown = (list: (typeof LISTS)[number], index: number): boolean => {
    if (list === 'briefings') {
      const [season, episode] = coord(points.at(-1)!);
      return visible.briefings.some(
        (other) => other.mode === mode && other.titleId === title.id && other.season === season && other.episode === episode,
      );
    }
    const { key } = sent[list][index]!;
    return list === 'entities' ? cards.has(key) : ofTitle[list].has(key);
  };
  let notes = without(sent, isKnown);
  const known = sizeOf(sent) - sizeOf(notes);

  // ---- One key is one note
  const taken = new Set<string>();
  notes = without(notes, (list, index) => {
    const key = `${list} ${list === 'briefings' ? '' : notes[list][index]!.key}`;
    return index >= MAX_NOTES || taken.has(key) || !taken.add(key);
  });

  /** What points to a note that is not there loses that link. A new card without a fact goes. */
  const settle = (): Notes => {
    /** Where the name on a card is known from. */
    const starts = new Map([...cards].map(([key, card]) => [key, [card.debutTitleId, card.debutSeason, card.debutEpisode] as Tag]));
    notes.entities.forEach((card) => starts.set(card.key, tagAt(card.known_from)));
    // A fact brings its card out, so it cannot be earlier than that name.
    const facts = notes.facts.filter(({ about, known_from }) => {
      const start = starts.get(about);
      return start && compare(start, tagAt(known_from)) <= 0;
    });
    // And a new card starts at its first fact: until then nothing given says what stands on it.
    const entities = notes.entities.flatMap((card) => {
      const [first] = facts
        .filter((fact) => fact.about === card.key)
        .map((fact) => fact.known_from)
        .sort((a, b) => compare(tagAt(a), tagAt(b)));
      return first ? [{ ...card, known_from: first }] : [];
    });
    const isCard = (key: string) => cards.has(key) || entities.some((card) => card.key === key);
    const isBeat = (key: string) => beatKeys.has(key) || notes.beats.some((beat) => beat.key === key);
    return {
      entities,
      facts,
      edges: notes.edges.filter((edge) => isCard(edge.from) && isCard(edge.to)),
      beats: notes.beats.map(({ involves = [], because_of, ...beat }) => {
        const cause = because_of && (beatKey.get(because_of) ?? because_of);
        return { ...beat, involves: involves.filter(isCard).slice(0, 30), because_of: cause && cause !== beat.key && isBeat(cause) ? cause : null };
      }),
      briefings: notes.briefings.map(({ who_to_watch = [], ...briefing }) => ({
        ...briefing, who_to_watch: [...new Set(who_to_watch)].filter(isCard).slice(0, 12),
      })),
    };
  };

  for (;;) {
    notes = settle();
    const size = sizeOf(notes);
    // Whoever wrote only what does not count here did not keep to the rules in the briefing either.
    if (known === 0 && total > 1 && size === notes.briefings.length) {
      return { changes: [], added: 0, refused: total, known: 0 };
    }
    const parsed = AddNotesSchema.safeParse({ space_id: space.id, ...notes });
    if (!parsed.success) {
      const wrong = new Set(parsed.error.issues.map(({ path }) => path.slice(0, 2).join(' ')));
      notes = without(notes, (list, index) => wrong.has(`${list} ${index}`));
    } else {
      try {
        const { changes, ids } = planAdd(seen, parsed.data);
        return { changes, added: ids.length, refused: total - known - ids.length, known };
      } catch (error) {
        if (!(error instanceof NotesRefused)) throw error;
        const { items } = error;
        notes = without(notes, (list, index) =>
          list === 'briefings' ? [...items].some((item) => item.startsWith('briefings ')) : items.has(`${list} "${notes[list][index]!.key}"`),
        );
      }
      if (sizeOf(notes) === size) {
        throw new Error('notes were refused for something that is not in them');
      }
    }
  }
}
