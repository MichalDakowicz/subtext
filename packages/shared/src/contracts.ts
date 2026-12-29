import { z } from 'zod';

export const SpaceModeSchema = z.enum(['prepare', 'debrief']);
export type SpaceMode = z.infer<typeof SpaceModeSchema>;

export const MediaTypeSchema = z.enum(['movie', 'tv']);
export type MediaType = z.infer<typeof MediaTypeSchema>;

export const ProgressStatusSchema = z.enum(['not_started', 'in_progress', 'watched']);
export type ProgressStatus = z.infer<typeof ProgressStatusSchema>;

export const EntityKindSchema = z.enum([
  'character',
  'faction',
  'place',
  'turning_point',
  'subtext',
  'motif',
  'glossary',
]);
export type EntityKind = z.infer<typeof EntityKindSchema>;

export const EntityLaneSchema = z.enum([
  'characters',
  'factions_places',
  'turning_points',
  'subtext_motifs',
  'glossary',
]);
export type EntityLane = z.infer<typeof EntityLaneSchema>;

export const FactLayerSchema = z.enum(['on_screen', 'subtext', 'visual_cue']);
export type FactLayer = z.infer<typeof FactLayerSchema>;

export const ConfidenceSchema = z.enum(['confirmed', 'interpretation']);
export type Confidence = z.infer<typeof ConfidenceSchema>;

export const AiProviderIdSchema = z.enum(['anthropic', 'openai', 'google']);
export type AiProviderId = z.infer<typeof AiProviderIdSchema>;

export const ProviderIdSchema = z.enum(['anthropic', 'openai', 'google', 'tmdb']);
export type ProviderId = z.infer<typeof ProviderIdSchema>;

export const RegistrationModeSchema = z.enum(['closed', 'invite', 'open']);
export type RegistrationMode = z.infer<typeof RegistrationModeSchema>;

const NonNegativeIntSchema = z.number().int().min(0);

export const ProgressCoordSchema = z.object({
  titleId: z.string().min(1),
  status: ProgressStatusSchema,
  season: NonNegativeIntSchema,
  episode: NonNegativeIntSchema,
  mediaType: MediaTypeSchema.optional(),
});
export type ProgressCoord = z.infer<typeof ProgressCoordSchema>;

export const FactTagSchema = z.object({
  sourceTitleId: z.string().min(1),
  sourceSeason: NonNegativeIntSchema,
  sourceEpisode: NonNegativeIntSchema,
});
export type FactTag = z.infer<typeof FactTagSchema>;

