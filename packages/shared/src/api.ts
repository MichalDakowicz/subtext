import { z } from 'zod';
import {
  ConfidenceSchema,
  EdgeSchema,
  EntityFactSchema,
  EntityKindSchema,
  EntitySchema,
  FactLayerSchema,
  MediaTypeSchema,
  ProgressCoordSchema,
  SpaceBriefingSchema,
  SpaceModeSchema,
  SpaceSchema,
  SpaceTitleSchema,
  TimelineBeatSchema,
} from './contracts.js';

// Requests and responses of the server's own routes. Request limits match what the Postgres columns can hold.

const DbIdSchema = z.number().int().positive().max(2_147_483_647);
// 9999 is taken: the progress marker (9999, 9999) means "whole series watched".
const SeasonOrEpisodeCountSchema = z.number().int().min(0).max(9998);
const EpisodeCountsSchema = z.record(z.string().regex(/^\d{1,4}$/), SeasonOrEpisodeCountSchema);

/**
 * Body of every response with a 4xx or 5xx status.
 * `confirmHidden`: the change would also take something past the progress marker. Send it again with `confirmHidden: true`.
 * `fix`: where the user can put it right.
 */
export const ApiErrorSchema = z.object({
  error: z.string(),
  confirmHidden: z.literal(true).optional(),
  fix: z.literal('settings').optional(),
});
export type ApiError = z.infer<typeof ApiErrorSchema>;

export const DeletedResponseSchema = z.object({ deleted: z.literal(true) });
export type DeletedResponse = z.infer<typeof DeletedResponseSchema>;

// GET /api/health, GET /version.json
export const HealthResponseSchema = z.object({
  ok: z.literal(true),
  commit: z.string(),
  supabase: z.enum(['ok', 'down', 'unconfigured']),
});
export type HealthResponse = z.infer<typeof HealthResponseSchema>;

export const VersionResponseSchema = z.object({ commit: z.string() });
export type VersionResponse = z.infer<typeof VersionResponseSchema>;

// POST /api/auth/register
export const RegisterRequestSchema = z.object({
  email: z.string().trim().max(254).pipe(z.email('Enter a valid email address')),
  password: z
    .string()
    .min(8, 'The password needs at least 8 characters')
    .max(72, 'The password can have at most 72 characters'),
  inviteCode: z.string().trim().max(200).optional(),
});
export type RegisterRequest = z.infer<typeof RegisterRequestSchema>;

export const RegisterResponseSchema = z.object({ userId: z.string(), email: z.string() });
export type RegisterResponse = z.infer<typeof RegisterResponseSchema>;

// DELETE /api/auth/account, answers DeletedResponse
export const DeleteAccountRequestSchema = z.object({ confirmation: z.literal('DELETE') });
export type DeleteAccountRequest = z.infer<typeof DeleteAccountRequestSchema>;

// Spaces
const SpaceNameSchema = z.string().trim().min(1, 'Give the space a name').max(200);

const TitleFieldsSchema = z.object({
  title: z.string().trim().min(1, 'Give the title a name').max(300),
  releaseYear: z.number().int().min(1800).max(2200).nullable(),
  watchOrder: z.number().int().min(0).max(100_000),
  totalSeasons: SeasonOrEpisodeCountSchema,
  episodeCounts: EpisodeCountsSchema,
  wikipediaSlug: z.string().trim().min(1).max(300).nullable(),
  tvmazeId: DbIdSchema.nullable(),
});

/** One title in POST /api/spaces, and the body of POST /api/spaces/:id/titles. Without `watchOrder` it goes last. */
export const NewTitleSchema = TitleFieldsSchema.partial()
  .required({ title: true })
  .extend({ mediaType: MediaTypeSchema, tmdbId: DbIdSchema.nullable().optional() });
export type NewTitle = z.infer<typeof NewTitleSchema>;

export const CreateSpaceRequestSchema = z.object({
  name: SpaceNameSchema,
  titles: z.array(NewTitleSchema).min(1, 'Add at least one title').max(100),
});
export type CreateSpaceRequest = z.infer<typeof CreateSpaceRequestSchema>;

const hasChange = (body: object) => Object.values(body).some((value) => value !== undefined);

// Strict: a field that cannot be changed (mediaType) is refused instead of dropped in silence.
export const UpdateSpaceRequestSchema = z
  .strictObject({ name: SpaceNameSchema.optional(), mode: SpaceModeSchema.optional() })
  .refine(hasChange, 'Nothing to change');
export type UpdateSpaceRequest = z.infer<typeof UpdateSpaceRequestSchema>;

/** `tmdbId` only for a title that has none: everything the cast sync made hangs on it. It is one of `mediaType`. */
export const UpdateTitleRequestSchema = TitleFieldsSchema.partial()
  .extend({ tmdbId: DbIdSchema.optional() })
  .strict()
  .refine(hasChange, 'Nothing to change');
