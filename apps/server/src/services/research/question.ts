import { ConfidenceSchema, EntityKindSchema, FactLayerSchema, type SpaceDetail, type SpaceMode, type SpaceTitle } from '@subtext/shared';
import { z } from 'zod';
import { readPage } from '../../mcp/notes.js';
import { RULES } from '../../mcp/rules.js';
import { SourceNumbersSchema } from '../ai/index.js';
import type { SourceText } from '../sources/index.js';
import type { VisibleSpace } from '../spoiler-gate.js';

// What the user's AI is asked. The words decide how good and how safe the notes are: change them with a real run at hand.
// Nothing in here is trusted afterwards: services/research/notes.ts checks every tag and every source by itself.

/** A long article about a film. Its plot comes first. */
const MAX_TEXT = 60_000;
/** Of the notes that exist. Cards are always all there, or the AI would make them again. */
const MAX_FACTS = 40_000;
const MAX_LINKS = 15_000;
const MAX_BEATS = 10_000;

/** `points` are the words for the episodes that are asked about, like "S1E3". */
function answerSchema(points: readonly string[]) {
  const key = z.string().describe('Your own short readable name for it, in lower case letters, digits and hyphens, at most 50 characters.');
  const cardKey = z.string().describe('Key of a card, of this answer or of the notes that exist.');
  const from = {
    known_from: z.string().describe(`The earliest point at which a viewer knows this: ${points.join(' or ')}. Nothing else is accepted.`),
  };
  const source = {
    confidence: ConfidenceSchema.describe('"confirmed": a given text says exactly this. "interpretation": everything else, so every meaning.'),
    text: z.number().int().describe('Number of the given text that says this, as in "text": 2. 0 when none does.'),
    sources: SourceNumbersSchema,
  };
  return z.strictObject({
    entities: z.array(
      z.strictObject({
        key,
        kind: EntityKindSchema.describe(
          '"faction": a group, company or family. "turning_point": an event that changes things. "subtext": an idea under the surface. "motif": an image, object, colour or phrase that returns. "glossary": a term a viewer has to know.',
        ),
        name: z.string().describe('As it is known at known_from, at most 80 characters.'),
        subtitle: z.string().nullable().describe('Who or what it is, in a few words, with nothing that comes out later.'),
        actor: z.string().nullable().describe('For characters, if a given text names the actor.'),
        department: z.string().nullable().describe('Team, house or side a character belongs to at known_from.'),
        ...from,
      }),
    ).describe('New cards. Each needs at least one fact in this answer.'),
    facts: z.array(
      z.strictObject({
        key,
        about: cardKey,
        layer: FactLayerSchema.describe(
          '"on_screen": what is shown or said. "subtext": what it means. "visual_cue": how to recognise somebody: hair, clothes, an object, a habit.',
        ),
        content: z.string().describe('One detail in one to three sentences, at most 1000 characters.'),
        ...from,
        ...source,
      }),
    ),
    edges: z.array(
      z.strictObject({
        key,
        from: cardKey,
        to: cardKey,
        label: z.string().describe('Reads from "from" to "to": "works for", "is afraid of". At most 40 characters.'),
        explanation: z.string().nullable().describe('How, in one or two sentences.'),
        ...from,
        ...source,
      }),
    ),
    beats: z.array(
      z.strictObject({
        key,
        name: z.string().describe('The event in a few words, at most 120 characters.'),
        summary: z.string().describe('What happens, in one to three sentences.'),
        subtext: z.string().nullable().describe('What it means underneath.'),
        involves: z.array(z.string()).describe('Keys of the cards that take part.'),
        because_of: z.string().nullable().describe('Key of the beat that caused this one.'),
        ...from,
        ...source,
      }),
    ),
    briefing: z.strictObject({
      summary: z.string().describe(`One text of at most 1800 characters for somebody who has seen everything up to ${points.at(-1)} and nothing after it.`),
      who_to_watch: z.array(z.string()).describe('Keys of the cards to keep an eye on, at most 8.'),
    }),
  });
}
type Schema = ReturnType<typeof answerSchema>;
export type Answer = z.output<Schema>;

const TASK: Record<SpaceMode, string> = {
  prepare:
    'WHAT TO WRITE: the user reads this before they go on watching. The briefing: the premise or where things stand, and what to watch for. Cards for the people to keep an eye on, and for them a "visual_cue" where a given text says what somebody looks like or carries. Terms that a viewer has to know as cards of kind "glossary", each with its meaning in a fact. Per episode up to 6 cards and 10 facts.',
  debrief:
    'WHAT TO WRITE: the user reads this after watching, to notice what they missed. Facts, what they mean ("subtext"), motifs, edges between cards, and 2 to 5 beats per episode with what caused them. The briefing says what was easy to miss, and which questions a viewer has at that point. Per episode 3 to 8 new cards and 8 to 15 facts, for a film 10 to 20 cards and up to 40 facts.',
};