export const SpaceSchema = z.object({
  id: z.string().min(1),
  userId: z.string().min(1),
  name: z.string().min(1),
  mode: SpaceModeSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Space = z.infer<typeof SpaceSchema>;

export const SpaceTitleSchema = z.object({
  id: z.string().min(1),
  spaceId: z.string().min(1),
  userId: z.string().min(1),
  tmdbId: z.number().int().positive().nullable(),
  tvmazeId: z.number().int().positive().nullable(),
  wikipediaSlug: z.string().min(1).nullable(),
  mediaType: MediaTypeSchema,
  title: z.string().min(1),
  releaseYear: z.number().int().nullable(),
  watchOrder: z.number().int().min(0),
  totalSeasons: NonNegativeIntSchema,
  episodeCounts: z.record(z.string(), z.number().int().min(0)),
});
export type SpaceTitle = z.infer<typeof SpaceTitleSchema>;

export const EntitySchema = z.object({
  id: z.string().min(1),
  spaceId: z.string().min(1),
  userId: z.string().min(1),
  dedupKey: z.string().min(1),
  kind: EntityKindSchema,
  lane: EntityLaneSchema,
  name: z.string().min(1),
  subtitle: z.string().nullable(),
  actorName: z.string().nullable(),
  tmdbPersonId: z.number().int().positive().nullable(),
  actorProfilePath: z.string().nullable(),
  department: z.string().nullable(),
  debutTitleId: z.string().min(1),
  debutSeason: NonNegativeIntSchema,
  debutEpisode: NonNegativeIntSchema,
  positionX: z.number().nullable(),
  positionY: z.number().nullable(),
  isManual: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Entity = z.infer<typeof EntitySchema>;

export const EntityFactSchema = z.object({
  id: z.string().min(1),
  entityId: z.string().min(1),
  spaceId: z.string().min(1),
  userId: z.string().min(1),
  dedupKey: z.string().min(1),
  layer: FactLayerSchema,
  content: z.string().min(1),
  confidence: ConfidenceSchema,
  sourceTitleId: z.string().min(1),
  sourceSeason: NonNegativeIntSchema,
  sourceEpisode: NonNegativeIntSchema,
  sourceTimestamp: z.string().nullable(),
  sourceUrl: z.string().nullable(),
  sourceLabel: z.string().nullable(),
  isManual: z.boolean(),
  createdAt: z.string(),
});
export type EntityFact = z.infer<typeof EntityFactSchema>;

export const EdgeSchema = z.object({
  id: z.string().min(1),
  spaceId: z.string().min(1),
  userId: z.string().min(1),
  dedupKey: z.string().min(1),
  fromEntityId: z.string().min(1),
  toEntityId: z.string().min(1),
  label: z.string().min(1),
  explanation: z.string().nullable(),
  confidence: ConfidenceSchema,
  sourceTitleId: z.string().min(1),
  sourceSeason: NonNegativeIntSchema,
  sourceEpisode: NonNegativeIntSchema,
  sourceUrl: z.string().nullable(),
  isManual: z.boolean(),
});
export type Edge = z.infer<typeof EdgeSchema>;

export const TimelineBeatSchema = z.object({
  id: z.string().min(1),
  spaceId: z.string().min(1),
  userId: z.string().min(1),
  dedupKey: z.string().min(1),
  titleId: z.string().min(1),
  season: NonNegativeIntSchema,
  episode: NonNegativeIntSchema,
  chronologyIndex: z.number(),
  title: z.string().min(1),
  summary: z.string().min(1),
  subtext: z.string().nullable(),
  causeBeatId: z.string().nullable(),
  linkedEntityIds: z.array(z.string().min(1)),
  confidence: ConfidenceSchema,
  sourceUrl: z.string().nullable(),
  isManual: z.boolean(),
});
export type TimelineBeat = z.infer<typeof TimelineBeatSchema>;

export const SpaceBriefingSchema = z.object({
  id: z.string().min(1),
  spaceId: z.string().min(1),
  userId: z.string().min(1),
  titleId: z.string().min(1),
  season: NonNegativeIntSchema,
  episode: NonNegativeIntSchema,
  mode: SpaceModeSchema,
  summary: z.string().min(1),
  watchOrderNotes: z.string().nullable(),
  spotlightEntityIds: z.array(z.string().min(1)),
  sourceUrl: z.string().nullable(),
  isManual: z.boolean(),
  updatedAt: z.string(),
});
export type SpaceBriefing = z.infer<typeof SpaceBriefingSchema>;

export const AuthConfigSchema = z.object({
  registrationMode: RegistrationModeSchema,
  supabaseUrl: z.string(),
  supabaseAnonKey: z.string(),
});
export type AuthConfig = z.infer<typeof AuthConfigSchema>;

export interface CuratedModel {
  readonly id: string;
  readonly label: string;
  readonly recommended?: boolean;
}

export const CURATED_MODELS: Readonly<Record<AiProviderId, readonly CuratedModel[]>> = {
  anthropic: [
    { id: 'claude-sonnet-5-6', label: 'Claude Sonnet 5.6', recommended: true },
    { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5' },
  ],
  openai: [
    { id: 'gpt-6.1-terra', label: 'GPT-6.1 Terra', recommended: true },
    { id: 'gpt-6-luna', label: 'GPT-6 Luna' },
  ],
  google: [
    { id: 'gemini-helium', label: 'Gemini Helium', recommended: true },
    { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite' },
  ],
};
