import { describe, expect, it } from 'vitest';
import { confidenceOf, describeEdge, matchesConfidence, pairRelations } from './graph';
import { cardBox, insideBox, insideCard, linesCross, NODE_WIDTH, overlaps, tabBox, type Box, type Point } from './geometry';
import { focusOn } from './focus';
import { arrange, nameBox, nameSize, regionBoxes, tellsMore, withMoved, type Picture } from './layout';
import { mapAtRest } from './ranking';
import { LOOSE } from './regions';
import { routeEdges } from './routing';
import { LARGE_SAMPLE, sampleEdge, sampleEntity, SMALL_SAMPLE, type SampleGraph } from './sample';
import { densestPart, firstViewport, frame, INSPECTOR_SPACE, isInView } from './viewport';

const people = ['a', 'b'].map((id) => sampleEntity(id, 'character', id));

function overlapping(positions: ReadonlyMap<string, Point>): number {
  const all = [...positions.values()];
  return all.reduce((n, a, i) => n + all.slice(i + 1).filter((b) => overlaps(a, b)).length, 0);
}

/** What is visible at an episode, as the server sends it. */
function upTo(graph: SampleGraph, episode: number) {
  const entities = graph.entities.filter((entity) => entity.debutEpisode <= episode);
  return { entities, relations: pairRelations(entities, graph.edges.filter((edge) => edge.sourceEpisode <= episode)) };
}

const pictureOf = (graph: SampleGraph, episode = 99) => {
  const { entities, relations } = upTo(graph, episode);
  return arrange(entities, relations);
};

/** Five houses with a team each, a head everybody is linked to, and heads that know each other: 65 cards and 143 lines over four episodes. */
const DENSE: SampleGraph = (() => {
  const houses = [0, 1, 2, 3, 4];
  const entities = houses.flatMap((h) =>
    Array.from({ length: 13 }, (_, i) =>
      sampleEntity(`h${h}-${i}`, i === 1 ? 'faction' : i < 8 ? 'character' : 'motif', i === 1 ? `House ${h}` : `Card ${h} ${i}`, {
        department: i !== 1 && i < 8 ? `House ${h}` : null,
        debutEpisode: i < 3 ? 1 : 1 + ((i + h) % 4),
      }),
    ),
  );
  const debut = new Map(entities.map((entity) => [entity.id, entity.debutEpisode]));
  const pairs = houses.flatMap((h) => [
    ...Array.from({ length: 12 }, (_, i) => [`h${h}-${i + 1}`, `h${h}-0`]),
    ...Array.from({ length: 8 }, (_, i) => [`h${h}-${i + 2}`, `h${h}-${i + 4}`]),
    ...houses.filter((other) => other > h).map((other) => [`h${h}-0`, `h${other}-0`]),
    ...Array.from({ length: 7 }, (_, i) => [`h${h}-${i + 3}`, `h${(h + 1 + (i % 3)) % 5}-0`]),
  ]) as [string, string][];
  const edges = pairs.slice(0, 143).map(([a, b], i) => sampleEdge(`d${i}`, a, b, i % 3 ? 'knows' : 'is the sworn enemy of', Math.max(debut.get(a)!, debut.get(b)!)));
  return { entities, facts: [], edges };
})();

/** The map at rest, as the canvas draws it, on top of what is on the screen. */
function mapOf(graph: SampleGraph, episode = 99, before?: Picture) {
  const { entities, relations } = upTo(graph, episode);
  const picture = arrange(entities, relations, {}, before);
  const { cards } = picture;
  const names = new Map(entities.map((entity) => [entity.id, entity.name]));
  const grounds = regionBoxes(picture, cards).map((ground) => ({ ...ground, name: nameBox(ground, names.get(ground.name)!, nameSize(cards)) }));
  const { routes, more, ...ranking } = mapAtRest(relations, picture.regions, cards, grounds);
  const tabs = [...more].map(([id, count]) => tabBox(cards.get(id)!, count));
  return { relations, picture, cards, grounds, ranking, more, tabs, routes };
}

const runsThrough = (points: readonly Point[], { x, y, width, height }: Box) =>
  points.slice(1).some((point, i) => insideBox(points[i]!, point, x, y, x + width, y + height) !== null);
/** Whether a label, which stands around its middle, lies on a box. */
const liesOn = (label: Box, box: Box) =>
  Math.abs(label.x - box.x - box.width / 2) < (label.width + box.width) / 2 && Math.abs(label.y - box.y - box.height / 2) < (label.height + box.height) / 2;

