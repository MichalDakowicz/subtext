import { useEffect, useMemo, useRef, useState } from 'react';
import { ReactFlow, useReactFlow, ViewportPortal } from '@xyflow/react';
import '@xyflow/react/dist/base.css';
import { CanvasHint } from './CanvasHint';
import { GraphEdge, type RoutedEdge } from './GraphEdge';
import { GraphNodeCard, type CardNode } from './GraphNodeCard';
import {
  canvasEntities,
  isInterpretation,
  LANES,
  otherEnd,
  pairRelations,
  type CanvasEdge,
  type CanvasEntity,
  type CanvasFact,
  type TitleOrder,
} from './graph';
import { LANE_STEP, layoutGraph, NODE_HEIGHT, NODE_WIDTH, type Point } from './layout';
import { routeEdge, separateLabels } from './routing';
import { cardCentre, HEADER_HEIGHT, INSPECTOR_SPACE, motionDuration, openingViewport } from './viewport';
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
  /** Bumped by the caller to bring the selected card to the middle. */
  focusRequest?: number;
  /** The node the canvas opens on, instead of the overview. */
  openAt?: string | null;
  /** Prepare mode: an interpretive link steps back like an interpretive card. */
  dimInterpretations?: boolean;
  /** Cards and lines marked otherwise step back; nothing moves. */
  confidence?: 'confirmed' | 'interpretation' | null;
  /** Every line with its label, not only the active card's. */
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
  dimInterpretations = false,
  confidence = null,
  allLabels = false,
}: GraphCanvasProps) {
  const flow = useReactFlow<CardNode, RoutedEdge>();
  const wrapper = useRef<HTMLDivElement>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  const shown = useMemo(() => canvasEntities(entities), [entities]);
  const relations = useMemo(() => pairRelations(entities, edges, titleOrder), [entities, edges, titleOrder]);
  const layout = useMemo(() => layoutGraph(entities, relations), [entities, relations]);

  // Drags on top of the layout they were made on; new data starts from its own layout again.
  const [drag, setDrag] = useState<{ base: Map<string, Point>; moved: Map<string, Point> } | null>(null);
  const positions = useMemo(
    () => (drag?.base === layout ? new Map([...layout, ...drag.moved]) : layout),
    [layout, drag],
  );

  const activeId = hoveredId ?? selectedId;
  const active = activeId !== null && positions.has(activeId) ? activeId : null;
  const lit = useMemo(() => {
    if (active === null) return null;
    const ids = new Set([active]);
    for (const { edge } of relations) {
      if (edge.fromEntityId === active || edge.toEntityId === active) ids.add(otherEnd(edge, active));
    }
    return ids;
  }, [active, relations]);

  const nodes: CardNode[] = [...shown]
    // Tab order follows the picture: lane by lane, top to bottom.
    .sort((a, b) => positions.get(a.id)!.x - positions.get(b.id)!.x || positions.get(a.id)!.y - positions.get(b.id)!.y)
    .map((entity) => {
      const interpretation = isInterpretation(facts, entity.id);
      const off = confidence !== null && interpretation !== (confidence === 'interpretation');
      return {
        id: entity.id,
        type: 'card',
        position: positions.get(entity.id)!,
        width: NODE_WIDTH,
        height: NODE_HEIGHT,
        // Fixed size: without it React Flow refuses to drag controlled nodes it has not measured itself.
        measured: { width: NODE_WIDTH, height: NODE_HEIGHT },
        data: {
          entity,
          interpretation,
          selected: entity.id === selectedId,
          dimmed: lit !== null ? !lit.has(entity.id) : off,
          onSelect,
          onFocusChange: (id) => {
            setHoveredId(id);
            if (id !== null) reveal(id);
          },
        },
      };
    });

  const routes = useMemo(() => {
    const cards = [...positions.values()];
    return relations.map(({ edge }) => ({
      edge,
      route: routeEdge(positions.get(edge.fromEntityId)!, positions.get(edge.toEntityId)!, cards),
    }));
  }, [relations, positions]);

  // Only the active node's edges are labelled, each beside the card at the far end.
  const pills = useMemo(() => {
    const wanted = new Map<string, Point>();
    for (const { edge, route } of routes) {
      if (edge.fromEntityId === active) wanted.set(edge.id, route.labels[1]);
      else if (edge.toEntityId === active || allLabels) wanted.set(edge.id, route.labels[0]);
    }
    return separateLabels(wanted);
  }, [routes, active, allLabels]);

  const flowEdges: RoutedEdge[] = routes.map(({ edge, route }) => {
    const isLit = edge.fromEntityId === active || edge.toEntityId === active;
    return {
      id: edge.id,
      type: 'routed',
      source: edge.fromEntityId,
      target: edge.toEntityId,
      zIndex: isLit ? 1 : 0,
      data: {
        path: route.path,
        label: edge.label,
        pill: pills.get(edge.id) ?? null,
        lit: isLit,
        dimmed:
          active !== null
            ? !isLit
            : (confidence !== null && edge.confidence !== confidence) ||
              (dimInterpretations && edge.confidence === 'interpretation'),
      },
    };
  });

  /** Pans just enough to bring a card out from under the frame or the inspector. */
  function reveal(id: string) {
    const point = positions.get(id);
    const box = wrapper.current?.getBoundingClientRect();
    if (!point || !box) return;
    const { x, y, zoom } = flow.getViewport();
    const margin = 16;
    const shift = (start: number, size: number, room: number) =>
      start < margin ? margin - start : start + size > room - margin ? room - margin - size - start : 0;
    const dx = shift(point.x * zoom + x, NODE_WIDTH * zoom, box.width - (selectedId ? INSPECTOR_SPACE : 0));
    const dy = shift(point.y * zoom + y, NODE_HEIGHT * zoom, box.height);
    if (dx || dy) void flow.setViewport({ x: x + dx, y: y + dy, zoom }, { duration: motionDuration() });
  }

  const revealRef = useRef(reveal);
  useEffect(() => {
    revealRef.current = reveal;
  });
  useEffect(() => {
    if (selectedId !== null) revealRef.current(selectedId);
  }, [selectedId]);

  const positionsRef = useRef(positions);
  useEffect(() => {
    positionsRef.current = positions;
  }, [positions]);
  useEffect(() => {
    const point = selectedId === null ? undefined : positionsRef.current.get(selectedId);
    if (!focusRequest || !point) return;
    const centre = cardCentre(point);
    void flow.setCenter(centre.x + INSPECTOR_SPACE / 2, centre.y, { zoom: 1, duration: motionDuration() });
    // Runs only when asked, not on every selection.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusRequest]);

  const headerY = Math.min(0, ...[...positions.values()].map((p) => p.y)) - HEADER_HEIGHT;

  return (
    <div className="canvas-graph" ref={wrapper}>
      <ReactFlow<CardNode, RoutedEdge>
        nodes={nodes}
        edges={flowEdges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        minZoom={0.2}
        maxZoom={1.5}
        panOnScroll
        nodeDragThreshold={4}
        nodesConnectable={false}
        nodesFocusable={false}
        edgesFocusable={false}
        elementsSelectable={false}
        disableKeyboardA11y
        onInit={(instance) => {
          const box = wrapper.current?.getBoundingClientRect();
          const point = openAt ? positions.get(openAt) : undefined;
          if (point) {
            const centre = cardCentre(point);
            void instance.setCenter(centre.x + INSPECTOR_SPACE / 2, centre.y, { zoom: 1 });
          } else if (box) void instance.setViewport(openingViewport(box.width, box.height, positions.values()));
        }}
        onPaneClick={() => onSelect(null)}
        onNodeMouseEnter={(_, node) => setHoveredId(node.id)}
        onNodeMouseLeave={() => setHoveredId(null)}
        onNodeDrag={(_, node) =>
          setDrag((previous) => ({
            base: layout,
            moved: new Map(previous?.base === layout ? previous.moved : []).set(node.id, node.position),
          }))
        }
        onNodeDragStop={(_, node) => onMove?.(node.id, node.position)}
      >
        <ViewportPortal>
          {LANES.map((lane, index) => (
            <div key={lane.id} className="canvas-lane" style={{ left: index * LANE_STEP, top: headerY, width: NODE_WIDTH }}>
              <span>{lane.label}</span>
              <span className="mono">{shown.filter((entity) => entity.lane === lane.id).length}</span>
            </div>
          ))}
        </ViewportPortal>
      </ReactFlow>
      {selectedId === null && hoveredId === null ? <CanvasHint cards={positions} /> : null}
    </div>
  );
}
