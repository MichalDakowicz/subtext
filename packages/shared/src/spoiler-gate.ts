import type {
  Edge,
  Entity,
  EntityFact,
  FactTag,
  MediaType,
  ProgressCoord,
  SpaceBriefing,
  TimelineBeat,
} from './contracts.js';

export type NumericCoord = readonly [season: number, episode: number];

export const NOT_STARTED_COORD: NumericCoord = [0, 0];
export const WATCHED_MOVIE_COORD: NumericCoord = [1, 1];
export const WATCHED_TV_COORD: NumericCoord = [9999, 9999];

export type ProgressInput = Pick<ProgressCoord, 'status' | 'season' | 'episode'> & {
  readonly mediaType?: MediaType;
};

export type ProgressLookup =
  | ReadonlyMap<string, ProgressInput>
  | Readonly<Record<string, ProgressInput>>;

function isNonNegativeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

export function compareNumericCoords(a: NumericCoord, b: NumericCoord): number {
  if (a[0] !== b[0]) {
    return a[0] - b[0];
  }
  return a[1] - b[1];
}

export function progressToNumericCoord(
  progress: ProgressInput,
  mediaType?: MediaType,
): NumericCoord {
  if (progress.status === 'not_started') {
    return NOT_STARTED_COORD;
  }

  const resolvedMediaType = mediaType ?? progress.mediaType;

  if (progress.status === 'watched') {
    if (resolvedMediaType === 'movie') {
      return WATCHED_MOVIE_COORD;
    }
    if (resolvedMediaType === 'tv') {
      return WATCHED_TV_COORD;
    }
    // Fallback when mediaType is omitted: DB stores (1, 1) for watched movies and (9999, 9999) for watched TV.
    if (progress.season === 1 && progress.episode === 1) {
      return WATCHED_MOVIE_COORD;
    }
    return WATCHED_TV_COORD;
  }

  // in_progress: fail closed to (0, 0) if coordinates are malformed
  if (!isNonNegativeInt(progress.season) || !isNonNegativeInt(progress.episode)) {
    return NOT_STARTED_COORD;
  }
  return [progress.season, progress.episode];
}

function getProgressForTitle(
  progressByTitle: ProgressLookup,
  titleId: string,
): ProgressInput | undefined {
  if (progressByTitle instanceof Map) {
    return progressByTitle.get(titleId);
  }
  if (Object.prototype.hasOwnProperty.call(progressByTitle, titleId)) {
    return (progressByTitle as Readonly<Record<string, ProgressInput>>)[titleId];
  }
  return undefined;
}

export function isFactVisible(
  tag: Partial<FactTag> | null | undefined,
  progressByTitle: ProgressLookup,
): boolean {
  if (!tag || typeof tag.sourceTitleId !== 'string' || tag.sourceTitleId.length === 0) {
    return false;
  }
  if (!isNonNegativeInt(tag.sourceSeason) || !isNonNegativeInt(tag.sourceEpisode)) {
    return false;
  }

  const progress = getProgressForTitle(progressByTitle, tag.sourceTitleId);
  if (!progress) {
    return false;
  }

  // A special: nobody knows when it is seen, so it waits until the whole series is.
  if (tag.sourceSeason === 0 && tag.sourceEpisode > 0 && progress.status !== 'watched') {
    return false;
  }

  const limit = progressToNumericCoord(progress);
  return compareNumericCoords([tag.sourceSeason, tag.sourceEpisode], limit) <= 0;
}

export const isVisibleAtProgress = isFactVisible;

export interface SpoilerGraphInput<
  TEntity extends Pick<Entity, 'id' | 'debutTitleId' | 'debutSeason' | 'debutEpisode'> = Entity,
  TFact extends Pick<EntityFact, 'entityId' | 'sourceTitleId' | 'sourceSeason' | 'sourceEpisode'> = EntityFact,
  TEdge extends Pick<Edge, 'fromEntityId' | 'toEntityId' | 'sourceTitleId' | 'sourceSeason' | 'sourceEpisode'> = Edge,
  TBeat extends Pick<TimelineBeat, 'id' | 'titleId' | 'season' | 'episode' | 'causeBeatId' | 'linkedEntityIds'> = TimelineBeat,
  TBriefing extends Pick<SpaceBriefing, 'titleId' | 'season' | 'episode' | 'spotlightEntityIds'> = SpaceBriefing,
