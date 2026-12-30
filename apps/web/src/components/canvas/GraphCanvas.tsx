import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { ReactFlow, useReactFlow, useViewportStore } from '@xyflow/react';
import '@xyflow/react/dist/base.css';
import { CanvasHint } from './CanvasHint';
import { NODE_HEIGHT, NODE_WIDTH, type Point } from './geometry';
import { GraphEdge, type RoutedEdge } from './GraphEdge';
import { GraphNodeCard, type CardNode } from './GraphNodeCard';
import {
  confidenceOf,
  matchesConfidence,
  otherEnd,
  pairRelations,
  relationsOf,
  type CanvasEdge,
  type CanvasEntity,
  type CanvasFact,
  type TitleOrder,
} from './graph';
import { DotGrid } from './DotGrid';
import { arrange, regionBoxes, TITLE_HEIGHT, withMoved } from './layout';
import { OverviewMap } from './OverviewMap';
import { rankLines } from './ranking';
import { RegionNames } from './RegionNames';
import { routeEdges } from './routing';
import { densestPart, FAR_ZOOM, frame, INSPECTOR_SPACE, isInView, MIN_ZOOM, motionDuration, openingViewport, type Size } from './viewport';
import './canvas.css';

const nodeTypes = { card: GraphNodeCard };
const edgeTypes = { routed: GraphEdge };

export interface GraphCanvasProps {
  entities: readonly CanvasEntity[];
  facts: readonly CanvasFact[];
  edges: readonly CanvasEdge[];
  titleOrder?: TitleOrder;
  selectedId: string | null;
  onSelect: (id: string | null, fromKeyboard?: boolean) => void;
  /** A card was dragged; the caller saves the position. */
  onMove?: (id: string, position: Point) => void;
  /** Bumped by the caller to bring the selected card into view with what it is linked to. */
  focusRequest?: number;
  /** The node the canvas opens on, instead of the best connected one. */
  openAt?: string | null;
  /** How far the user has watched. When it changes, the canvas goes to the cards that came with it. */
  marker?: string;
  /** Cards and lines marked otherwise step back; nothing moves. */
  confidence?: 'confirmed' | 'interpretation' | null;
  /** Every line, not only the ones that explain the map. */
  allLabels?: boolean;
}

