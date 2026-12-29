import { describe, expect, it } from 'vitest';
import {
  filterSpoilerSafeGraph,
  isFactVisible,
  progressToNumericCoord,
  type Edge,
  type Entity,
  type EntityFact,
  type ProgressInput,
  type SpaceBriefing,
  type TimelineBeat,
} from './index.js';

const BASE_META = {
  spaceId: 'space-1',
  userId: 'user-1',
  isManual: false,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
} as const;

const makeEntity = (
  o: Partial<Entity> & Pick<Entity, 'id' | 'name' | 'debutTitleId'>,
): Entity => ({
  ...BASE_META,
  dedupKey: o.id,
  kind: 'character',
  lane: 'characters',
  subtitle: null,
  actorName: null,
  tmdbPersonId: null,
  actorProfilePath: null,
  department: null,
  debutSeason: 1,
  debutEpisode: 1,
  positionX: null,
  positionY: null,
  ...o,
});

const makeFact = (
  o: Partial<EntityFact> & Pick<EntityFact, 'id' | 'entityId' | 'sourceTitleId'>,
): EntityFact => ({
  spaceId: BASE_META.spaceId,
  userId: BASE_META.userId,
  dedupKey: o.id,
  layer: 'on_screen',
  content: 'Observed detail',
  confidence: 'confirmed',
  sourceSeason: 1,
  sourceEpisode: 1,
  sourceTimestamp: null,
  sourceUrl: null,
  sourceLabel: null,
  isManual: false,
  createdAt: BASE_META.createdAt,
  ...o,
});

const makeEdge = (
  o: Partial<Edge> & Pick<Edge, 'id' | 'fromEntityId' | 'toEntityId' | 'sourceTitleId'>,
): Edge => ({
  spaceId: BASE_META.spaceId,
  userId: BASE_META.userId,
  dedupKey: o.id,
  label: 'linked to',
  explanation: null,
  confidence: 'confirmed',
  sourceSeason: 1,
  sourceEpisode: 1,
  sourceUrl: null,
  isManual: false,
  ...o,
});

const makeBeat = (o: Partial<TimelineBeat> & Pick<TimelineBeat, 'id' | 'titleId'>): TimelineBeat => ({
  spaceId: BASE_META.spaceId,
  userId: BASE_META.userId,
  dedupKey: o.id,
  season: 1,
  episode: 1,
  chronologyIndex: 1,
  title: 'Beat title',
  summary: 'Beat summary',
  subtext: null,
  causeBeatId: null,
  linkedEntityIds: [],
  confidence: 'confirmed',
  sourceUrl: null,
  isManual: false,
  ...o,
});

const makeBriefing = (
  o: Partial<SpaceBriefing> & Pick<SpaceBriefing, 'id' | 'titleId'>,
): SpaceBriefing => ({
  spaceId: BASE_META.spaceId,
  userId: BASE_META.userId,
  season: 0,
  episode: 0,
  mode: 'prepare',
  summary: 'Spoiler-safe premise',
  watchOrderNotes: null,
  spotlightEntityIds: [],
  sourceUrl: null,
  isManual: false,
  updatedAt: BASE_META.updatedAt,
  ...o,
});

describe('progressToNumericCoord', () => {
  it('maps not_started, movie watched, TV in_progress, and TV watched to exact numeric bounds', () => {
    expect(
      progressToNumericCoord({ status: 'not_started', season: 3, episode: 9, mediaType: 'tv' }),
    ).toEqual([0, 0]);
    expect(
      progressToNumericCoord({ status: 'watched', season: 0, episode: 0, mediaType: 'movie' }),
    ).toEqual([1, 1]);
    expect(
      progressToNumericCoord({ status: 'in_progress', season: 2, episode: 4, mediaType: 'tv' }),
    ).toEqual([2, 4]);
    expect(
      progressToNumericCoord({ status: 'watched', season: 1, episode: 1, mediaType: 'tv' }),
    ).toEqual([9999, 9999]);
  });
});

