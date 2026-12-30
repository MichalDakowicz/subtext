export {
  AiProviderIdSchema,
  AuthConfigSchema,
  CURATED_MODELS,
  ConfidenceSchema,
  EdgeSchema,
  EntityFactSchema,
  EntityKindSchema,
  EntityLaneSchema,
  EntitySchema,
  FactLayerSchema,
  FactTagSchema,
  MediaTypeSchema,
  ProgressCoordSchema,
  ProgressStatusSchema,
  ProviderIdSchema,
  RegistrationModeSchema,
  SpaceBriefingSchema,
  SpaceModeSchema,
  SpaceSchema,
  SpaceTitleSchema,
  TimelineBeatSchema,
} from './contracts.js';

export type {
  AiProviderId,
  AuthConfig,
  Confidence,
  CuratedModel,
  Edge,
  Entity,
  EntityFact,
  EntityKind,
  EntityLane,
  FactLayer,
  FactTag,
  MediaType,
  ProgressCoord,
  ProgressStatus,
  ProviderId,
  RegistrationMode,
  Space,
  SpaceBriefing,
  SpaceMode,
  SpaceTitle,
  TimelineBeat,
} from './contracts.js';

export {
  NOT_STARTED_COORD,
  WATCHED_MOVIE_COORD,
  WATCHED_TV_COORD,
  compareNumericCoords,
  filterSpoilerSafeGraph,
  isFactVisible,
  isVisibleAtProgress,
  progressToNumericCoord,
} from './spoiler-gate.js';

export type {
  NumericCoord,
  ProgressInput,
  ProgressLookup,
  SpoilerGraphInput,
  SpoilerGraphResult,
} from './spoiler-gate.js';

export * from './api.js';
export * from './settings.js';
export * from './mcp.js';
export * from './research.js';
export * from './ask.js';