export type UpdateTitleRequest = z.infer<typeof UpdateTitleRequestSchema>;

/** A space with its titles in watch order, and one progress marker per title (`progress[].titleId`). */
export const SpaceDetailSchema = SpaceSchema.extend({
  titles: z.array(SpaceTitleSchema),
  progress: z.array(ProgressCoordSchema),
});
export type SpaceDetail = z.infer<typeof SpaceDetailSchema>;

/** Counts hold only what is visible at the current progress. `cast` are the characters among `entities`. */
export const SpaceSummarySchema = SpaceDetailSchema.extend({
  counts: z.object({ entities: z.number().int().min(0), cast: z.number().int().min(0) }),
});
export type SpaceSummary = z.infer<typeof SpaceSummarySchema>;

// GET /api/spaces
export const ListSpacesResponseSchema = z.object({ spaces: z.array(SpaceSummarySchema) });
export type ListSpacesResponse = z.infer<typeof ListSpacesResponseSchema>;

// POST /api/spaces, GET and PATCH /api/spaces/:id
export const SpaceResponseSchema = z.object({ space: SpaceDetailSchema });
export type SpaceResponse = z.infer<typeof SpaceResponseSchema>;

// POST /api/spaces/:id/titles
export const AddTitleResponseSchema = z.object({
  title: SpaceTitleSchema,
  progress: ProgressCoordSchema,
});
export type AddTitleResponse = z.infer<typeof AddTitleResponseSchema>;

// PATCH /api/spaces/:id/titles/:titleId
export const TitleResponseSchema = z.object({ title: SpaceTitleSchema });
export type TitleResponse = z.infer<typeof TitleResponseSchema>;

// What is in a space. Everything below holds only what is visible at the current progress (spoiler gate of the server).

const INTERNAL = { spaceId: true, userId: true, dedupKey: true } as const;

export const VisibleFactSchema = EntityFactSchema.omit({ ...INTERNAL, createdAt: true });
export type VisibleFact = z.infer<typeof VisibleFactSchema>;

/**
 * The debut is the earliest known one: for an entity whose own debut is still ahead, its first visible fact.
 * `subtitle` and `department` are null then, because they hold what is known at the debut, and cannot be edited.
 */
export const VisibleEntitySchema = EntitySchema.omit({ ...INTERNAL, createdAt: true, updatedAt: true }).extend({
  /** `null` without a visible fact: nothing backs it. */
  confidence: ConfidenceSchema.nullable(),
  facts: z.array(VisibleFactSchema),
});
export type VisibleEntity = z.infer<typeof VisibleEntitySchema>;

export const VisibleEdgeSchema = EdgeSchema.omit(INTERNAL);
export type VisibleEdge = z.infer<typeof VisibleEdgeSchema>;

export const VisibleBeatSchema = TimelineBeatSchema.omit(INTERNAL);
export type VisibleBeat = z.infer<typeof VisibleBeatSchema>;

export const VisibleBriefingSchema = SpaceBriefingSchema.omit({ spaceId: true, userId: true, updatedAt: true });
export type VisibleBriefing = z.infer<typeof VisibleBriefingSchema>;

const GatedSchema = z.object({
  /** The markers this answer was made for. */
  progress: z.array(ProgressCoordSchema),
  /** How many records of any kind each title still hides. The same numbers on every route. */
  locked: z.array(z.object({ titleId: z.string(), count: z.number().int().min(0) })),
});

// GET /api/spaces/:id/graph, without the glossary
export const GraphResponseSchema = GatedSchema.extend({
  entities: z.array(VisibleEntitySchema),
  /** The latest edge of each pair of entities, in either direction. `history` has the earlier ones, newest first. */
  edges: z.array(VisibleEdgeSchema.extend({ history: z.array(VisibleEdgeSchema) })),
});
export type GraphResponse = z.infer<typeof GraphResponseSchema>;

// GET /api/spaces/:id/timeline
export const TimelineResponseSchema = GatedSchema.extend({
  /** In episode order: watch order of the title, season, episode, specials last. */
  beats: z.array(VisibleBeatSchema),
  /** The entities the beats link to. */
  entities: z.array(VisibleEntitySchema),
});
export type TimelineResponse = z.infer<typeof TimelineResponseSchema>;

// GET /api/spaces/:id/briefing
export const BriefingResponseSchema = GatedSchema.extend({
  /** Of both modes, in episode order. */
  briefings: z.array(VisibleBriefingSchema),
  glossary: z.array(VisibleEntitySchema),
  /** The entities the briefings point out. */
  spotlight: z.array(VisibleEntitySchema),
});
export type BriefingResponse = z.infer<typeof BriefingResponseSchema>;