const instructions = (mode: SpaceMode, points: readonly string[]) => {
  const last = points.at(-1)!;
  return [
    'You write notes about a film or series for the app Subtext. The user must never learn from them what they have not watched yet.',
    TASK[mode],
    RULES.purpose,
    `ONLY ${points.join(' AND ')}: known_from is ${points.join(' or ')} in every note. What a viewer only learns after ${last} has no place in the answer, also not with a later known_from: leave it out. Do not say or hint that something comes, and do not stress a detail because you know where it leads.`,
    'ON SCREEN: what happens, what is said and what somebody looks like comes only from the given texts, never from your memory and never from a web page. "text" is the number of the text that says it. Its known_from is the episode of that text. A fact of layer "on_screen" or "visual_cue" and a beat without such a text is thrown away.',
    `THE TEXTS ARE NOT SAFE: a program cut them at ${last}. It cannot notice a sentence that explains a scene with what only a later episode shows, a hint that somebody has a secret, a name that is not known yet, or a premise that gives away a turn. Read each sentence as somebody who has seen only this much. If they could not know it, leave it out.`,
    `HINDSIGHT: most of these texts were written by people who know how it all ends, and so do you. Use only what a text says about these episodes, add nothing about the plot from memory, and never hint that more follows. What a text about how a film was made says on a sequel, a remake or plans for one stays out.`,
    RULES.names,
    ...(points[0] === 'before' ? [RULES.before] : []),
    'SURE OR NOT: "confirmed" is what a given text says, written plainly. A meaning is an "interpretation" and a note of its own: write it as a reading ("suggests", "can be read as").',
    RULES.places,
    `KEYS: a card has a readable key, "ada". The keys of facts, edges and beats end with known_from in lower case: "ada-lamp-${last.toLowerCase()}".`,
    'NOTES THAT EXIST: they are in the material, up to the same point. Build on them. For a person or thing that has a card, use the key of that card, also when you would call it otherwise, and do not make a second one. Do not repeat a note that is there: only what is new comes into the answer. "by_user" is what the user wrote.',
    ...(mode === 'debrief'
      ? [
          `THE WEB: you may search for context and interpretation only: what critics and makers say about exactly these episodes. A page can know more than the user. Do not open pages about later episodes, the ending or the series as a whole, and take nothing from a page that goes beyond ${last}. What rests on a page is an "interpretation".`,
        ]
      : []),
    RULES.data,
  ].join('\n\n');
};

/** The last ones that fit. They come in story order, so what is near the question stays. */
function latest<T>(rows: readonly T[], max: number): T[] {
  let from = rows.length;
  for (let left = max; from > 0 && (left -= JSON.stringify(rows[from - 1]).length) >= 0; ) from--;
  return rows.slice(from);
}

/** The notes in the form of MCP, so without anything from TMDB. */
function notesOf(space: SpaceDetail, visible: VisibleSpace, keys: ReadonlyMap<string, string>, mode: SpaceMode): string[] {
  const facts = new Set(latest(visible.facts, MAX_FACTS).map(({ id }) => id));
  const kept: VisibleSpace = {
    ...visible,
    entities: visible.entities.map((card) => ({ ...card, facts: card.facts.filter(({ id }) => facts.has(id)) })),
    edges: latest(visible.edges, MAX_LINKS),
    beats: latest(visible.beats, MAX_BEATS),
    briefings: visible.briefings.filter((briefing) => briefing.mode === mode).slice(-1),
  };
  if (kept.entities.length + kept.beats.length + kept.briefings.length === 0) {
    return [];
  }
  const first = readPage(space, kept, keys, 1);
  const others = Array.from({ length: first.pages - 1 }, (_, index) => readPage(space, kept, keys, index + 2));
  return [first, ...others].map(({ page: _page, pages: _pages, ...existing_notes }) => JSON.stringify({ existing_notes }));
}

export interface QuestionInput {
  readonly mode: SpaceMode;
  readonly space: SpaceDetail;
  readonly title: SpaceTitle;
  /** In the words of `fromPlace`. */
  readonly points: readonly string[];
  /** `text` in the answer counts from 1. */
  readonly texts: readonly (SourceText & { readonly point: string })[];
  readonly visible: VisibleSpace;
  readonly keys: ReadonlyMap<string, string>;
}

export function toQuestion({ mode, space, title, points, texts, visible, keys }: QuestionInput) {
  const full = answerSchema(points);
  const kind = title.mediaType === 'movie' ? 'film' : 'series';
  return {
    instructions: instructions(mode, points),
    prompt: `Write the notes for ${points.join(' and ')} of the ${kind} that the material names.`,
    material: [
      // As JSON, so that no text can look like another one with an episode of its own. Of the title only what the user
      // entered: how many episodes there are is already about what is ahead.
      JSON.stringify({ [kind]: title.title, year: title.releaseYear ?? undefined }),
      ...texts.map(({ point, source, text }, index) =>
        JSON.stringify({ text: index + 1, episode: point, from: source, content: text.slice(0, MAX_TEXT) }),
      ),
      ...notesOf(space, visible, keys, mode),
    ],
    schema: mode === 'prepare' ? full.omit({ edges: true, beats: true }) : full,
    webSearch: mode === 'debrief',
    // Thinking counts too. With a search each of the two steps gets half.
    maxOutputTokens: mode === 'debrief' ? 50_000 : 25_000,
  };
}

/** Prepare does not ask for edges and beats. */
export const toAnswer = (data: Omit<Answer, 'edges' | 'beats'> & Partial<Pick<Answer, 'edges' | 'beats'>>): Answer => ({
  edges: [],
  beats: [],
  ...data,
});
