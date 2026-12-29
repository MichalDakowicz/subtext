import type {
  Confidence,
  SpaceMode,
  VisibleBeat,
  VisibleBriefing,
  VisibleEntity,
  VisibleFact,
} from '@subtext/shared';
import type { TitleOrder } from '../../components/canvas/graph';

interface Place {
  titleId: string;
  season: number;
  episode: number;
}

export interface Line {
  id: string;
  text: string;
  confidence: Confidence;
  sourceLabel: string | null;
  sourceUrl: string | null;
  sourceTimestamp: string | null;
  /** What it meant, not what was seen. */
  meant?: boolean;
}

/** One thing from one episode: what was on screen beside what it meant. */
export interface Note extends Place {
  id: string;
  name: string;
  /** The node to show on the graph, if there is one. */
  entityId: string | null;
  seen: Line[];
  meant: Line[];
}

export interface Motif {
  entity: VisibleEntity;
  places: (Place & { lines: Line[] })[];
}

const isSpecial = ({ season, episode }: { season: number; episode: number }) => season === 0 && episode > 0;

/** The one briefing to read: the latest of the chosen title, else the latest there is. They come in episode order. */
export function pickBriefing(
  briefings: readonly VisibleBriefing[],
  mode: SpaceMode,
  titleId: string | undefined,
): VisibleBriefing | undefined {
  const ofMode = briefings.filter((briefing) => briefing.mode === mode);
  const own = ofMode.filter((briefing) => briefing.titleId === titleId);
  const pool = own.length > 0 ? own : ofMode;
  return [...pool].reverse().find((briefing) => !isSpecial(briefing)) ?? pool.at(-1);
}

/** The node a beat opens: its turning point, else the first thing on the canvas it involves. */
export function graphNodeOf(beat: VisibleBeat, onCanvas: ReadonlyMap<string, VisibleEntity>): string | null {
  const linked = beat.linkedEntityIds.flatMap((id) => onCanvas.get(id) ?? []);
  return (linked.find((entity) => entity.kind === 'turning_point') ?? linked[0])?.id ?? null;
}

const factLine = (fact: VisibleFact): Line => ({
  id: fact.id,
  text: fact.content,
  confidence: fact.confidence,
  sourceLabel: fact.sourceLabel,
  sourceUrl: fact.sourceUrl,
  sourceTimestamp: fact.sourceTimestamp,
  meant: fact.layer === 'subtext',
});

const beatLine = (beat: VisibleBeat, id: string, text: string): Line => ({
  id,
  text,
  confidence: beat.confidence,
  sourceLabel: null,
  sourceUrl: beat.sourceUrl,
  sourceTimestamp: null,
});

const placeKey = (place: Place) => `${place.titleId}:${place.season}:${place.episode}`;

function factsByPlace(facts: readonly VisibleFact[]): [Place, VisibleFact[]][] {
  const places = new Map<string, [Place, VisibleFact[]]>();
  for (const fact of facts) {
    const place = { titleId: fact.sourceTitleId, season: fact.sourceSeason, episode: fact.sourceEpisode };
    const found = places.get(placeKey(place));
    if (found) found[1].push(fact);
    else places.set(placeKey(place), [place, [fact]]);
  }
  return [...places.values()];
}

/** The latest episode first: that is the one just watched. */
const latestFirst = (order: TitleOrder) => (a: Place, b: Place) =>
  (order[b.titleId] ?? 0) - (order[a.titleId] ?? 0) ||
  Number(isSpecial(b)) - Number(isSpecial(a)) ||
  b.season - a.season ||
  b.episode - a.episode;

/** Everything that has a meaning written down. Motifs are not here, they have a list of their own. */
export function debriefNotes(
  entities: readonly VisibleEntity[],
  beats: readonly VisibleBeat[],
  order: TitleOrder,
): Note[] {
  const onCanvas = new Map(entities.map((entity) => [entity.id, entity]));
  const ofBeats: Note[] = beats.flatMap((beat) =>
    beat.subtext
      ? [
          {
            id: beat.id,
            name: beat.title,
            entityId: graphNodeOf(beat, onCanvas),
            titleId: beat.titleId,
            season: beat.season,
            episode: beat.episode,
            seen: [beatLine(beat, `${beat.id}:seen`, beat.summary)],
            meant: [beatLine(beat, `${beat.id}:meant`, beat.subtext)],
          },
        ]
      : [],
  );
  const ofEntities: Note[] = entities
    .filter((entity) => entity.kind !== 'motif')
    .flatMap((entity) =>
      factsByPlace(entity.facts).flatMap(([place, facts]) => {
        const meant = facts.filter((fact) => fact.layer === 'subtext').map(factLine);
        if (meant.length === 0) return [];
        const seen = facts.filter((fact) => fact.layer !== 'subtext').map(factLine);
        const id = `${entity.id}:${placeKey(place)}`;
        return [{ id, name: entity.name, entityId: entity.id, ...place, seen, meant }];
      }),
    );
  // Within an episode the ones that have something to point at on screen come first.
  return [...ofBeats, ...ofEntities].sort(
    (a, b) => latestFirst(order)(a, b) || Number(b.seen.length > 0) - Number(a.seen.length > 0),
  );
}

/** Each motif with every place it appears: its facts and the beats that involve it, in story order. */
export function motifsOf(
  entities: readonly VisibleEntity[],
  beats: readonly VisibleBeat[],
  order: TitleOrder,
): Motif[] {
  return entities
    .filter((entity) => entity.kind === 'motif')
    .map((entity) => {
      const places = new Map<string, Motif['places'][number]>();
      const add = (place: Place, line: Line) => {
        const found = places.get(placeKey(place));
        if (found) found.lines.push(line);
        else places.set(placeKey(place), { ...place, lines: [line] });
      };
      for (const [place, facts] of factsByPlace(entity.facts)) {
        // What was seen first, then what it meant.
        facts.map(factLine).sort((a, b) => Number(a.meant) - Number(b.meant)).forEach((line) => add(place, line));
      }
      for (const beat of beats) {
        if (!beat.linkedEntityIds.includes(entity.id)) continue;
        const { titleId, season, episode } = beat;
        add({ titleId, season, episode }, beatLine(beat, beat.id, beat.summary));
      }
      return { entity, places: [...places.values()].sort((a, b) => latestFirst(order)(b, a)) };
    });
}