describe('pairRelations', () => {
  it('draws the newest edge of a pair in either direction and keeps the rest as history', () => {
    const [relation, ...rest] = pairRelations(people, [
      sampleEdge('old', 'a', 'b', 'trusts', 2),
      sampleEdge('new', 'b', 'a', 'betrays', 10),
      sampleEdge('first', 'a', 'b', 'meets', 1),
    ]);
    expect(rest).toHaveLength(0);
    expect(relation!.edge.id).toBe('new');
    expect(relation!.history.map((edge) => edge.id)).toEqual(['old', 'first']);
  });

  it('counts a sequel as later than a higher episode of the first title', () => {
    const sequel = { ...sampleEdge('sequel', 'a', 'b', 'forgives', 1), sourceTitleId: 'two' };
    const [relation] = pairRelations(people, [sampleEdge('first', 'a', 'b', 'hates', 9), sequel], { title: 0, two: 1 });
    expect(relation!.edge.id).toBe('sequel');
  });

  it('drops an edge whose other end is not on the canvas', () => {
    expect(pairRelations(people, [sampleEdge('e', 'a', 'gone', 'knows')])).toEqual([]);
  });
});

describe('describeEdge', () => {
  it('reads the same direction from both ends', () => {
    const edge = sampleEdge('e', 'a', 'b', 'watches');
    const names = new Map([['a', 'Ines'], ['b', 'Sable']]);
    expect(describeEdge(edge, 'a', names).text).toBe('watches → Sable');
    expect(describeEdge(edge, 'b', names).text).toBe('Ines → watches');
    expect(describeEdge(edge, 'b', names).sentence).toBe('Ines watches Sable');
  });
});

describe('confidence of a card', () => {
  it('is none without a fact, and a filter keeps that card only as an end of a matching line', () => {
    const relations = pairRelations(people, [sampleEdge('e', 'a', 'b', 'knows')]);
    expect(confidenceOf([], 'a')).toBeNull();
    expect(matchesConfidence([], relations, 'a', 'confirmed')).toBe(true);
    expect(matchesConfidence([], relations, 'a', 'interpretation')).toBe(false);
    expect(matchesConfidence([], [], 'a', 'confirmed')).toBe(false);
  });
});

