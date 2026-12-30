import {
  filterSpoilerSafeGraph,
  isVisibleAtProgress,
  type Edge,
  type Entity,
  type EntityFact,
  type ProgressCoord,
  type SpaceBriefing,
  type SpaceDetail,
  type TimelineBeat,
  type VisibleBeat,
  type VisibleBriefing,
  type VisibleEdge,
  type VisibleEntity,
  type VisibleFact,
} from '@subtext/shared';
import { linkedCards, showFaces } from './faces.js';

type Internal = 'spaceId' | 'userId' | 'dedupKey';

/** Everything in a space, also what is past the marker. Only `gateSpace` and the checks before a change may look at it. */
export interface SpaceContent {
  readonly space: SpaceDetail;
  readonly entities: readonly Omit<Entity, Internal | 'createdAt' | 'updatedAt'>[];
  readonly facts: readonly Omit<EntityFact, Internal | 'createdAt'>[];
  readonly edges: readonly Omit<Edge, Internal>[];
  readonly beats: readonly Omit<TimelineBeat, Internal>[];
  readonly briefings: readonly Omit<SpaceBriefing, 'spaceId' | 'userId' | 'updatedAt'>[];
  /** The cards of the cast sync, with the season from which each belongs to the main cast. Null: a guest. */
  readonly synced: ReadonlyMap<string, number | null>;
}

/** What the user may know. The lists are in story order: watch order of the title, season, episode, specials last. */
export interface VisibleSpace {
  readonly progress: ProgressCoord[];
  readonly locked: { titleId: string; count: number }[];
  /** The same, by the episode that shows them. Only for the tools of /mcp, so that nothing is researched twice. */
  readonly lockedEpisodes: { titleId: string; season: number; episode: number; count: number }[];
  /** The notes, as they were written. */
  readonly entities: VisibleEntity[];
  readonly facts: VisibleFact[];
  readonly edges: VisibleEdge[];
  readonly beats: VisibleBeat[];
  readonly briefings: VisibleBriefing[];
  /** For the user alone, never for an AI: `entities` with their faces, and the cards of the cast sync that no note is about. */
  readonly shown: VisibleEntity[];
  /** Those of these cards who are guests of an episode, up to here. */
  readonly guests: string[];
}

export type Tag = readonly [titleId: string, season: number, episode: number];

const debutTag = (row: Pick<Entity, 'debutTitleId' | 'debutSeason' | 'debutEpisode'>): Tag => [
  row.debutTitleId,
  row.debutSeason,
  row.debutEpisode,
];
const sourceTag = (row: Pick<Edge, 'sourceTitleId' | 'sourceSeason' | 'sourceEpisode'>): Tag => [
  row.sourceTitleId,
  row.sourceSeason,
  row.sourceEpisode,
];
const episodeTag = (row: Pick<TimelineBeat, 'titleId' | 'season' | 'episode'>): Tag => [
  row.titleId,
  row.season,
  row.episode,
];

/** The markers of a space, the way `isVisibleAtProgress` takes them. */
export function markersOf({ titles, progress }: SpaceDetail): ReadonlyMap<string, ProgressCoord> {
  const mediaTypes = new Map(titles.map((title) => [title.id, title.mediaType]));
  return new Map(
    progress.map((marker) => [marker.titleId, { ...marker, mediaType: mediaTypes.get(marker.titleId) }]),
  );
}

const isSpecial = ([, season, episode]: Tag) => season === 0 && episode > 0;

/** Watch order of the title, season, episode, specials last. */
export function storyOrder({ titles }: SpaceDetail): (a: Tag, b: Tag) => number {
  const place = new Map(titles.map((title, index) => [title.id, index]));
  return (a, b) =>
    place.get(a[0])! - place.get(b[0])! ||
    Number(isSpecial(a)) - Number(isSpecial(b)) ||
    a[1] - b[1] ||
    a[2] - b[2];
}

/**
 * The only way from the rows of a space to anything that leaves the server: routes, MCP and AI prompts.
 * Which rows are visible is decided by `filterSpoilerSafeGraph`. This takes out what the visible rows tell about hidden ones.
 */
