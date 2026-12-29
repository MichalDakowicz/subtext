import { ConfidenceSchema, EntityKindSchema, FactLayerSchema, SpaceModeSchema } from '@subtext/shared';
import { z } from 'zod';
import { keyAt } from './places.js';

// What the tools take. The descriptions are all a model has to go by, and the limits keep a card short enough to be read.

const text = (max: number) =>
  z
    .string()
    .trim()
    .min(1, 'must not be empty')
    .max(max)
    // Postgres cannot store these.
    .refine((value) => !/[\0\p{Surrogate}]/u.test(value), 'has a broken character in it');

const NewKeySchema = z
  .string()
  .max(80)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'use lower case letters a-z, digits and single hyphens, for example "mark-scout"')
  .describe('Your own readable name for this note, for example "mark-scout". Sending the same key again updates the note.');
/** Names no episode, so nothing but the name tells two persons apart. */
const CardKeySchema = NewKeySchema.describe(
  'Your own readable name for this card, for example "mark-scout". Sending the same key again updates the card, also from another chat. So a different person or thing with the same name needs another key: add the surname or the title, "anna-karenina" or "anna-night-shift".',
);
/** For what belongs to one episode. Two chats then only meet at a key when they write about the same one. */
const EpisodeKeySchema = NewKeySchema.describe(
  'Your own readable name for this note, with known_from as its end: "ada-lamp-s1e3", "ada-premise-before", "ada-mask-film". Sending the same key again updates the note. With several titles in the space, put the title in as well.',
);
/** Also takes the keys of what the user wrote. */
const KeySchema = z.string().min(1).max(100);

const place = {
  title: z.string().max(300).optional().describe('Which title, spelled as in get_space. Leave it out when the space has only one.'),
  known_from: z
    .string()
    .regex(/^(before|film|s\d{1,4}e\d{1,4})$/i, 'write "before", "film" or an episode like "S1E3"')
    .describe(
      'The earliest point at which a viewer knows this. "S1E3": learned in that episode. "film": learned while watching the film. "before": already in the official premise or the trailer. It stays hidden until the user has seen that. When in doubt, take the later one.',
    ),
};

const source = {
  confidence: ConfidenceSchema.describe(
    '"confirmed": shown or said on screen, or stated by its makers, and source_url says so. "interpretation": a reading, a theory, a symbol. What you only remember is never "confirmed".',
  ),
  source_url: z
    .url({ protocol: /^https?$/, error: 'must be a web address' })
    .max(2000)
    .nullable()
    .optional()
    .describe('The page you read this on. Required for "confirmed".'),
};
const checked = <T extends { key: string; known_from: string; confidence: string; source_url?: string | null }>(schema: z.ZodType<T>) =>
  schema.refine((note) => keyAt(note.key, note.known_from) === note.key, {
    error: ({ input }) => {
      const { key, known_from } = input as T;
      return `must end with known_from: "${keyAt(key, known_from)}"`;
    },
    path: ['key'],
  }).refine((note) => note.confidence !== 'confirmed' || note.source_url, {
    error: '"confirmed" needs a source_url. Add the page you read it on, or make it "interpretation"',
    path: ['source_url'],
  });

const EntityNoteSchema = z.strictObject({
  key: CardKeySchema,
  kind: EntityKindSchema.describe(
    '"faction": a group, company or family. "turning_point": an event that changes things. "subtext": an idea under the surface. "motif": an image, object, colour or phrase that returns. "glossary": a term a viewer has to know.',
  ),
  name: text(80).describe('As it is known at known_from. If somebody has a false name there, it is the false one.'),
  subtitle: text(140).nullable().optional().describe('Who or what it is, in a few words, with nothing that comes out later.'),
  actor: text(120).nullable().optional().describe('For characters.'),
  department: text(120).nullable().optional().describe('Team, house or side a character belongs to at known_from.'),
  ...place,
});

const FactNoteSchema = checked(
  z.strictObject({
    key: EpisodeKeySchema,
    about: KeySchema.describe('Key of the entity this belongs to.'),
    layer: FactLayerSchema.describe(
      '"on_screen": what is shown or said. "subtext": what it means, or what a line really says. "visual_cue": what to look at to recognise or read somebody: clothes, colour, light, framing, a habit.',
    ),
    content: text(1200).describe('One detail in one to three sentences: what it is, and why it matters.'),
    ...place,
    ...source,
    source_label: text(150).nullable().optional().describe('Name of the page, for example "Vulture recap, S1E3".'),
    timestamp: text(20).nullable().optional().describe('Where in the episode, for example "00:14:30". Only if a source gives it.'),
  }),
);