describe('arrange', () => {
  const spaces: [string, SampleGraph][] = [['a small space', SMALL_SAMPLE], ['60 cards and 90 lines', LARGE_SAMPLE], ['65 cards around five hubs', DENSE]];

  it('gives the same picture whatever order the server sends things in', () => {
    const { entities, relations } = upTo(DENSE, 99);
    const again = arrange([...entities].reverse(), [...relations].reverse());
    const first = arrange(entities, relations);
    expect([...again.cards].sort()).toEqual([...first.cards].sort());
    expect(again.regions.map(({ name }) => name).sort()).toEqual(first.regions.map(({ name }) => name).sort());
  });

  it.each(spaces)('never puts two cards on each other: %s', (_, graph) => {
    const { cards } = pictureOf(graph);
    expect(cards.size).toBe(graph.entities.length);
    expect(overlapping(cards)).toBe(0);
  });

  it.each(spaces)('leaves every card in its place and its region with each episode watched, but for the first link of one: %s', (_, graph) => {
    for (const episode of [1, 2, 3]) {
      const later = pictureOf(graph, episode + 1);
      for (const [id, place] of pictureOf(graph, episode).cards) {
        const now = later.cards.get(id)!;
        if (place.region === LOOSE && now.region !== LOOSE) continue;
        expect(now, id).toEqual(place);
      }
    }
  });

  it('does not move a card because its relation got another name later', () => {
    const entities = ['a', 'b', 'c'].map((id) => sampleEntity(id, 'character', id));
    const edges = [sampleEdge('one', 'a', 'b', 'knows'), sampleEdge('two', 'a', 'c', 'knows')];
    const renamed = [...edges, sampleEdge('later', 'b', 'a', 'has been lying all along to', 5)];
    expect(arrange(entities, pairRelations(entities, renamed))).toEqual(arrange(entities, pairRelations(entities, edges)));
  });

  it.each([['a small space', SMALL_SAMPLE], ['five hubs', DENSE]])('keeps the picture on screen when a note on an episode long seen is added: %s', (_, graph) => {
    const { entities, relations } = upTo(graph, 4);
    const before = arrange(entities, relations);
    const hub = graph.entities[0]!.id;
    const more = [...entities, sampleEntity('new', 'place', 'New'), sampleEntity('0first', 'character', 'First')];
    const edges = [...graph.edges, sampleEdge('new', 'new', hub, 'hides'), sampleEdge('first', '0first', hub, 'knows')];
    const after = arrange(more, pairRelations(more, edges), {}, before);
    for (const [id, { x, y, region }] of before.cards) expect(after.cards.get(id), id).toMatchObject({ x, y, region });
    expect(after.cards.size).toBe(before.cards.size + 2);
    expect(overlapping(after.cards)).toBe(0);
  });

  it('puts what is linked nearer than what is not, and keeps islands apart', () => {
    const entities = ['a1', 'a2', 'a3', 'b1', 'b2', 'b3', 'alone', 'alone2', 'alone3'].map((id) => sampleEntity(id, 'character', id));
    const edges = ['a', 'b'].flatMap((island) => [2, 3].map((n) => sampleEdge(`${island}${n}`, `${island}1`, `${island}${n}`, 'knows')));
    const { cards, regions } = arrange(entities, pairRelations(entities, edges));
    const apart = (p: string, q: string) => Math.hypot(cards.get(p)!.x - cards.get(q)!.x, cards.get(p)!.y - cards.get(q)!.y);
    const within = Math.max(apart('a1', 'a2'), apart('a1', 'a3'), apart('b1', 'b2'), apart('b1', 'b3'));
    for (const a of ['a1', 'a2', 'a3']) for (const b of ['b1', 'b2', 'b3']) expect(apart(a, b)).toBeGreaterThan(within);
    // Cards nothing links are no group: they get no name.
    expect(regions.map(({ name }) => name).sort()).toEqual(['a1', 'b1', null]);
    expect(overlapping(cards)).toBe(0);
  });

  it('keeps a team together, also who knows more people elsewhere', () => {
    const { regions } = pictureOf(DENSE);
    for (const h of [0, 1, 2, 3, 4]) {
      const own = regions.find(({ members }) => members.includes(`h${h}-0`))!;
      expect(own.name).toBe(`h${h}-1`);
      expect(own.members).toEqual(expect.arrayContaining([2, 3, 4, 5, 6, 7].map((i) => `h${h}-${i}`)));
    }
  });

  it('places one card, and cards without any link', () => {
    expect(arrange(people.slice(0, 1), []).cards.size).toBe(1);
    const many = Array.from({ length: 30 }, (_, i) => sampleEntity(`n${i}`, 'motif', `n${i}`, { debutEpisode: 1 + (i % 3) }));
    expect(overlapping(arrange(many, []).cards)).toBe(0);
  });
});

describe('a space that fills while it is open', () => {
  /** One hub that everybody has their only link to. Of two episodes in one answer the links have the last one. */
  const star = (count: number): SampleGraph => {
    const entities = ['hub', ...Array.from({ length: count }, (_, i) => `n${i}`)].map((id) => sampleEntity(id, 'character', id, { debutEpisode: 1 }));
    return { entities, facts: [], edges: entities.slice(1).map(({ id }) => sampleEdge(id, 'hub', id, 'knows', 2)) };
  };
  const first = ({ entities, facts, edges }: SampleGraph, cards: number, links = cards - 1): SampleGraph => ({ entities: entities.slice(0, cards), facts, edges: edges.slice(0, links) });

  const ways: [string, (graph: SampleGraph) => Picture | undefined][] = [
    ['all at once, as after a reload', () => undefined],
    ['first the cards, then the links', (graph) => pictureOf(first(graph, 99, 0))],
    ['in batches', (graph) => [3, 7].reduce<Picture | undefined>((before, cards) => mapOf(first(graph, cards), 99, before).picture, undefined)],
    ['the links with the next episode watched', (graph) => pictureOf(graph, 1)],
  ];
  it.each(ways.flatMap(([way, before]) => [10, 20].map((count) => [way, count, before] as const)))('names a hub and draws its lines: %s, %i cards', (_, count, before) => {
    const { picture, relations, ranking, more } = mapOf(star(count), 99, before(star(count)));
    expect(picture.regions.map(({ name, members }) => [name, members.length])).toEqual([['hub', count + 1]]);
    expect(ranking.drawn.size).toBe(relations.length);
    expect(more.size).toBe(0);
    expect(overlapping(picture.cards)).toBe(0);
  });

  it('moves a card without a link to its region with its first link, and no other card', () => {
    const lone = ['lone', 'lone2', 'lone3'].map((id) => sampleEntity(id, 'motif', id));
    const graph = { ...DENSE, entities: [...DENSE.entities, ...lone] };
    const before = pictureOf(graph);
    const linked = { ...graph, edges: [...graph.edges, sampleEdge('l', 'lone2', 'h2-0', 'is about')] };
    const { cards } = mapOf(linked, 99, before).picture;
    expect(cards.get('lone2')!.region).toBe(cards.get('h2-0')!.region);
    for (const [id, place] of before.cards) if (id !== 'lone2') expect(cards.get(id), id).toEqual(place);
    expect(overlapping(cards)).toBe(0);
  });

  it('knows that a step back has to leave no trace of a link either', () => {
    const [early, late] = [upTo(star(10), 1), upTo(star(10), 2)];
    expect(tellsMore(arrange(late.entities, late.relations), early.entities, early.relations)).toBe(true);
    expect(tellsMore(arrange(early.entities, early.relations), late.entities, late.relations)).toBe(false);
  });
});