export function gateSpace(content: SpaceContent): VisibleSpace {
  const { titles, progress } = content.space;
  const progressByTitle = markersOf(content.space);
  const visible = filterSpoilerSafeGraph({ ...content, progressByTitle });

  const compare = storyOrder(content.space);
  // The rows come in the order in which they were created, and in one place they stay in it.
  const inStoryOrder = <T>(rows: readonly T[], tagOf: (row: T) => Tag): T[] =>
    [...rows].sort((a, b) => compare(tagOf(a), tagOf(b)));

  const facts = inStoryOrder(visible.facts, sourceTag);
  const factsOf = new Map<string, VisibleFact[]>();
  for (const fact of facts) {
    factsOf.set(fact.entityId, [...(factsOf.get(fact.entityId) ?? []), fact]);
  }
  const cards = visible.entities.map((entity): VisibleEntity => {
    const own = factsOf.get(entity.id) ?? [];
    const card = {
      ...entity,
      // An interpretation only when nothing visible about it is confirmed. Without a visible fact, neither.
      confidence:
        own.length === 0
          ? null
          : own.every((fact) => fact.confidence === 'interpretation')
            ? ('interpretation' as const)
            : ('confirmed' as const),
      facts: own,
    };
    const [sourceTitleId, sourceSeason, sourceEpisode] = debutTag(entity);
    const first = own[0];
    if (!first || isVisibleAtProgress({ sourceTitleId, sourceSeason, sourceEpisode }, progressByTitle)) {
      return card;
    }
    // Known only through another title. These fields say what is known at the debut, and that is still ahead.
    return {
      ...card,
      subtitle: null,
      department: null,
      debutTitleId: first.sourceTitleId,
      debutSeason: first.sourceSeason,
      debutEpisode: first.sourceEpisode,
    };
  });

  const hiddenEntities = new Map(content.entities.map((entity) => [entity.id, entity]));
  cards.forEach((entity) => hiddenEntities.delete(entity.id));
  /** An edge can be reached itself and still wait for one of its ends. Then it is that title that hides it. */
  const edgeTag = (edge: SpaceContent['edges'][number]): Tag => {
    const [sourceTitleId, sourceSeason, sourceEpisode] = sourceTag(edge);
    const end = hiddenEntities.get(edge.fromEntityId) ?? hiddenEntities.get(edge.toEntityId);
    return end && isVisibleAtProgress({ sourceTitleId, sourceSeason, sourceEpisode }, progressByTitle)
      ? debutTag(end)
      : sourceTag(edge);
  };
  const isShown = new Set(
    [visible.entities, visible.facts, visible.edges, visible.beats, visible.briefings].flat().map((row) => row.id),
  );
  const tagsOfHidden = <T extends { id: string }>(rows: readonly T[], tagOf: (row: T) => Tag) =>
    rows.filter((row) => !isShown.has(row.id)).map(tagOf);
  const hidden = [
    // A card of the cast sync is no note to look forward to.
    ...tagsOfHidden(content.entities.filter(({ id }) => !content.synced.has(id)), debutTag),
    ...tagsOfHidden(content.facts, sourceTag),
    ...tagsOfHidden(content.edges, edgeTag),
    ...tagsOfHidden(content.beats, episodeTag),
    ...tagsOfHidden(content.briefings, episodeTag),
  ];
  const byEpisode = new Map<string, VisibleSpace['lockedEpisodes'][number]>();
  for (const [titleId, season, episode] of inStoryOrder(hidden, (tag) => tag)) {
    const key = `${titleId} ${season} ${episode}`;
    const count = (byEpisode.get(key)?.count ?? 0) + 1;
    byEpisode.set(key, { titleId, season, episode, count });
  }

  // A card of the sync with a note on it is one: main before this wrote them that way.
  const linked = linkedCards(visible);
  const isSynced = ({ id }: VisibleEntity) => content.synced.has(id) && !linked.has(id);
  const entities = cards.filter((card) => !isSynced(card));
  // Whoever joins the main cast in a later season is still a guest before it: anything else would tell.
  const isGuest = ({ id, debutTitleId }: VisibleEntity) => {
    const season = content.synced.get(id) ?? null;
    const tag = { sourceTitleId: debutTitleId, sourceSeason: season ?? 0, sourceEpisode: season ? 1 : 0 };
    return season === null || !isVisibleAtProgress(tag, progressByTitle);
  };

  return {
    progress,
    ...showFaces(entities, cards.filter(isSynced).map((card) => ({ card, isGuest: isGuest(card) })), compare),
    locked: titles.map(({ id }) => ({ titleId: id, count: hidden.filter(([titleId]) => titleId === id).length })),
    lockedEpisodes: [...byEpisode.values()],
    entities,
    facts,
    edges: inStoryOrder(visible.edges, sourceTag),
    beats: inStoryOrder(visible.beats, episodeTag),
    briefings: inStoryOrder(visible.briefings, episodeTag),
  };
}