/** Must be rendered inside a `ReactFlowProvider`, so zoom controls can live in the top bar. */
export function GraphCanvas({
  entities,
  facts,
  edges,
  titleOrder,
  selectedId,
  onSelect,
  onMove,
  focusRequest = 0,
  openAt = null,
  marker = '',
  confidence = null,
  allLabels = false,
}: GraphCanvasProps) {
  const flow = useReactFlow<CardNode, RoutedEdge>();
  const wrapper = useRef<HTMLDivElement>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  const relations = useMemo(() => pairRelations(entities, edges, titleOrder), [entities, edges, titleOrder]);
  const picture = useMemo(() => arrange(entities, relations, titleOrder), [entities, relations, titleOrder]);
  const placed = picture.cards;

  const saved = useMemo(
    () =>
      new Map(
        entities.flatMap(({ id, positionX, positionY }) =>
          positionX === null || positionY === null ? [] : [[id, { x: positionX, y: positionY }] as const],
        ),
      ),
    [entities],
  );
  const settled = useMemo(() => withMoved(placed, saved), [placed, saved]);
  const boxes = useMemo(() => {
    const names = new Map(entities.map((entity) => [entity.id, entity.name]));
    return regionBoxes(picture, settled).map((box) => ({ ...box, title: names.get(box.name)! }));
  }, [entities, picture, settled]);
  const { drawn, settledRoutes } = useMemo(() => {
    const ranks = rankLines(relations, picture.regions, settled);
    const drawn = allLabels ? relations : relations.filter(({ edge }) => ranks.has(edge.id));
    const between = new Set([...ranks].flatMap(([id, rank]) => (rank === 'between' ? [id] : [])));
    const names = boxes.map(({ x, y, width, title }) => {
      const wide = Math.min(width, title.length * 24);
      return { x: x + wide / 2, y: y + TITLE_HEIGHT / 2, width: wide, height: TITLE_HEIGHT };
    });
    return { drawn, settledRoutes: routeEdges(drawn, settled, between, names) };
  }, [relations, picture, settled, boxes, allLabels]);

  // A drag on top of the data it was made on. Until it ends only the cards that move get new lines.
  const [drag, setDrag] = useState<{ base: typeof entities; id: string; to: Point } | null>(null);
  const { positions, routes } = useMemo(() => {
    if (drag?.base !== entities) return { positions: settled, routes: settledRoutes };
    const rest = withMoved(placed, saved, false);
    const moving = withMoved(placed, new Map([...saved, [drag.id, drag.to]]), false);
    const moves = (id: string) => moving.get(id)!.x !== rest.get(id)!.x || moving.get(id)!.y !== rest.get(id)!.y;
    const at = new Map([...settled].map(([id, point]) => [id, moves(id) ? moving.get(id)! : point]));
    const touched = drawn.filter(({ edge }) => [edge.fromEntityId, edge.toEntityId].some((id) => at.get(id) !== settled.get(id)));
    return { positions: at, routes: new Map([...settledRoutes, ...routeEdges(touched, at)]) };
  }, [drag, entities, placed, saved, settled, settledRoutes, drawn]);

  const activeId = hoveredId ?? selectedId;
  const active = activeId !== null && positions.has(activeId) ? activeId : null;
  const lit = useMemo(
    () => (active === null ? null : new Set([active, ...relationsOf(relations, active).map(({ edge }) => otherEnd(edge, active))])),
    [active, relations],
  );

  // The lines of the card one looks at that are not drawn at rest.
  const extra = useMemo(() => {
    const more = active === null ? [] : relationsOf(relations, active).filter(({ edge }) => !settledRoutes.has(edge.id));
    return { relations: more, routes: routeEdges(more, positions) };
  }, [active, relations, settledRoutes, positions]);

  const byId = useMemo(
    () => new Map(entities.map((entity) => [entity.id, { entity, backing: confidenceOf(facts, entity.id) }])),
    [entities, facts],
  );
  // The order of the layout is the tab order: the best connected card, then what is linked to it.
  const nodes: CardNode[] = [...positions].map(([id, position]) => {
    const { entity, backing } = byId.get(id)!;
    const off = confidence !== null && !matchesConfidence(facts, relations, id, confidence);
    return {
      id,
      type: 'card',
      position,
      width: NODE_WIDTH,
      height: NODE_HEIGHT,
      // Fixed size: without it React Flow refuses to drag controlled nodes it has not measured itself.
      measured: { width: NODE_WIDTH, height: NODE_HEIGHT },
      data: {
        entity,
        backing,
        selected: id === selectedId,
        dimmed: lit !== null ? !lit.has(id) : off,
        more: relationsOf(relations, id).filter(({ edge }) => !settledRoutes.has(edge.id)).length,
        onSelect,
        onFocusChange: (focused) => {
          setHoveredId(focused);
          if (focused !== null) reveal(focused);
        },
      },
    };
  });

  const flowEdges: RoutedEdge[] = [...drawn, ...extra.relations].map(({ edge }) => {
    const route = routes.get(edge.id) ?? extra.routes.get(edge.id)!;
    const isLit = edge.fromEntityId === active || edge.toEntityId === active;
    return {
      id: edge.id,
      type: 'routed',
      source: edge.fromEntityId,
      target: edge.toEntityId,
      zIndex: isLit ? 1 : 0,
      data: {
        route,
        label: edge.label,
        interpretation: edge.confidence === 'interpretation',
        labelled: isLit || route.free,
        lit: isLit,
        dimmed: active !== null ? !isLit : confidence !== null && edge.confidence !== confidence,
      },
    };
  });

  function linkedTo(id: string): Point[] {
    return relationsOf(relations, id).map(({ edge }) => positions.get(otherEnd(edge, id))!);
  }

  /** The part of the canvas the inspector leaves free. */
  function roomBeside(inspector: boolean): Size | null {
    const box = wrapper.current?.getBoundingClientRect();
    return box ? { width: box.width - (inspector ? INSPECTOR_SPACE : 0), height: box.height } : null;
  }

  function opening(room: Size) {
    const all = [...positions];
    const [main, at] = all.reduce((best, card) => (linkedTo(card[0]).length > linkedTo(best[0]).length ? card : best));
    return openingViewport(room, at, linkedTo(main), [...positions.values()]);
  }

  /** Pans just enough to bring a card out from under the frame or the inspector. */
  function reveal(id: string) {
    const point = positions.get(id);
    const room = roomBeside(selectedId !== null);
    if (!point || !room) return;
    const { x, y, zoom } = flow.getViewport();
    const margin = 16;
    const shift = (start: number, size: number, space: number) =>
      start < margin ? margin - start : start + size > space - margin ? space - margin - size - start : 0;
    const dx = shift(point.x * zoom + x, NODE_WIDTH * zoom, room.width);
    const dy = shift(point.y * zoom + y, NODE_HEIGHT * zoom, room.height);
    if (dx || dy) void flow.setViewport({ x: x + dx, y: y + dy, zoom }, { duration: motionDuration() });
  }

  function focus() {
    const point = selectedId === null ? undefined : positions.get(selectedId);
    const room = roomBeside(true);
    if (point && room) void flow.setViewport(frame(room, point, linkedTo(selectedId!)), { duration: motionDuration() });
  }

  /** After a step: to the cards that came, unless they can be seen already, and never to an empty place. */
  function follow(before: ReadonlySet<string>) {
    const room = roomBeside(selectedId !== null);
    if (!room) return;
    const view = flow.getViewport();
    const seen = (card: Point) => isInView(view, room, card);
    const fresh = [...positions].filter(([id]) => !before.has(id));
    if (fresh.length > 0 && !fresh.every(([, card]) => seen(card))) {
      const part = densestPart(room, fresh.map(([, card]) => card));
      const linked = fresh.filter(([, card]) => part.includes(card)).flatMap(([id]) => linkedTo(id));
      const both = frame(room, part[0]!, [...part, ...linked], undefined, 0);
      void flow.setViewport(both.zoom > 0 ? both : frame(room, part[0]!, part), { duration: motionDuration() });
    } else if (![...positions.values()].some(seen)) {
      void flow.setViewport(opening(room), { duration: motionDuration() });
    }
  }

  const act = useRef({ reveal, focus, follow });
  useEffect(() => {
    act.current = { reveal, focus, follow };
  });
  useEffect(() => {
    if (selectedId !== null) act.current.reveal(selectedId);
  }, [selectedId]);
  useEffect(() => {
    if (focusRequest) act.current.focus();
  }, [focusRequest]);

  const last = useRef({ marker, ids: new Set(positions.keys()) });
  useEffect(() => {
    const { current } = last;
    last.current = { marker, ids: new Set(placed.keys()) };
    if (current.marker !== marker) act.current.follow(current.ids);
  }, [marker, placed]);

  const zoom = useViewportStore((state) => Math.ceil(state.transform[2] * 50) / 50);
  const far = zoom < FAR_ZOOM;

  return (
    <div className={`canvas-graph${far ? ' canvas-graph--far' : ''}`} style={{ '--zoom': zoom } as CSSProperties} ref={wrapper}>
      <DotGrid />
      <ReactFlow<CardNode, RoutedEdge>
        nodes={nodes}
        edges={flowEdges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        minZoom={MIN_ZOOM}
        maxZoom={1.5}
        panOnScroll
        nodeDragThreshold={4}
        nodesConnectable={false}
        nodesFocusable={false}
        edgesFocusable={false}
        elementsSelectable={false}
        disableKeyboardA11y
        onInit={(instance) => {
          const point = openAt ? positions.get(openAt) : undefined;
          const room = roomBeside(point !== undefined);
          if (room) void instance.setViewport(point ? frame(room, point, linkedTo(openAt!)) : opening(room));
        }}
        onPaneClick={() => onSelect(null)}
        onNodeMouseEnter={(_, node) => setHoveredId(node.id)}
        onNodeMouseLeave={() => setHoveredId(null)}
        onNodeDrag={(_, node) => setDrag({ base: entities, id: node.id, to: node.position })}
        onNodeDragStop={(_, node) => onMove?.(node.id, node.position)}
      >
        <RegionNames regions={boxes} area={new URLSearchParams(window.location.search).has('area')} />
        <OverviewMap cards={positions} />
      </ReactFlow>
      {selectedId === null && hoveredId === null ? <CanvasHint cards={positions} /> : null}
    </div>
  );
}