describe('spoiler-gate leak prevention', () => {
  it('prevents movie plot spoilers at not_started while revealing (0,0) premise and unlocking (1,1) once watched', () => {
    const filmId = 'film-dune-1';
    const premiseBriefing = makeBriefing({ id: 'brief-premise', titleId: filmId, season: 0, episode: 0 });
    const endingBeat = makeBeat({ id: 'beat-ending', titleId: filmId, season: 1, episode: 1 });
    const paul = makeEntity({ id: 'ent-paul', name: 'Paul', debutTitleId: filmId, debutSeason: 0, debutEpisode: 0 });
    const preWatchFact = makeFact({ id: 'fact-premise', entityId: paul.id, sourceTitleId: filmId, sourceSeason: 0, sourceEpisode: 0 });
    const plotSpoilerFact = makeFact({ id: 'fact-spoiler', entityId: paul.id, sourceTitleId: filmId, sourceSeason: 1, sourceEpisode: 1 });

    const beforeWatch = filterSpoilerSafeGraph({
      entities: [paul],
      facts: [preWatchFact, plotSpoilerFact],
      edges: [],
      beats: [endingBeat],
      briefings: [premiseBriefing],
      progressByTitle: new Map<string, ProgressInput>([
        [filmId, { status: 'not_started', season: 0, episode: 0, mediaType: 'movie' }],
      ]),
    });
    expect(beforeWatch.entities.map((e) => e.id)).toEqual([paul.id]);
    expect(beforeWatch.facts.map((f) => f.id)).toEqual([preWatchFact.id]);
    expect(beforeWatch.beats).toEqual([]);
    expect(beforeWatch.briefings.map((b) => b.id)).toEqual([premiseBriefing.id]);

    const afterWatch = filterSpoilerSafeGraph({
      entities: [paul],
      facts: [preWatchFact, plotSpoilerFact],
      edges: [],
      beats: [endingBeat],
      briefings: [premiseBriefing],
      progressByTitle: new Map<string, ProgressInput>([
        [filmId, { status: 'watched', season: 1, episode: 1, mediaType: 'movie' }],
      ]),
    });
    expect(afterWatch.facts.map((f) => f.id)).toEqual([preWatchFact.id, plotSpoilerFact.id]);
    expect(afterWatch.beats.map((b) => b.id)).toEqual([endingBeat.id]);
  });

  it('catches TV rewind leaks by stripping S01 E05 twist facts while preserving the S01 E01 character', () => {
    const showId = 'tv-severance';
    const helly = makeEntity({ id: 'ent-helly', name: 'Helly R.', debutTitleId: showId, debutSeason: 1, debutEpisode: 1 });
    const e01Fact = makeFact({ id: 'fact-e01', entityId: helly.id, sourceTitleId: showId, sourceSeason: 1, sourceEpisode: 1 });
    const e05Fact = makeFact({ id: 'fact-e05', entityId: helly.id, sourceTitleId: showId, sourceSeason: 1, sourceEpisode: 5 });

    const beforeRewind = filterSpoilerSafeGraph({
      entities: [helly],
      facts: [e01Fact, e05Fact],
      edges: [],
      progressByTitle: { [showId]: { status: 'in_progress', season: 1, episode: 5, mediaType: 'tv' } },
    });
    expect(beforeRewind.facts.map((f) => f.id)).toEqual(['fact-e01', 'fact-e05']);

    const afterRewind = filterSpoilerSafeGraph({
      entities: [helly],
      facts: [e01Fact, e05Fact],
      edges: [],
      progressByTitle: { [showId]: { status: 'in_progress', season: 1, episode: 3, mediaType: 'tv' } },
    });
    expect(afterRewind.entities.map((e) => e.id)).toEqual(['ent-helly']);
    expect(afterRewind.facts.map((f) => f.id)).toEqual(['fact-e01']);
  });

  it('enforces multi-title franchise isolation so finishing Film 1 never leaks unwatched Spin-Off S01 E01', () => {
    const filmId = 'film-original';
    const spinoffId = 'tv-spinoff';
    const sharedHero = makeEntity({ id: 'ent-hero', name: 'Hero', debutTitleId: filmId, debutSeason: 1, debutEpisode: 1 });
    const spinoffVillain = makeEntity({ id: 'ent-villain', name: 'Villain', debutTitleId: spinoffId, debutSeason: 1, debutEpisode: 1 });
    const filmFact = makeFact({ id: 'fact-film', entityId: sharedHero.id, sourceTitleId: filmId, sourceSeason: 1, sourceEpisode: 1 });
    const spinoffFact = makeFact({ id: 'fact-spinoff', entityId: sharedHero.id, sourceTitleId: spinoffId, sourceSeason: 1, sourceEpisode: 1 });

    const filtered = filterSpoilerSafeGraph({
      entities: [sharedHero, spinoffVillain],
      facts: [filmFact, spinoffFact],
      edges: [],
      progressByTitle: {
        [filmId]: { status: 'watched', season: 1, episode: 1, mediaType: 'movie' },
        [spinoffId]: { status: 'not_started', season: 0, episode: 0, mediaType: 'tv' },
      },
    });
    expect(filtered.entities.map((e) => e.id)).toEqual(['ent-hero']);
    expect(filtered.facts.map((f) => f.id)).toEqual(['fact-film']);
  });

  it('shows a special only when the series is marked watched, and the premise always', () => {
    const special = { sourceTitleId: 'tv-1', sourceSeason: 0, sourceEpisode: 2 };
    const at = (marker: ProgressInput) => ({ 'tv-1': { ...marker, mediaType: 'tv' as const } });
    const markers = [
      at({ status: 'not_started', season: 0, episode: 0 }),
      at({ status: 'in_progress', season: 0, episode: 5 }),
      at({ status: 'in_progress', season: 3, episode: 1 }),
      at({ status: 'watched', season: 9999, episode: 9999 }),
    ];
    expect(markers.map((marker) => isFactVisible(special, marker))).toEqual([false, false, false, true]);
    expect(markers.map((marker) => isFactVisible({ ...special, sourceEpisode: 0 }, marker))).toEqual([true, true, true, true]);
  });

  it('fails closed when a fact is missing a title, uses an unknown title, or has negative/non-integer episode tags', () => {
    const progress = new Map<string, ProgressInput>([
      ['tv-1', { status: 'watched', season: 9999, episode: 9999, mediaType: 'tv' }],
    ]);

    expect(isFactVisible(null, progress)).toBe(false);
    expect(isFactVisible(undefined, progress)).toBe(false);
    expect(isFactVisible({ sourceTitleId: '', sourceSeason: 0, sourceEpisode: 0 }, progress)).toBe(false);
    expect(isFactVisible({ sourceTitleId: 'unknown-title', sourceSeason: 0, sourceEpisode: 0 }, progress)).toBe(false);
    expect(isFactVisible({ sourceTitleId: 'tv-1', sourceSeason: -1, sourceEpisode: 1 }, progress)).toBe(false);
    expect(isFactVisible({ sourceTitleId: 'tv-1', sourceSeason: 1, sourceEpisode: -1 }, progress)).toBe(false);
    expect(isFactVisible({ sourceTitleId: 'tv-1', sourceSeason: 1.5, sourceEpisode: 1 }, progress)).toBe(false);
    expect(isFactVisible({ sourceTitleId: 'tv-1', sourceSeason: Number.NaN, sourceEpisode: 1 }, progress)).toBe(false);
  });

  it('hides edges whenever either endpoint entity is hidden even if the edge itself has a (0,0) tag', () => {
    const showId = 'tv-1';
    const visibleChar = makeEntity({ id: 'ent-visible', name: 'E01 Lead', debutTitleId: showId, debutSeason: 1, debutEpisode: 1 });
    const futureChar = makeEntity({ id: 'ent-future', name: 'S02 Reveal', debutTitleId: showId, debutSeason: 2, debutEpisode: 1 });
    const prematureEdge = makeEdge({
      id: 'edge-leaky',
      fromEntityId: visibleChar.id,
      toEntityId: futureChar.id,
      sourceTitleId: showId,
      sourceSeason: 0,
      sourceEpisode: 0,
    });

    const filtered = filterSpoilerSafeGraph({
      entities: [visibleChar, futureChar],
      facts: [],
      edges: [prematureEdge],
      progressByTitle: { [showId]: { status: 'in_progress', season: 1, episode: 2, mediaType: 'tv' } },
    });
    expect(filtered.entities.map((e) => e.id)).toEqual(['ent-visible']);
    expect(filtered.edges).toEqual([]);
  });

  it('strips post-marker linked entity and cause-beat IDs from visible beats and briefings', () => {
    const showId = 'tv-1';
    const e01Char = makeEntity({ id: 'ent-e01', name: 'Lead', debutTitleId: showId, debutSeason: 1, debutEpisode: 1 });
    const e08Char = makeEntity({ id: 'ent-e08', name: 'Twist', debutTitleId: showId, debutSeason: 1, debutEpisode: 8 });
    const beatE01 = makeBeat({ id: 'beat-e01', titleId: showId, season: 1, episode: 1, causeBeatId: 'beat-e08', linkedEntityIds: [e01Char.id, e08Char.id] });
    const beatE08 = makeBeat({ id: 'beat-e08', titleId: showId, season: 1, episode: 8 });
    const briefing = makeBriefing({ id: 'brief-e01', titleId: showId, season: 1, episode: 1, spotlightEntityIds: [e01Char.id, e08Char.id] });

    const filtered = filterSpoilerSafeGraph({
      entities: [e01Char, e08Char],
      facts: [],
      edges: [],
      beats: [beatE01, beatE08],
      briefings: [briefing],
      progressByTitle: { [showId]: { status: 'in_progress', season: 1, episode: 1, mediaType: 'tv' } },
    });
    expect(filtered.beats).toHaveLength(1);
    expect(filtered.beats[0]?.causeBeatId).toBeNull();
    expect(filtered.beats[0]?.linkedEntityIds).toEqual([e01Char.id]);
    expect(filtered.briefings[0]?.spotlightEntityIds).toEqual([e01Char.id]);
  });
});