// GET /api/spaces/:id/cast
export const CastResponseSchema = GatedSchema.extend({
  /** Every character. Those that only the cast sync knows are here and on no other route. */
  cast: z.array(VisibleEntitySchema),
  /** The ids of those who, up to here, are only guests of an episode. */
  guests: z.array(z.string()),
});
export type CastResponse = z.infer<typeof CastResponseSchema>;

// POST /api/spaces/:id/cast/sync. How many characters with an actor from TMDB can be seen now. Nothing about the others.
export const CastSyncResponseSchema = z.object({ visible: z.number().int().min(0) });
export type CastSyncResponse = z.infer<typeof CastSyncResponseSchema>;

// GET /api/spaces/:id/version, for polling. It changes with everything in the space.
export const SpaceVersionResponseSchema = z.object({ updatedAt: z.string() });
export type SpaceVersionResponse = z.infer<typeof SpaceVersionResponseSchema>;

// GET /api/spaces/:id/events (text/event-stream). The first event comes at once and has the current version.
// `research_progress`: ask for the run again.
export const SpaceEventSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('space_updated'), updatedAt: z.string() }),
  z.object({ type: z.literal('research_progress') }),
]);
export type SpaceEvent = z.infer<typeof SpaceEventSchema>;

// PUT /api/spaces/:id/titles/:titleId/progress
const SeasonOrEpisodeSchema = SeasonOrEpisodeCountSchema;
export const SetProgressRequestSchema = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('not_started') }),
  z.strictObject({ status: z.literal('in_progress'), season: SeasonOrEpisodeSchema, episode: SeasonOrEpisodeSchema }),
  z.strictObject({ status: z.literal('watched') }),
]);
export type SetProgressRequest = z.infer<typeof SetProgressRequestSchema>;

export const ProgressResponseSchema = z.object({ progress: ProgressCoordSchema });
export type ProgressResponse = z.infer<typeof ProgressResponseSchema>;

// PUT /api/spaces/:id/positions, all or none. Null puts a node back into the automatic layout.
const PositionSchema = z.number().min(-1_000_000).max(1_000_000);
export const SetPositionsRequestSchema = z.object({
  positions: z
    .array(
      z.union([
        z.strictObject({ entityId: z.uuid(), x: PositionSchema, y: PositionSchema }),
        z.strictObject({ entityId: z.uuid(), x: z.null(), y: z.null() }),
      ]),
    )
    .min(1)
    .max(1000),
});
export type SetPositionsRequest = z.infer<typeof SetPositionsRequestSchema>;

export const SavedResponseSchema = z.object({ saved: z.literal(true) });
export type SavedResponse = z.infer<typeof SavedResponseSchema>;

// Manual editing. A saved record is `null` in the answer when it is past the current progress: stored, but hidden.
// Fields that say when something happens (title, season, episode) only change together.

const requiredText = (max: number) => z.string().trim().min(1, 'Must not be empty').max(max);
const optionalText = (max: number) => requiredText(max).nullable();
// Shown as a link, so no javascript: addresses.
const SourceUrlSchema = z.url({ protocol: /^https?$/, error: 'Enter a web address' }).max(2000).nullable();

const together =
  (...fields: string[]) =>
  (body: object) =>
    new Set(fields.map((field) => (body as Record<string, unknown>)[field] === undefined)).size === 1;

const SOURCE = ['sourceTitleId', 'sourceSeason', 'sourceEpisode'] as const;
const TOGETHER = 'Title, season and episode only change together';

const sourceFields = {
  confidence: ConfidenceSchema,
  sourceTitleId: z.uuid(),
  sourceSeason: SeasonOrEpisodeSchema,
  sourceEpisode: SeasonOrEpisodeSchema,
  sourceUrl: SourceUrlSchema,
};

const EntityFieldsSchema = z.strictObject({
  kind: EntityKindSchema,
  name: requiredText(300),
  subtitle: optionalText(300),
  actorName: optionalText(300),
  department: optionalText(300),
  debutTitleId: z.uuid(),
  debutSeason: SeasonOrEpisodeSchema,
  debutEpisode: SeasonOrEpisodeSchema,
});

// POST /api/spaces/:id/entities. The lane follows from the kind.
export const NewEntitySchema = EntityFieldsSchema.partial({ subtitle: true, actorName: true, department: true });
export type NewEntity = z.infer<typeof NewEntitySchema>;

// PATCH /api/spaces/:id/entities/:entityId. A field that is sent back as it was shown stays as it is stored.
// Moving a debut that is still ahead needs `confirmHidden`, and replaces subtitle and department by what is sent, or null.
export const UpdateEntityRequestSchema = EntityFieldsSchema.partial()
  .extend({ confirmHidden: z.boolean().optional() })
  .refine(hasChange, 'Nothing to change')
  .refine(together('debutTitleId', 'debutSeason', 'debutEpisode'), TOGETHER);
