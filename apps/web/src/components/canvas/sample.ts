/** Made-up story for the development page and tests. No real film, no real people. */
import type { Confidence, Edge, Entity, EntityFact, EntityKind, EntityLane, FactLayer } from '@subtext/shared';

export interface SampleGraph {
  entities: Entity[];
  facts: EntityFact[];
  edges: Edge[];
}

const LANE_OF: Record<EntityKind, EntityLane> = {
  character: 'characters',
  faction: 'factions_places',
  place: 'factions_places',
  turning_point: 'turning_points',
  subtext: 'subtext_motifs',
  motif: 'subtext_motifs',
  glossary: 'glossary',
};

const base = { spaceId: 'sample', userId: 'sample' };
const stamp = '2026-01-01T00:00:00Z';

export function sampleEntity(id: string, kind: EntityKind, name: string, extra: Partial<Entity> = {}): Entity {
  return {
    ...base,
    id,
    dedupKey: id,
    kind,
    lane: LANE_OF[kind],
    name,
    subtitle: null,
    actorName: null,
    tmdbPersonId: null,
    actorProfilePath: null,
    department: null,
    debutTitleId: 'title',
    debutSeason: 1,
    debutEpisode: 1,
    positionX: null,
    positionY: null,
    isManual: false,
    createdAt: stamp,
    updatedAt: stamp,
    ...extra,
  };
}

export function sampleEdge(id: string, from: string, to: string, label: string, episode = 1): Edge {
  return {
    ...base,
    id,
    dedupKey: id,
    fromEntityId: from,
    toEntityId: to,
    label,
    explanation: null,
    confidence: 'confirmed',
    sourceTitleId: 'title',
    sourceSeason: 1,
    sourceEpisode: episode,
    sourceUrl: null,
    isManual: false,
  };
}

function fact(
  entityId: string,
  layer: FactLayer,
  content: string,
  confidence: Confidence = 'confirmed',
  episode = 1,
): EntityFact {
  const id = `${entityId}-${layer}-${episode}`;
  return {
    ...base,
    id,
    entityId,
    dedupKey: id,
    layer,
    content,
    confidence,
    sourceTitleId: 'title',
    sourceSeason: 1,
    sourceEpisode: episode,
    sourceTimestamp: layer === 'on_screen' ? '18:40' : null,
    sourceUrl: null,
    sourceLabel: layer === 'subtext' ? 'User note' : null,
    isManual: false,
    createdAt: stamp,
  };
}

const smallEntities = [
  sampleEntity('ines', 'character', 'Ines Marrow', { actorName: 'R. Holt', subtitle: 'Night ferry pilot' }),
  sampleEntity('tobiah', 'character', 'Tobiah Fenn', { actorName: 'M. Okafor' }),
  sampleEntity('warden', 'character', 'Warden Sable', { actorName: 'L. Brandt' }),
  sampleEntity('pim', 'character', 'Pim', { actorName: 'J. Arlo', debutEpisode: 2 }),
  sampleEntity('guild', 'faction', 'The Lantern Guild', { subtitle: 'Keeps the harbour lights' }),
  sampleEntity('quay', 'place', 'Salt Quay', { subtitle: 'Where the night ferry docks' }),
  sampleEntity('archive', 'place', 'The Drowned Archive', { subtitle: 'Records below the tide line', debutEpisode: 2 }),
  sampleEntity('lamp', 'turning_point', 'The Lamp Goes Dark', { subtitle: 'First night without a signal' }),
  sampleEntity('ledger', 'turning_point', 'A Page Torn From the Ledger', { subtitle: 'Found in the pilot house', debutEpisode: 3 }),
  sampleEntity('oath', 'turning_point', 'Oath at Low Water', { subtitle: 'Tobiah swears to the Guild', debutEpisode: 4 }),
  sampleEntity('light', 'motif', 'Unanswered Signals', { subtitle: 'Every call gets one blink' }),
  sampleEntity('debt', 'subtext', 'Safety Bought With Silence', { subtitle: 'What the town will not ask' }),
  sampleEntity('tide', 'subtext', 'The Warden Remembers the Flood', { subtitle: 'An unconfirmed theory', debutEpisode: 4 }),
  sampleEntity('coat', 'motif', 'The Borrowed Coat', { subtitle: 'Who wears it changes', debutEpisode: 2 }),
];

