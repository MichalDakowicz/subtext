import type { AskSource, SpaceDetail } from '@subtext/shared';
import { readPage } from '../../mcp/notes.js';
import type { VisibleSpace } from '../spoiler-gate.js';

// What a question may be answered from: the notes behind the gate, in the form of MCP, so without anything from TMDB.

/** Characters, about 20,000 tokens. A season with 30 cards has about 30,000 characters. */
const MAX_NOTES = 80_000;

const LISTS = ['entities', 'facts', 'edges', 'beats', 'briefings'] as const;
type List = (typeof LISTS)[number];
export type Note = Readonly<Record<string, unknown>> & { readonly key: string };
type Notes = Readonly<Record<List, readonly Note[]>>;

/** There is at most one in a question, and as the only kind of note it has no key of its own. */
const BRIEFING_KEY = 'briefing';

interface Seen {
  readonly space: SpaceDetail;
  readonly visible: VisibleSpace;
  readonly keys: ReadonlyMap<string, string>;
}

const latestBriefing = ({ space, visible }: Seen) => visible.briefings.filter(({ mode }) => mode === space.mode).slice(-1);

/** Of the briefings only the latest of the mode the user is in. */
export function readNotes(seen: Seen, briefings: VisibleSpace['briefings'] = latestBriefing(seen)): Notes {
  const { space, keys } = seen;
  const visible = { ...seen.visible, briefings };
  const first = readPage(space, visible, keys, 1);
  const pages = [first, ...Array.from({ length: first.pages - 1 }, (_, index) => readPage(space, visible, keys, index + 2))];
  const notesOf = (list: List) =>
    pages
      .flatMap((page) => page[list] ?? [])
      // The rest of an address can tell how it ends, and a gap in the story positions that something is hidden there.
      .map(({ source_url: _address, story_position: _position, ...note }): Note => ({ key: BRIEFING_KEY, ...note }));
  return {
    entities: notesOf('entities'),
    facts: notesOf('facts'),
    edges: notesOf('edges'),
    beats: notesOf('beats'),
    briefings: notesOf('briefings'),
  };
}

export const allOf = (notes: Notes): Note[] => LISTS.flatMap((list) => notes[list]);
const sizeOf = (note: Note) => JSON.stringify(note).length;

const wordsOf = (text: string) =>
  new Set(text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean));

/** Also with another ending: "Jessica's", "disobeys". */
const isSameWord = (a: string, b: string) => a === b || (Math.min(a.length, b.length) >= 4 && (a.startsWith(b) || b.startsWith(a)));

const cardKeysOf = ({ about, from, to, involves, who_to_watch }: Note) =>
  [about, from, to, involves, who_to_watch].flat().filter((key): key is string => typeof key === 'string');

/**
 * All notes when they fit. Otherwise those with the words of the question, first of all in the name of a card or about the
 * card that is asked about, each with its cards. A word counts more the fewer notes have it. What is left goes to the latest.
 */
export function chooseNotes(notes: Notes, question: string, about: string | undefined, max = MAX_NOTES): Notes {
  const all = allOf(notes);
  if (all.reduce((sum, note) => sum + sizeOf(note), 0) <= max) {
    return notes;
  }
  const asked = [...wordsOf(question)];
  const cards = new Map(notes.entities.map((card) => [card.key, card]));
  const cardsOf = (note: Note) => cardKeysOf(note).flatMap((key) => cards.get(key) ?? []);
  const found = new Map(all.map((note) => {
    const words = [...wordsOf(Object.values(note).flat().join(' '))];
    return [note, asked.filter((word) => words.some((other) => isSameWord(word, other)))];
  }));
  const weights = new Map(asked.map((word) => {
    const count = [...found.values()].filter((words) => words.includes(word)).length;
    return [word, Math.log(all.length / Math.max(1, count))];
  }));
  const weigh = (words: readonly string[]) => words.reduce((sum, word) => sum + weights.get(word)!, 0);
  const named = new Map(notes.entities.map((card) => {
    const words = [...wordsOf(String(card.name))];
    return [card, weigh(asked.filter((word) => words.some((other) => isSameWord(word, other)))) + (card.key === about ? 10 : 0)];
  }));
  const score = (note: Note) => weigh(found.get(note)!) + 3 * Math.max(0, ...[note, ...cardsOf(note)].map((card) => named.get(card) ?? 0));

  const kept = new Set<Note>();
  let left = max;
  // Reversed, because the lists are in story order and equal ones stay as they are.
  const ranked = [...all].reverse().map((note) => ({ note, score: score(note) })).sort((a, b) => b.score - a.score);
  for (const { note } of ranked) {
    const added = [note, ...cardsOf(note)].filter((other) => !kept.has(other));
    const size = added.reduce((sum, other) => sum + sizeOf(other), 0);
    if (size <= left) {
      left -= size;
      added.forEach((other) => kept.add(other));
    }
  }
  const keep = (list: List) => notes[list].filter((note) => kept.has(note));
  return { entities: keep('entities'), facts: keep('facts'), edges: keep('edges'), beats: keep('beats'), briefings: keep('briefings') };
}

/** Who a note in `notes` is for the page, by the key that the answer gives. Two kinds of notes can have the same key. */
export function sourcesOf(seen: Seen, notes: Notes): ReadonlyMap<string, AskSource[]> {
  const { visible, keys } = seen;
  const cards = new Map(visible.entities.map((card) => [card.id, card]));
  const nameOf = (id: string) => cards.get(id)!.name;
  const onGraph = (ids: readonly string[]) => [...new Set(ids)].filter((id) => cards.has(id) && cards.get(id)!.lane !== 'glossary');
  const at = (titleId: string, season: number, episode: number) => ({ titleId, season, episode });
  const rows: Record<List, AskSource[]> = {
    entities: visible.entities.map((card) => ({
      id: card.id, kind: 'card', label: card.name, cardIds: onGraph([card.id]), ...at(card.debutTitleId, card.debutSeason, card.debutEpisode),
    })),
    facts: visible.facts.map((fact) => ({
      id: fact.id, kind: 'fact', label: nameOf(fact.entityId), cardIds: onGraph([fact.entityId]), ...at(fact.sourceTitleId, fact.sourceSeason, fact.sourceEpisode),
    })),
    edges: visible.edges.map((edge) => ({
      id: edge.id, kind: 'edge', label: `${nameOf(edge.fromEntityId)} ${edge.label} ${nameOf(edge.toEntityId)}`,
      cardIds: onGraph([edge.fromEntityId, edge.toEntityId]), ...at(edge.sourceTitleId, edge.sourceSeason, edge.sourceEpisode),
    })),
    beats: visible.beats.map((beat) => ({
      id: beat.id, kind: 'beat', label: beat.title, cardIds: onGraph(beat.linkedEntityIds), ...at(beat.titleId, beat.season, beat.episode),
    })),
    briefings: latestBriefing(seen).map((briefing) => ({
      id: briefing.id, kind: 'briefing', label: 'Briefing', cardIds: [], ...at(briefing.titleId, briefing.season, briefing.episode),
    })),
  };
  const sources = new Map<string, AskSource[]>();
  for (const list of LISTS) {
    const sent = new Set(notes[list].map(({ key }) => key));
    for (const source of rows[list]) {
      const key = keys.get(source.id) ?? BRIEFING_KEY;
      if (sent.has(key)) sources.set(key, [...(sources.get(key) ?? []), source]);
    }
  }
  return sources;
}