describe.each([['five hubs', DENSE], ['60 cards and 90 lines', LARGE_SAMPLE]])('the lines at rest: %s', (_, graph) => {
  const { relations, picture, cards, grounds, ranking, more, tabs, routes } = mapOf(graph);

  it('draws or counts every line of a card, and never both', () => {
    expect(ranking.drawn.size).toBeLessThan(relations.length);
    for (const id of cards.keys()) {
      const own = relations.filter(({ edge }) => edge.fromEntityId === id || edge.toEntityId === id);
      expect(own.filter(({ edge }) => ranking.drawn.has(edge.id)).length + (more.get(id) ?? 0), id).toBe(own.length);
    }
  });

  it('leaves no card of a region without a line to the rest of it', () => {
    for (const { id, members } of picture.regions) {
      if (id === LOOSE) continue;
      const reached = new Set([members[0]!]);
      const own = relations.filter(({ edge }) => ranking.drawn.has(edge.id) && members.includes(edge.fromEntityId) && members.includes(edge.toEntityId));
      for (let i = 0; i < members.length; i++) {
        for (const { edge } of own) if (reached.has(edge.fromEntityId) || reached.has(edge.toEntityId)) reached.add(edge.fromEntityId).add(edge.toEntityId);
      }
      expect(reached.size).toBe(members.length);
    }
  });

  it('takes no line through the name of a region, and none between two regions through a third', () => {
    expect(ranking.between.size).toBeGreaterThan(3);
    for (const [id, { points }] of routes) {
      for (const { name } of grounds) expect(runsThrough(points, name), `${id} through a name`).toBe(false);
      for (const ground of ranking.between.get(id) ?? []) expect(runsThrough(points, ground), `${id} through a region`).toBe(false);
    }
  });

  it('ties every region to another one, and lets a line cross a more important one only when a region has no other', () => {
    const regionOf = (id: string) => cards.get(id)!.region;
    const endsOf = (id: string) => relations.filter(({ edge }) => edge.id === id).flatMap(({ edge }) => [regionOf(edge.fromEntityId), regionOf(edge.toEntityId)]);
    const between = [...ranking.between.keys()];
    const linesOf = (region: string) => between.filter((id) => endsOf(id).includes(region)).length;
    const crosses = (p: readonly Point[], q: readonly Point[]) => p.slice(1).some((end, i) => q.slice(1).some((other, j) => linesCross(p[i]!, end, q[j]!, other)));
    for (const { id } of picture.regions) expect(linesOf(id), id).toBeGreaterThan(0);
    between.forEach((id, i) => {
      const isCrossing = between.slice(0, i).some((other) => crosses(routes.get(id)!.points, routes.get(other)!.points));
      if (isCrossing) expect(Math.min(...endsOf(id).map(linesOf)), id).toBe(1);
      if (!routes.get(id)!.farLabel) expect(Math.min(...endsOf(id).map(linesOf)), id).toBe(1);
    });
  });

  it('writes no label from far away on a card, a name, a count or another label', () => {
    const labels = [...routes.values()].flatMap(({ farLabel }) => farLabel ?? []);
    expect(labels.length).toBeGreaterThan(3);
    labels.forEach((label, i) => {
      for (const box of [...[...cards.values()].map(cardBox), ...grounds.map(({ name }) => name), ...tabs]) expect(liesOn(label, box)).toBe(false);
      // A line of text apart: closer they read as one.
      for (const other of labels.slice(i + 1)) expect(liesOn(label, { x: other.x - other.width / 2 - 28, y: other.y - other.height / 2 - 28, width: other.width + 56, height: other.height + 56 })).toBe(false);
    });
  });
});

