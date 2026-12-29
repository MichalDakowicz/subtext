import { describe, expect, it } from 'vitest';
import { describeEdge, pairRelations } from './graph';
import { layoutGraph, NODE_HEIGHT, NODE_WIDTH, overlaps, type Point } from './layout';
import { routeEdge, separateLabels } from './routing';
import { LARGE_SAMPLE, sampleEdge, sampleEntity } from './sample';
import { openingViewport } from './viewport';

const people = ['a', 'b'].map((id) => sampleEntity(id, 'character', id));

function overlapping(positions: Map<string, Point>): number {
  const all = [...positions.values()];
  return all.reduce((n, a, i) => n + all.slice(i + 1).filter((b) => overlaps(a, b)).length, 0);
}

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

describe('openingViewport', () => {
  it('stays readable and starts at the left and top when the graph does not fit', () => {
    const view = openingViewport(900, 500, [{ x: 0, y: 0 }, { x: 1008, y: 2000 }]);
    expect(view.zoom).toBe(0.9);
    expect(view.x).toBeGreaterThan(0);
    expect(view.x).toBeLessThan(150);
    expect(view.y).toBeLessThan(100);
  });
});

describe('layoutGraph', () => {
  const relations = pairRelations(LARGE_SAMPLE.entities, LARGE_SAMPLE.edges);

  it('gives 60 nodes and 90 edges no overlapping cards, the same way whatever the input order', () => {
    const positions = layoutGraph(LARGE_SAMPLE.entities, relations);
    expect(relations).toHaveLength(90);
    expect(positions.size).toBe(60);
    expect(overlapping(positions)).toBe(0);
    const again = layoutGraph([...LARGE_SAMPLE.entities].reverse(), [...relations].reverse());
    expect([...again].sort()).toEqual([...positions].sort());
  });

  it('keeps a saved position, moves covered cards away and leaves other lanes alone', () => {
    const free = layoutGraph(LARGE_SAMPLE.entities, relations);
    const target = free.get('p3')!;
    const saved = { x: target.x + 10, y: target.y + 10 };
    const positions = layoutGraph(
      LARGE_SAMPLE.entities.map((e) => (e.id === 'c0' ? { ...e, positionX: saved.x, positionY: saved.y } : e)),
      relations,
    );
    expect(positions.get('c0')).toEqual(saved);
    expect(overlapping(positions)).toBe(0);
    expect(positions.get('t5')).toEqual(free.get('t5'));
  });
});

describe('routing', () => {
  it('passes a column in between through a gap, not behind a card', () => {
    const cards = [{ x: 0, y: 0 }, { x: 336, y: 0 }, { x: 336, y: 124 }, { x: 672, y: 0 }];
    const { path } = routeEdge(cards[0]!, cards[3]!, cards);
    const [, height] = /L [\d.-]+ ([\d.-]+)/.exec(path)!;
    for (const card of cards.slice(1, 3)) {
      expect(Number(height) > card.y && Number(height) < card.y + NODE_HEIGHT).toBe(false);
    }
  });

  it('keeps labels in the gap beside a card, whichever way the edge points', () => {
    const left = { x: 0, y: 0 };
    const right = { x: 336, y: 248 };
    const { labels } = routeEdge(right, left, [left, right]);
    expect(labels[1].x).toBeGreaterThan(NODE_WIDTH);
    expect(labels[0].x).toBeLessThan(right.x);
  });

  it('never stacks two labels on each other', () => {
    const placed = [...separateLabels(new Map(['a', 'b', 'c'].map((id) => [id, { x: 10, y: 10 }]))).values()];
    expect(new Set(placed.map((p) => p.y)).size).toBe(3);
  });
});