export const SMALL_SAMPLE: SampleGraph = {
  entities: smallEntities,
  facts: [
    fact('ines', 'visual_cue', 'Oilskin coat two sizes too large, cropped grey hair, a brass key on a red cord.'),
    fact('ines', 'on_screen', 'Takes over the night ferry after the old pilot vanishes, and keeps his logbook unread for a week.'),
    fact('ines', 'subtext', 'The ferry is not a job for Ines. It is the one place where nobody asks where she was during the flood.', 'interpretation', 3),
    fact('warden', 'on_screen', 'Orders the harbour lights out without giving a reason.'),
    fact('tide', 'subtext', 'Sable may be the only one who kept her memory of the night the water came in.', 'interpretation', 4),
  ],
  edges: [
    sampleEdge('e1', 'ines', 'quay', 'pilots from'),
    sampleEdge('e2', 'ines', 'tobiah', 'distrusts'),
    sampleEdge('e3', 'ines', 'tobiah', 'confides in', 3),
    sampleEdge('e4', 'warden', 'ines', 'watches'),
    sampleEdge('e5', 'ines', 'ledger', 'finds', 3),
    sampleEdge('e6', 'ines', 'coat', 'wears', 2),
    sampleEdge('e7', 'pim', 'ines', 'warns', 2),
    sampleEdge('e8', 'warden', 'guild', 'leads'),
    sampleEdge('e9', 'warden', 'lamp', 'ordered'),
    sampleEdge('e10', 'tobiah', 'oath', 'swears', 4),
    sampleEdge('e11', 'guild', 'lamp', 'tends'),
    sampleEdge('e12', 'archive', 'ledger', 'holds', 3),
    sampleEdge('e13', 'lamp', 'light', 'starts'),
    sampleEdge('e14', 'oath', 'debt', 'seals', 4),
    sampleEdge('e15', 'warden', 'tide', 'haunted by', 4),
    sampleEdge('e16', 'pim', 'archive', 'hides in', 2),
    sampleEdge('e17', 'guild', 'debt', 'trades in', 2),
    sampleEdge('e18', 'quay', 'light', 'faces'),
  ],
};

const FIRST = ['Ada', 'Bram', 'Cora', 'Dov', 'Elin', 'Fitz', 'Greta', 'Hale', 'Ilse', 'Joss', 'Kesh', 'Lio', 'Mara', 'Nils', 'Orla'];
const PLACES = ['Mill', 'Chapel', 'Breakwater', 'Cistern', 'Orchard', 'Customs House', 'Signal Tower', 'Net Loft', 'Causeway', 'Bell Yard', 'Salt Pans', 'Infirmary', 'School', 'Boatyard', 'Market'];

function makeLarge(): SampleGraph {
  const groups: [string, EntityKind, (i: number) => string][] = [
    ['c', 'character', (i) => `${FIRST[i]} Varley`],
    ['p', 'place', (i) => `The ${PLACES[i]}`],
    ['t', 'turning_point', (i) => `Night at the ${PLACES[i]}`],
    ['s', 'motif', (i) => `What the ${PLACES[i]} Keeps`],
  ];
  const entities = groups.flatMap(([prefix, kind, name]) =>
    FIRST.map((_, i) => sampleEntity(`${prefix}${i}`, kind, name(i), { debutEpisode: 1 + (i % 4) })),
  );
  // 90 distinct pairs: mostly neighbouring lanes, some within a lane and some across several.
  const shapes: [number, number, number][] = [
    [0, 1, 0], [0, 1, 4], [1, 2, 1], [2, 3, 2], [0, 2, 7], [0, 0, 3],
  ];
  const labels = ['knows', 'guards', 'hides', 'follows', 'owes', 'recalls'];
  const edges = shapes.flatMap(([from, to, offset], s) =>
    FIRST.map((_, i) =>
      sampleEdge(`l${s}-${i}`, `${groups[from]![0]}${i}`, `${groups[to]![0]}${(i + offset) % 15}`, labels[(s + i) % 6]!, 1 + (i % 4)),
    ),
  );
  const facts = entities.filter((_, i) => i % 7 === 0).map((e) => fact(e.id, 'subtext', 'A reading nobody has confirmed yet.', 'interpretation'));
  return { entities, facts, edges };
}

export const LARGE_SAMPLE: SampleGraph = makeLarge();
