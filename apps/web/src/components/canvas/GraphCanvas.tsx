import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { ReactFlow, useReactFlow, useReactFlowStoreApi, useViewportStore, type Viewport } from '@xyflow/react';
import '@xyflow/react/dist/base.css';
import { CanvasHint } from './CanvasHint';
import { DotGrid } from './DotGrid';
import { focusOn } from './focus';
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
import { arrange, nameBox, nameSize, regionBoxes, tellsMore, withMoved } from './layout';
import { OverviewMap } from './OverviewMap';
import { mapAtRest } from './ranking';
import { RegionNames } from './RegionNames';
import { routeEdges } from './routing';
import { densestPart, DISTANT_ZOOM, FAR_ZOOM, firstViewport, frame, INSPECTOR_SPACE, isInView, MIN_ZOOM, motionDuration, openingViewport, type Size } from './viewport';
import './canvas.css';

const nodeTypes = { card: GraphNodeCard };
const edgeTypes = { routed: GraphEdge };
const MOVED_BY_DRAG = ['positionX', 'positionY', 'updatedAt'];

export interface GraphCanvasProps {
  entities: readonly CanvasEntity[];
  facts: readonly CanvasFact[];
  edges: readonly CanvasEdge[];
  titleOrder?: TitleOrder;
  selectedId: string | null;
  onSelect: (id: string | null, fromKeyboard?: boolean) => void;
  /** A card was dragged; the caller saves the position. */
  onMove?: (id: string, position: Point) => void;
  /** Only this card, in the middle of what it is linked to. The map waits as it was. */
  focusId?: string | null;
  onLeaveFocus?: () => void;
  /** The node the canvas opens on, instead of the whole map or the best connected one. */
  openAt?: string | null;
  /** How far the user has watched. When it changes, the canvas goes to the cards that came with it. */
  marker?: string;
  /** Cards and lines marked otherwise step back; nothing moves. */
  confidence?: 'confirmed' | 'interpretation' | null;
  /** Every line, not only the ones that explain the map. */
  allLines?: boolean;
  /** There was no card when the space was opened: the whole map stays in view while it fills, until the user looks elsewhere. */
  filling?: boolean;
  /** Height of what covers the canvas at the top. */
  top?: number;
}