describe('a line between regions whose label finds no room', () => {
  it('is counted and not drawn, as long as its regions have another line', () => {
    const teams = ['a', 'b', 'c'];
    const entities = teams.flatMap((team) => [0, 1, 2, 3].map((i) => sampleEntity(`${team}${i}`, 'character', `${team}${i}`, { department: team })));
    const edges = [
      ...teams.flatMap((team) => [1, 2, 3].map((i) => sampleEdge(`${team}${i}`, `${team}${i}`, `${team}0`, 'knows'))),
      sampleEdge('ac', 'a0', 'c0', 'knows'),
      sampleEdge('bc', 'b0', 'c0', 'knows'),
      sampleEdge('ab', 'a0', 'b0', Array(12).fill('x'.repeat(40)).join(' ')),
    ];
    const { ranking, more } = mapOf({ entities, facts: [], edges });
    expect([...ranking.between.keys()].sort()).toEqual(['ac', 'bc']);
    expect([...more].sort()).toEqual([['a0', 1], ['b0', 1]]);
  });
});

describe('focusOn', () => {
  it.each([1, 2, 5, 15, 24])('stands %i linked cards around the one in focus, with a free line to each', (count) => {
    const entities = ['hub', ...Array.from({ length: count }, (_, i) => `n${i}`)].map((id) => sampleEntity(id, 'character', id));
    const relations = pairRelations(entities, entities.slice(1).map(({ id }) => sampleEdge(id, id, 'hub', 'is the sworn enemy of')));
    const cards = focusOn('hub', relations, arrange(entities, relations).cards);
    expect(cards.size).toBe(count + 1);
    expect(overlapping(cards)).toBe(0);
    for (const { points, free } of routeEdges(relations, cards).values()) {
      expect(points).toHaveLength(2);
      expect(free).toBe(true);
    }
  });
});

describe('withMoved', () => {
  const placed = pictureOf(LARGE_SAMPLE).cards;

  it('leaves saved cards exactly where they were put, also on each other, and moves only what they cover', () => {
    const target = placed.get('p3')!;
    const saved = new Map([
      ['c0', { x: target.x + 10, y: target.y + 7 }],
      ['c1', { x: target.x + 20, y: target.y + 9 }],
    ]);
    const cards = withMoved(placed, saved);
    expect(cards.get('c0')).toEqual(saved.get('c0'));
    expect(cards.get('c1')).toEqual(saved.get('c1'));
    expect(overlapping(cards)).toBe(1);
    const stayed = [...placed].filter(([id, { x, y }]) => cards.get(id)!.x === x && cards.get(id)!.y === y);
    expect(stayed.length).toBeGreaterThan(placed.size - 8);
  });

  it('keeps a card moved a little on the ground of its region, and does not stretch that to one taken far away', () => {
    const picture = pictureOf(DENSE);
    const { id, members } = picture.regions[0]!;
    const card = members.reduce((a, b) => (picture.cards.get(b)!.x < picture.cards.get(a)!.x ? b : a));
    const { x, y } = picture.cards.get(card)!;
    const groundAfter = (left: number) => regionBoxes(picture, new Map<string, Point>(picture.cards).set(card, { x: x - left, y })).find((ground) => ground.id === id)!;
    expect(groundAfter(100).x).toBeLessThan(x - 100);
    expect(groundAfter(6000).x).toBeGreaterThanOrEqual(groundAfter(0).x);
  });

  it('takes along what hangs on the moved card alone, so that the next episode finds it there', () => {
    const { entities, relations } = upTo(SMALL_SAMPLE, 99);
    const own = arrange(entities, relations).cards;
    const ines = own.get('ines')!;
    const cards = withMoved(own, new Map([['ines', { x: ines.x + 3000, y: ines.y }]]));
    // The coat has no other link; the quay has.
    expect(cards.get('coat')).toEqual({ x: own.get('coat')!.x + 3000, y: own.get('coat')!.y });
    expect(cards.get('quay')!.x).toBe(own.get('quay')!.x);
  });
});

