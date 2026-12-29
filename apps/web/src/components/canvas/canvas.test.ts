import { describe, expect, it } from 'vitest';
import { confidenceOf, describeEdge, matchesConfidence, pairRelations } from './graph';
import { insideCard, NODE_HEIGHT, NODE_WIDTH, overlaps, type Point } from './geometry';
import { arrange, withMoved } from './layout';
import { LABEL_HEIGHT, routeEdges } from './routing';
import { LARGE_SAMPLE, sampleEdge, sampleEntity, SMALL_SAMPLE, type SampleGraph } from './sample';
import { densestPart, frame, INSPECTOR_SPACE, isInView } from './viewport';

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

const placesOf = (graph: SampleGraph, episode = 99) => {
  const { entities, relations } = upTo(graph, episode);
  return arrange(entities, relations);
};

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
  it('gives the same picture whatever order the server sends things in', () => {
    const { entities, relations } = upTo(LARGE_SAMPLE, 99);
    const again = arrange([...entities].reverse(), [...relations].reverse());
    expect([...again].sort()).toEqual([...arrange(entities, relations)].sort());
  });

  it.each([['a small space', SMALL_SAMPLE], ['60 cards and 90 lines', LARGE_SAMPLE]])('never puts two cards on each other: %s', (_, graph) => {
    const placed = placesOf(graph);
    expect(placed.size).toBe(graph.entities.length);
    expect(overlapping(placed)).toBe(0);
  });

  it.each([1, 2, 3])('leaves every card of episode %i where it is when the next one is watched', (episode) => {
    for (const graph of [SMALL_SAMPLE, LARGE_SAMPLE]) {
      const later = placesOf(graph, episode + 1);
      for (const [id, place] of placesOf(graph, episode)) expect(later.get(id), id).toEqual(place);
    }
  });

  it('does not move a card because its relation got another name later', () => {
    const entities = ['a', 'b', 'c'].map((id) => sampleEntity(id, 'character', id));
    const edges = [sampleEdge('one', 'a', 'b', 'knows'), sampleEdge('two', 'a', 'c', 'knows')];
    const renamed = [...edges, sampleEdge('later', 'b', 'a', 'has been lying all along to', 5)];
    expect(arrange(entities, pairRelations(entities, renamed))).toEqual(arrange(entities, pairRelations(entities, edges)));
  });

  it('keeps the picture on screen when a note on an episode long seen is added', () => {
    const { entities, relations } = upTo(SMALL_SAMPLE, 4);
    const before = arrange(entities, relations);
    const more = [...entities, sampleEntity('new', 'place', 'New')];
    const edges = [...SMALL_SAMPLE.edges, sampleEdge('new', 'new', 'ines', 'hides')];
    const after = arrange(more, pairRelations(more, edges), {}, before);
    for (const [id, place] of before) expect(after.get(id), id).toEqual(place);
    expect(overlapping(after)).toBe(0);
  });

  it('puts what is linked nearer than what is not, and keeps islands apart', () => {
    const entities = ['a1', 'a2', 'a3', 'b1', 'b2', 'b3', 'alone', 'alone2'].map((id) => sampleEntity(id, 'character', id));
    const edges = ['a', 'b'].flatMap((island) => [2, 3].map((n) => sampleEdge(`${island}${n}`, `${island}1`, `${island}${n}`, 'knows')));
    const placed = arrange(entities, pairRelations(entities, edges));
    const apart = (p: string, q: string) => Math.hypot(placed.get(p)!.x - placed.get(q)!.x, placed.get(p)!.y - placed.get(q)!.y);
    const within = Math.max(apart('a1', 'a2'), apart('a1', 'a3'), apart('b1', 'b2'), apart('b1', 'b3'));
    for (const a of ['a1', 'a2', 'a3']) for (const b of ['b1', 'b2', 'b3']) expect(apart(a, b)).toBeGreaterThan(within);
    const left = Math.min(...['a1', 'a2', 'a3', 'b1', 'b2', 'b3'].map((id) => placed.get(id)!.x));
    expect(Math.max(placed.get('alone')!.x, placed.get('alone2')!.x)).toBeLessThan(left - NODE_WIDTH);
    expect(overlapping(placed)).toBe(0);
  });

  it('places one card, and cards without any link', () => {
    expect(arrange(people.slice(0, 1), []).size).toBe(1);
    const many = Array.from({ length: 30 }, (_, i) => sampleEntity(`n${i}`, 'motif', `n${i}`, { debutEpisode: 1 + (i % 3) }));
    expect(overlapping(arrange(many, []))).toBe(0);
  });
});

describe('withMoved', () => {
  const placed = placesOf(LARGE_SAMPLE);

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

  it('takes along what hangs on the moved card alone, so that the next episode finds it there', () => {
    const { entities, relations } = upTo(SMALL_SAMPLE, 99);
    const own = arrange(entities, relations);
    const ines = own.get('ines')!;
    const cards = withMoved(own, new Map([['ines', { x: ines.x + 3000, y: ines.y }]]));
    // The coat has no other link; the quay has.
    expect(cards.get('coat')).toEqual({ x: own.get('coat')!.x + 3000, y: own.get('coat')!.y });
    expect(cards.get('quay')!.x).toBe(own.get('quay')!.x);
  });
});

describe('routeEdges', () => {
  const { relations } = upTo(LARGE_SAMPLE, 99);
  const cards = placesOf(LARGE_SAMPLE);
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
    expect(labels.length).toBeGreaterThan(relations.length * 0.9);
    labels.forEach((label, i) => {
      for (const card of cards.values()) {
        const { x, y } = { x: card.x + NODE_WIDTH / 2, y: card.y + NODE_HEIGHT / 2 };
        expect(Math.abs(label.x - x) < (NODE_WIDTH + label.width) / 2 && Math.abs(label.y - y) < (NODE_HEIGHT + LABEL_HEIGHT) / 2).toBe(false);
      }
      for (const other of labels.slice(i + 1)) {
        expect(Math.abs(label.x - other.x) < (label.width + other.width) / 2 && Math.abs(label.y - other.y) < LABEL_HEIGHT).toBe(false);
      }
    });
  });

  it('gives lines that meet at a card their own ends', () => {
    const ends = [...routes.values()].flatMap(({ points }) => [points[0]!, points.at(-1)!]).map(({ x, y }) => `${x.toFixed(1)} ${y.toFixed(1)}`);
    expect(new Set(ends).size).toBe(ends.length);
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

  it('goes to where most of the new cards are', () => {
    const together = [{ x: 5000, y: 0 }, { x: 5300, y: 0 }, { x: 5000, y: 200 }];
    expect(densestPart(room, [{ x: 0, y: 0 }, ...together])).toHaveLength(3);
  });
});