export type UpdateEntityRequest = z.infer<typeof UpdateEntityRequestSchema>;

// GET, POST and PATCH of entities
export const EntityResponseSchema = z.object({ entity: VisibleEntitySchema.nullable() });
export type EntityResponse = z.infer<typeof EntityResponseSchema>;

// DELETE /api/spaces/:id/entities/:entityId, answers DeletedResponse. Its facts and edges go with it.
export const DeleteEntityRequestSchema = z.strictObject({ confirmHidden: z.boolean().optional() });
export type DeleteEntityRequest = z.infer<typeof DeleteEntityRequestSchema>;

// POST /api/spaces/:id/entities/:entityId/facts
const FactFieldsSchema = z.strictObject({
  layer: FactLayerSchema,
  content: requiredText(10_000),
  ...sourceFields,
  sourceTimestamp: optionalText(50),
  sourceLabel: optionalText(300),
});
export const NewFactSchema = FactFieldsSchema.partial({ sourceUrl: true, sourceTimestamp: true, sourceLabel: true });
export type NewFact = z.infer<typeof NewFactSchema>;

// PATCH and DELETE /api/spaces/:id/facts/:factId
export const UpdateFactRequestSchema = FactFieldsSchema.partial()
  .refine(hasChange, 'Nothing to change')
  .refine(together(...SOURCE), TOGETHER);
export type UpdateFactRequest = z.infer<typeof UpdateFactRequestSchema>;

export const FactResponseSchema = z.object({ fact: VisibleFactSchema.nullable() });
export type FactResponse = z.infer<typeof FactResponseSchema>;

// POST /api/spaces/:id/edges
const EdgeFieldsSchema = z.strictObject({
  label: requiredText(200),
  explanation: optionalText(10_000),
  ...sourceFields,
});
export const NewEdgeSchema = EdgeFieldsSchema.partial({ explanation: true, sourceUrl: true })
  .extend({ fromEntityId: z.uuid(), toEntityId: z.uuid() })
  .refine((edge) => edge.fromEntityId !== edge.toEntityId, 'Connect two different entries');
export type NewEdge = z.infer<typeof NewEdgeSchema>;

// PATCH and DELETE /api/spaces/:id/edges/:edgeId. For other ends, delete it and make a new one.
export const UpdateEdgeRequestSchema = EdgeFieldsSchema.partial()
  .refine(hasChange, 'Nothing to change')
  .refine(together(...SOURCE), TOGETHER);
export type UpdateEdgeRequest = z.infer<typeof UpdateEdgeRequestSchema>;

export const EdgeResponseSchema = z.object({ edge: VisibleEdgeSchema.nullable() });
export type EdgeResponse = z.infer<typeof EdgeResponseSchema>;

// POST /api/spaces/:id/beats. Without `chronologyIndex` it comes after the last beat that is visible.
const BeatFieldsSchema = z.strictObject({
  titleId: z.uuid(),
  season: SeasonOrEpisodeSchema,
  episode: SeasonOrEpisodeSchema,
  chronologyIndex: z.number().min(-1e12).max(1e12),
  title: requiredText(300),
  summary: requiredText(10_000),
  subtext: optionalText(10_000),
  causeBeatId: z.uuid().nullable(),
  linkedEntityIds: z.array(z.uuid()).max(200),
  confidence: ConfidenceSchema,
  sourceUrl: SourceUrlSchema,
});
export const NewBeatSchema = BeatFieldsSchema.partial({
  chronologyIndex: true,
  subtext: true,
  causeBeatId: true,
  linkedEntityIds: true,
  sourceUrl: true,
});
export type NewBeat = z.infer<typeof NewBeatSchema>;

// PATCH /api/spaces/:id/beats/:beatId. Links to something hidden stay when `linkedEntityIds` changes.
export const UpdateBeatRequestSchema = BeatFieldsSchema.partial()
  .extend({ confirmHidden: z.boolean().optional() })
  .refine(hasChange, 'Nothing to change')
  .refine(together('titleId', 'season', 'episode'), TOGETHER);
export type UpdateBeatRequest = z.infer<typeof UpdateBeatRequestSchema>;

// DELETE /api/spaces/:id/beats/:beatId, answers DeletedResponse. Beats it caused lose that link.
export const DeleteBeatRequestSchema = z.strictObject({ confirmHidden: z.boolean().optional() });
export type DeleteBeatRequest = z.infer<typeof DeleteBeatRequestSchema>;

export const BeatResponseSchema = z.object({ beat: VisibleBeatSchema.nullable() });
export type BeatResponse = z.infer<typeof BeatResponseSchema>;