/** Tells the styles how far away the map is, without drawing it again. */
function ZoomStyle({ target }: { target: RefObject<HTMLDivElement | null> }) {
  const zoom = useViewportStore((state) => state.transform[2]);
  useLayoutEffect(() => {
    target.current?.style.setProperty('--zoom', String(zoom));
  });
  return null;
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
  focusId = null,
  onLeaveFocus,
  openAt = null,
  marker = '',
  confidence = null,
  allLines = false,
  filling = false,
  top = 28,
}: GraphCanvasProps) {
  const flow = useReactFlow<CardNode, RoutedEdge>();
  const wrapper = useRef<HTMLDivElement>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  const relations = useMemo(() => pairRelations(entities, edges, titleOrder), [entities, edges, titleOrder]);
  // After a drag the same notes come back with another position: a new layout would only take time.
  const content = useMemo(
    () => JSON.stringify([entities, relations, titleOrder], (key, value: unknown) => (MOVED_BY_DRAG.includes(key) ? undefined : value)),
    [entities, relations, titleOrder],
  );
  // The picture on screen is the start of the next one: what is there stays where it is.
  const [last, setLast] = useState(() => ({ content, marker, picture: arrange(entities, relations, titleOrder) }));
  let { picture } = last;
  if (last.content !== content) {
    // But what a changed progress hides must leave no trace.
    const hides = last.marker !== marker && tellsMore(picture, entities, relations);
    picture = arrange(entities, relations, titleOrder, hides ? undefined : picture);
    setLast({ content, marker, picture });
  }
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
  const size = useMemo(() => nameSize(placed), [placed]);
  const grounds = useMemo(() => {
    const names = new Map(entities.map((entity) => [entity.id, entity.name]));
    return regionBoxes(picture, settled).map((ground) => {
      const title = names.get(ground.name)!;
      return { ...ground, title, name: nameBox(ground, title, size) };
    });
  }, [entities, picture, settled, size]);
  const atRest = useMemo(() => mapAtRest(relations, picture.regions, settled, grounds), [relations, picture, settled, grounds]);
  const { drawn, settledRoutes, more } = useMemo(() => {
    if (!allLines) return { drawn: relations.filter(({ edge }) => atRest.drawn.has(edge.id)), settledRoutes: atRest.routes, more: atRest.more };
    const names = grounds.map((ground) => ground.name);
    return { drawn: relations, settledRoutes: routeEdges(relations, settled, { names, between: atRest.between, tabs: [] }), more: new Map<string, number>() };
  }, [relations, settled, grounds, atRest, allLines]);

  // Until a drag ends only the cards that move get new lines. New data does not end it, unless the card is gone.
  const [drag, setDrag] = useState<{ id: string; to: Point } | null>(null);
  if (drag && !placed.has(drag.id)) setDrag(null);
  const map = useMemo(() => {
    if (!drag || !placed.has(drag.id)) return { positions: settled, routes: settledRoutes };
    const rest = withMoved(placed, saved, false);
    const moving = withMoved(placed, new Map([...saved, [drag.id, drag.to]]), false);
    const moves = (id: string) => moving.get(id)!.x !== rest.get(id)!.x || moving.get(id)!.y !== rest.get(id)!.y;
    const at = new Map([...settled].map(([id, point]) => [id, moves(id) ? moving.get(id)! : point]));
    const touched = drawn.filter(({ edge }) => [edge.fromEntityId, edge.toEntityId].some((id) => at.get(id) !== settled.get(id)));
    return { positions: at, routes: new Map([...settledRoutes, ...routeEdges(touched, at)]) };
  }, [drag, placed, saved, settled, settledRoutes, drawn]);

  const focus = useMemo(() => {
    if (focusId === null || !settled.has(focusId)) return null;
    const own = relationsOf(relations, focusId);
    const positions = focusOn(focusId, relations, settled);
    return { positions, relations: own, routes: routeEdges(own, positions) };
  }, [focusId, relations, settled]);
  const { positions } = focus ?? map;

  // In focus the card in the middle is the one that is open: that its lines are its own says nothing there.
  const activeId = hoveredId ?? (focus ? null : selectedId);
  const active = activeId !== null && positions.has(activeId) ? activeId : null;
  const lit = useMemo(
    () => (active === null ? null : new Set([active, ...relationsOf(relations, active).map(({ edge }) => otherEnd(edge, active))])),
    [active, relations],
  );
  // The lines of the card one looks at that are not drawn at rest.
  const extra = useMemo(() => {
    const own = active === null || focus ? [] : relationsOf(relations, active).filter(({ edge }) => !settledRoutes.has(edge.id));
    const names = grounds.map((ground) => ground.name);
    return { relations: own, routes: routeEdges(own, positions, { names, between: new Map(), tabs: [] }) };
  }, [active, focus, relations, settledRoutes, positions, grounds]);

  const byId = useMemo(
    () => new Map(entities.map((entity) => [entity.id, { entity, backing: confidenceOf(facts, entity.id) }])),
    [entities, facts],
  );
  // The order of the layout is the tab order.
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
        // All lines of a card one looks at are drawn.
        more: focus || id === active ? 0 : (more.get(id) ?? 0),
        onSelect,
        onFocusChange: (focused) => {
          setHoveredId(focused);
          if (focused !== null) reveal(focused);
        },
      },
    };
  });

  const onGround = ({ x, y }: Point) =>
    !focus && grounds.some((ground) => x > ground.x && x < ground.x + ground.width && y > ground.y && y < ground.y + ground.height);
  const flowEdges: RoutedEdge[] = (focus?.relations ?? [...drawn, ...extra.relations]).map(({ edge }) => {
    const route = (focus ?? map).routes.get(edge.id) ?? extra.routes.get(edge.id)!;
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
        labelled: isLit || focus !== null || route.free,
        lit: isLit,
        dimmed: active !== null ? !isLit : confidence !== null && edge.confidence !== confidence,
        onGround,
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

  /** After a step: to the cards that came, unless they can be seen already, and never to an empty place. */
  function follow(before: ReadonlyMap<string, Point>) {
    const room = roomBeside(selectedId !== null);
    if (!room || focus) return;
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

  /** The whole map, as it was last brought into view while the space fills. */
  const whole = useRef<Viewport | null>(null);
  function showWhole() {
    const room = roomBeside(false);
    const { x, y, zoom } = flow.getViewport();
    const isUntouched = whole.current?.x === x && whole.current.y === y && whole.current.zoom === zoom;
    whole.current = room && isUntouched && !focus && selectedId === null ? firstViewport(room, [...positions.values()], top) : null;
    if (whole.current) void flow.setViewport(whole.current);
  }

  /** After new notes the view stays. Only when what one looks at went elsewhere, it goes along. */
  function keepInView(before: ReadonlyMap<string, Point>) {
    const room = roomBeside(selectedId !== null);
    if (!room || focus) return;
    const view = flow.getViewport();
    const isSeen = (cards: ReadonlyMap<string, Point>) =>
      (selectedId === null ? [...cards.values()] : [cards.get(selectedId)]).some((card) => card !== undefined && isInView(view, room, card));
    if (!isSeen(before) || isSeen(positions)) return;
    if (selectedId === null) void flow.setViewport(opening(room), { duration: motionDuration() });
    else reveal(selectedId);
  }

  /** The card in the middle with all that is around it. With very many links the edges stay outside, so that it can be read. */
  function showFocus() {
    const room = roomBeside(selectedId !== null);
    if (room) void flow.setViewport(frame(room, positions.get(focusId!)!, [...positions.values()], FAR_ZOOM));
  }

  const { optionsStore } = useReactFlowStoreApi<CardNode, RoutedEdge>();
  function take() {
    optionsStore.getState().setNodes(nodes);
    optionsStore.getState().setEdges(flowEdges);
  }

  const act = useRef({ reveal, follow, keepInView, showWhole, showFocus, take });
  useLayoutEffect(() => {
    act.current = { reveal, follow, keepInView, showWhole, showFocus, take };
  });
  // React Flow takes new cards in an effect, one painted frame late: that frame would show what a step back hides.
  useLayoutEffect(() => act.current.take(), [entities, edges]);

  const ring = focus?.positions;
  const mapView = useRef<Viewport | null>(null);
  const isInspecting = selectedId !== null;
  // Before the browser draws: the cards of one view are never seen from where the other one was looked at.
  useLayoutEffect(() => {
    if (ring) {
      mapView.current ??= flow.getViewport();
      act.current.showFocus();
    } else if (mapView.current) {
      void flow.setViewport(mapView.current);
      mapView.current = null;
    }
  }, [ring, isInspecting, flow]);

  useEffect(() => {
    if (selectedId !== null) act.current.reveal(selectedId);
  }, [selectedId]);

  const known = useRef({ marker, placed, settled });
  useEffect(() => {
    const { current } = known;
    known.current = { marker, placed, settled };
    if (current.marker !== marker) act.current.follow(current.settled);
    else if (current.placed !== placed) act.current.keepInView(current.settled);
  }, [marker, placed, settled]);

  // Not under the pointer: a card one looks at stays there.
  const isHovering = hoveredId !== null;
  useEffect(() => {
    if (filling && !isHovering) act.current.showWhole();
  }, [filling, isHovering, placed]);

  const distance = useViewportStore(({ transform: [, , zoom] }) => (zoom < DISTANT_ZOOM ? 'far canvas-graph--distant' : zoom < FAR_ZOOM ? 'far' : 'near'));

  return (
    <div className={`canvas-graph canvas-graph--${focus ? 'near canvas-graph--focus' : distance}`} ref={wrapper}>
      <DotGrid />
      <ZoomStyle target={wrapper} />
      <ReactFlow<CardNode, RoutedEdge>
        nodes={nodes}
        edges={flowEdges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        minZoom={MIN_ZOOM}
        maxZoom={1.5}
        panOnScroll
        nodeDragThreshold={4}
        nodesDraggable={!focus}
        nodesConnectable={false}
        nodesFocusable={false}
        edgesFocusable={false}
        elementsSelectable={false}
        disableKeyboardA11y
        onInit={(instance) => {
          const point = openAt ? positions.get(openAt) : undefined;
          const room = roomBeside(point !== undefined);
          if (!room) return;
          whole.current = point ? null : firstViewport(room, [...positions.values()], top);
          void instance.setViewport(point ? frame(room, point, linkedTo(openAt!)) : (whole.current ?? opening(room)));
        }}
        onPaneClick={() => (focus ? onLeaveFocus?.() : onSelect(null))}
        onNodeMouseEnter={(_, node) => setHoveredId(node.id)}
        onNodeMouseLeave={() => setHoveredId(null)}
        onNodeDrag={(_, node) => setDrag({ id: node.id, to: node.position })}
        onNodeDragStop={(_, node) => {
          setDrag(null);
          whole.current = null;
          onMove?.(node.id, node.position);
        }}
      >
        {focus ? null : <RegionNames grounds={grounds} size={size} />}
        {focus ? null : <OverviewMap cards={positions} />}
      </ReactFlow>
      {focus ? (
        <button type="button" className="canvas-btn canvas-back" onClick={onLeaveFocus}>
          Back to the map
        </button>
      ) : selectedId === null && hoveredId === null ? (
        <CanvasHint cards={positions} />
      ) : null}
    </div>
  );
}
