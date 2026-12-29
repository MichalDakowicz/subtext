import { z } from 'zod';
import {
  MediaTypeSchema,
  ProgressCoordSchema,
  SpaceModeSchema,
  SpaceSchema,
  SpaceTitleSchema,
} from './contracts.js';

// Requests and responses of the server's own routes. Request limits match what the Postgres columns can hold.

const DbIdSchema = z.number().int().positive().max(2_147_483_647);
// 9999 is taken: the progress marker (9999, 9999) means "whole series watched".
const SeasonOrEpisodeCountSchema = z.number().int().min(0).max(9998);
const EpisodeCountsSchema = z.record(z.string().regex(/^\d{1,4}$/), SeasonOrEpisodeCountSchema);

/** Body of every response with a 4xx or 5xx status. */
export const ApiErrorSchema = z.object({ error: z.string() });
export type ApiError = z.infer<typeof ApiErrorSchema>;

export const DeletedResponseSchema = z.object({ deleted: z.literal(true) });
export type DeletedResponse = z.infer<typeof DeletedResponseSchema>;

// GET /api/health, GET /version.json
export const HealthResponseSchema = z.object({
  ok: z.literal(true),
  commit: z.string(),
  supabase: z.enum(['configured', 'unconfigured']),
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

// Strict: a field that cannot be changed (mediaType, tmdbId) is refused instead of dropped in silence.
export const UpdateSpaceRequestSchema = z
  .strictObject({ name: SpaceNameSchema.optional(), mode: SpaceModeSchema.optional() })
  .refine(hasChange, 'Nothing to change');
export type UpdateSpaceRequest = z.infer<typeof UpdateSpaceRequestSchema>;

export const UpdateTitleRequestSchema = TitleFieldsSchema.partial()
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