> {
  readonly entities: readonly TEntity[];
  readonly facts: readonly TFact[];
  readonly edges: readonly TEdge[];
  readonly beats?: readonly TBeat[];
  readonly briefings?: readonly TBriefing[];
  readonly progressByTitle: ProgressLookup;
}

export interface SpoilerGraphResult<
  TEntity,
  TFact,
  TEdge,
  TBeat,
  TBriefing,
> {
  readonly entities: TEntity[];
  readonly facts: TFact[];
  readonly edges: TEdge[];
  readonly beats: TBeat[];
  readonly briefings: TBriefing[];
}

export function filterSpoilerSafeGraph<
  TEntity extends Pick<Entity, 'id' | 'debutTitleId' | 'debutSeason' | 'debutEpisode'>,
  TFact extends Pick<EntityFact, 'entityId' | 'sourceTitleId' | 'sourceSeason' | 'sourceEpisode'>,
  TEdge extends Pick<Edge, 'fromEntityId' | 'toEntityId' | 'sourceTitleId' | 'sourceSeason' | 'sourceEpisode'>,
  TBeat extends Pick<TimelineBeat, 'id' | 'titleId' | 'season' | 'episode' | 'causeBeatId' | 'linkedEntityIds'>,
  TBriefing extends Pick<SpaceBriefing, 'titleId' | 'season' | 'episode' | 'spotlightEntityIds'>,
>(
  input: SpoilerGraphInput<TEntity, TFact, TEdge, TBeat, TBriefing>,
): SpoilerGraphResult<TEntity, TFact, TEdge, TBeat, TBriefing> {
  const { entities, facts, edges, beats = [], briefings = [], progressByTitle } = input;

  const candidateVisibleFacts = facts.filter((fact) =>
    isFactVisible(
      {
        sourceTitleId: fact.sourceTitleId,
        sourceSeason: fact.sourceSeason,
        sourceEpisode: fact.sourceEpisode,
      },
      progressByTitle,
    ),
  );

  const entityIdsWithVisibleFact = new Set(candidateVisibleFacts.map((fact) => fact.entityId));

  const visibleEntities = entities.filter((entity) => {
    const debutVisible = isFactVisible(
      {
        sourceTitleId: entity.debutTitleId,
        sourceSeason: entity.debutSeason,
        sourceEpisode: entity.debutEpisode,
      },
      progressByTitle,
    );
    return debutVisible || entityIdsWithVisibleFact.has(entity.id);
  });

  const visibleEntityIds = new Set(visibleEntities.map((entity) => entity.id));

  const visibleFacts = candidateVisibleFacts.filter((fact) =>
    visibleEntityIds.has(fact.entityId),
  );

  const visibleEdges = edges.filter(
    (edge) =>
      visibleEntityIds.has(edge.fromEntityId) &&
      visibleEntityIds.has(edge.toEntityId) &&
      isFactVisible(
        {
          sourceTitleId: edge.sourceTitleId,
          sourceSeason: edge.sourceSeason,
          sourceEpisode: edge.sourceEpisode,
        },
        progressByTitle,
      ),
  );

  const rawVisibleBeats = beats.filter((beat) =>
    isFactVisible(
      {
        sourceTitleId: beat.titleId,
        sourceSeason: beat.season,
        sourceEpisode: beat.episode,
      },
      progressByTitle,
    ),
  );

  const visibleBeatIds = new Set(rawVisibleBeats.map((beat) => beat.id));
  const visibleBeats = rawVisibleBeats.map((beat) => ({
    ...beat,
    causeBeatId:
      beat.causeBeatId !== null && visibleBeatIds.has(beat.causeBeatId)
        ? beat.causeBeatId
        : null,
    linkedEntityIds: beat.linkedEntityIds.filter((entityId) =>
      visibleEntityIds.has(entityId),
    ),
  }));

  const visibleBriefings = briefings
    .filter((briefing) =>
      isFactVisible(
        {
          sourceTitleId: briefing.titleId,
          sourceSeason: briefing.season,
          sourceEpisode: briefing.episode,
        },
        progressByTitle,
      ),
    )
    .map((briefing) => ({
      ...briefing,
      spotlightEntityIds: briefing.spotlightEntityIds.filter((entityId) =>
        visibleEntityIds.has(entityId),
      ),
    }));

  return {
    entities: visibleEntities,
    facts: visibleFacts,
    edges: visibleEdges,
    beats: visibleBeats,
    briefings: visibleBriefings,
  };
}