describe('routeEdges', () => {
  const { relations } = upTo(LARGE_SAMPLE, 99);
  const { cards } = pictureOf(LARGE_SAMPLE);
  const routes = routeEdges(relations, cards);

  it('takes no line behind a card that is not its own', () => {
    for (const { edge } of relations) {
      const { points } = routes.get(edge.id)!;
      for (const [id, card] of cards) {
        if (id === edge.fromEntityId || id === edge.toEntityId) continue;
        points.slice(1).forEach((point, i) => expect(insideCard(points[i]!, point, card), `${edge.id} behind ${id}`).toBeNull());
      }
    }
  });

  it('puts no free label on a card or on another label', () => {
    const labels = [...routes.values()].filter((route) => route.free).map((route) => route.label);
    expect(labels.length).toBeGreaterThan(relations.length * 0.85);
    labels.forEach((label, i) => {
      for (const card of cards.values()) expect(liesOn(label, cardBox(card))).toBe(false);
      for (const other of labels.slice(i + 1)) expect(liesOn(label, { ...other, x: other.x - other.width / 2, y: other.y - other.height / 2 })).toBe(false);
    });
  });

  it('gives lines that meet at a card their own ends', () => {
    const ends = [...routes.values()].flatMap(({ points }) => [points[0]!, points.at(-1)!]).map(({ x, y }) => `${x.toFixed(1)} ${y.toFixed(1)}`);
    expect(new Set(ends).size).toBe(ends.length);
  });

  it('keeps a line of text between the labels of two lines that cross', () => {
    const cards = new Map([['a', { x: 0, y: 0 }], ['b', { x: 900, y: 400 }], ['c', { x: 0, y: 400 }], ['d', { x: 900, y: 0 }]]);
    const crossing = [sampleEdge('ab', 'a', 'b', 'is the sworn enemy of'), sampleEdge('cd', 'c', 'd', 'is the sworn enemy of')].map((edge) => ({ edge, history: [] }));
    const routes = routeEdges(crossing, cards, { names: [], between: new Map([['ab', []], ['cd', []]]), tabs: [] });
    const [p, q] = [routes.get('ab')!.farLabel!, routes.get('cd')!.farLabel!];
    expect(Math.max(Math.abs(p.x - q.x) - (p.width + q.width) / 2, Math.abs(p.y - q.y) - (p.height + q.height) / 2)).toBeGreaterThanOrEqual(28);
  });

  it('writes nothing big over two cards that stand too close for it', () => {
    const cards = new Map([['a', { x: 0, y: 0 }], ['b', { x: NODE_WIDTH + 40, y: 0 }]]);
    const relation = { edge: sampleEdge('e', 'a', 'b', 'is the sworn enemy of'), history: [] };
    const { farLabel } = routeEdges([relation], cards, { names: [], between: new Map([['e', []]]), tabs: [] }).get('e')!;
    expect(farLabel).toBeNull();
  });

  it('draws the straight line when cards the user piled up close every way', () => {
    const pile = new Map([['a', { x: 0, y: 0 }], ['b', { x: 30, y: 20 }], ['c', { x: 15, y: 10 }]]);
    const relation = { edge: sampleEdge('e', 'a', 'b', 'knows'), history: [] };
    const { path } = routeEdges([relation], pile).get('e')!;
    expect(path).not.toContain('NaN');
  });
});

describe('the view', () => {
  const room = { width: 1376 - INSPECTOR_SPACE, height: 664 };

  it('brings a card in beside the inspector with everything it is linked to, or itself when that is too much', () => {
    const near = [{ x: 400, y: 0 }, { x: 0, y: 300 }];
    const view = frame(room, { x: 0, y: 0 }, near);
    for (const card of [{ x: 0, y: 0 }, ...near]) expect(isInView(view, room, card)).toBe(true);
    const far = [{ x: 9000, y: 0 }];
    expect(isInView(frame(room, { x: 0, y: 0 }, far), room, { x: 0, y: 0 })).toBe(true);
  });

  it('opens on the whole map only as long as the names of the cards can be read', () => {
    const grid = (columns: number) => Array.from({ length: columns * 6 }, (_, i) => ({ x: (i % columns) * 264, y: Math.floor(i / columns) * 152 }));
    const screen = { width: 1376, height: 700 };
    const view = firstViewport(screen, grid(10), 28)!;
    for (const card of grid(10)) expect(isInView(view, screen, card)).toBe(true);
    // The names are 27px on the map.
    expect(view.zoom * 27).toBeGreaterThanOrEqual(11);
    expect(firstViewport(screen, grid(14), 28)).toBeNull();
  });

  it('goes to where most of the new cards are', () => {
    const together = [{ x: 5000, y: 0 }, { x: 5300, y: 0 }, { x: 5000, y: 200 }];
    expect(densestPart(room, [{ x: 0, y: 0 }, ...together])).toHaveLength(3);
  });
});