const EdgeNoteSchema = checked(
  z.strictObject({
    key: EpisodeKeySchema,
    from: KeySchema.describe('Key of an entity.'),
    to: KeySchema.describe('Key of another entity.'),
    label: text(40).describe('Short, and reads from "from" to "to": "works for", "is afraid of".'),
    explanation: text(600).nullable().optional(),
    ...place,
    ...source,
  }),
);

const BeatNoteSchema = checked(
  z.strictObject({
    key: EpisodeKeySchema,
    name: text(120).describe('The event in a few words.'),
    summary: text(1000).describe('What happens, in one to three sentences.'),
    subtext: text(1000).nullable().optional().describe('What it means underneath.'),
    involves: z.array(KeySchema).max(30).optional().describe('Keys of the entities that take part.'),
    because_of: KeySchema.nullable().optional().describe('Key of the beat that caused this one. null takes the cause away.'),
    story_position: z
      .number()
      .min(-1e9)
      .max(1e9)
      .optional()
      .describe('Only for a flashback or flash-forward: a number between those of the beats it happens between, see read_graph.'),
    ...place,
    ...source,
  }),
);

const BriefingPlaceSchema = z.strictObject({
  mode: SpaceModeSchema.describe('"prepare": read before going on. "debrief": looks back at what was just seen.'),
  title: place.title,
  known_from: place.known_from.describe(
    'What the reader has seen so far. It may use nothing beyond that. To prepare for S1E4 it is "S1E3", to prepare for the first episode or the film it is "before".',
  ),
});
const BriefingNoteSchema = BriefingPlaceSchema.extend({
  summary: text(2000).describe('prepare: the premise or where things stand, and what to watch for. debrief: what was easy to miss, and what stays open.'),
  watch_order: text(600).nullable().optional().describe('Only when there is something to say about the order of several titles.'),
  who_to_watch: z.array(KeySchema).max(12).optional().describe('Keys of the entities to keep an eye on.'),
  source_url: source.source_url,
});

export const AddNotesSchema = z.strictObject({
  space_id: z.uuid(),
  entities: z.array(EntityNoteSchema).max(60).default([]).describe('The cards: characters, factions, places, turning points, subtext, motifs, terms.'),
  facts: z.array(FactNoteSchema).max(60).default([]).describe('The details on the cards. This is where most of the worth is.'),
  edges: z.array(EdgeNoteSchema).max(60).default([]).describe('Relationships between two cards. When one changes, add a new edge with a later known_from.'),
  beats: z.array(BeatNoteSchema).max(60).default([]).describe('The timeline: what happens and what caused it.'),
  briefings: z.array(BriefingNoteSchema).max(10).default([]).describe('One text per point in the story and mode. The same point and mode again updates it.'),
});
export type AddNotes = z.infer<typeof AddNotesSchema>;

const KeysSchema = z.array(KeySchema).max(100).default([]);
export const RemoveNotesSchema = z.strictObject({
  space_id: z.uuid(),
  entities: KeysSchema.describe('Their facts and edges go with them.'),
  facts: KeysSchema,
  edges: KeysSchema,
  beats: KeysSchema,
  briefings: z.array(BriefingPlaceSchema).max(20).default([]),
});
export type RemoveNotes = z.infer<typeof RemoveNotesSchema>;

export const SpaceIdSchema = z.strictObject({ space_id: z.uuid().describe('From list_spaces.') });

export const ReadGraphSchema = SpaceIdSchema.extend({
  page: z.number().int().min(1).default(1).describe('The answer says how many pages there are.'),
});

export const CreateSpaceSchema = z.strictObject({
  name: text(200).describe('Usually the name of the film, series or franchise.'),
  titles: z
    .array(
      z
        .strictObject({
          title: text(300),
          type: z.enum(['film', 'series']),
          year: z.number().int().min(1800).max(2200).optional().describe('Of the release, or of the first season.'),
          episodes_per_season: z
            .array(z.number().int().min(0).max(9998))
            .max(200)
            .optional()
            .describe('For a series, all seasons in order: [9, 10] is 9 episodes in season 1 and 10 in season 2. Look it up. 0 when a number is not known.'),
        })
        .refine((title) => (title.type === 'film') === !title.episodes_per_season?.length, {
          error: 'a series needs episodes_per_season, a film has none',
          path: ['episodes_per_season'],
        }),
    )
    .min(1)
    .max(30)
    .describe('In the order to watch them.'),
});
export type CreateSpace = z.infer<typeof CreateSpaceSchema>;
