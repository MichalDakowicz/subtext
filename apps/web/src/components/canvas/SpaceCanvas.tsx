import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { Confidence, SpaceMode } from '@subtext/shared';
import { useEpisodeTag } from '../../lib/episode-tag';
import { useIsPhone } from '../../lib/useIsPhone';
import type { EditTarget } from './edit-target';
import { GraphCanvas } from './GraphCanvas';
import {
  canvasEntities,
  confidenceOf,
  matchesConfidence,
  pairRelations,
  subLine,
  type CanvasEdge,
  type CanvasEntity,
  type CanvasFact,
  type TitleOrder,
} from './graph';
import { InspectorDrawer } from './InspectorDrawer';
import type { Point } from './geometry';
import { NodeList } from './NodeList';
import { Portrait } from './Portrait';
import './canvas.css';

export interface SpaceCanvasProps {
  entities: readonly CanvasEntity[];
  facts: readonly CanvasFact[];
  edges: readonly CanvasEdge[];
  titleOrder?: TitleOrder;
  onMove?: (id: string, position: Point) => void;
  onWhy?: (id: string) => void;
  canAsk?: boolean;
  /** Prepare dims what is only an interpretation; Debrief, the default, shows it fully. */
  mode?: SpaceMode;
  /** The node to open with: selected and in view. */
  openAt?: string | null;
  /** How far the user has watched: a change of it brings the new cards into view. */
  marker?: string;
  /** Without it the inspector only reads. */
  onEdit?: (target: EditTarget) => void;
  /** Only what is marked so stands out; in the phone list only it is there. */
  confidence?: Confidence | null;
  /** Every line on the canvas, not only the ones that explain the map. */
  allLines?: boolean;
  /** Height of what covers the canvas at the top. */
  top?: number;
  /** The cards the open answer rests on: they are lit. A new list is a new answer. */
  answer?: readonly string[] | null;
  /** What lies over the bottom of the canvas. */
  cover?: RefObject<HTMLElement | null>;
  /** The card to open. A new object opens it again; the one it starts with does nothing. */
  pick?: { readonly id: string } | null;
}

/** S3: the graph (a list on phones) with its inspector. Needs a `ReactFlowProvider` above it. */
export function SpaceCanvas({ entities, facts, edges, titleOrder, onMove, onWhy, canAsk, mode, openAt = null, marker, onEdit, confidence = null, allLines, top, answer = null, cover, pick = null }: SpaceCanvasProps) {
  const isPhone = useIsPhone();
  const tag = useEpisodeTag();
  const root = useRef<HTMLDivElement>(null);
  const [selectedId, setSelectedId] = useState<string | null>(openAt);
  const [takeFocus, setTakeFocus] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [focusId, setFocusId] = useState<string | null>(null);

  const relations = useMemo(() => pairRelations(entities, edges, titleOrder), [entities, edges, titleOrder]);
  // A selection that left the data (progress rewound) shows nothing.
  const selected = canvasEntities(entities).find((entity) => entity.id === selectedId) ?? null;
  // And it stays closed when the card comes back. Set during the render, so no frame shows the old choice.
  if (selectedId !== null && selected === null) {
    setSelectedId(null);
    setSheetOpen(false);
  }
  if (focusId !== null && !entities.some((entity) => entity.id === focusId)) setFocusId(null);
  const lit = useMemo(() => {
    const cards = canvasEntities(entities).filter(({ id }) => answer?.includes(id));
    return cards.length > 0 ? new Set(cards.map(({ id }) => id)) : null;
  }, [entities, answer]);
  // An answer is shown on the map.
  const [lastAnswer, setLastAnswer] = useState(answer);
  if (lastAnswer !== answer) {
    setLastAnswer(answer);
    if (lit) setFocusId(null);
  }
  const [lastPick, setLastPick] = useState(pick);
  if (lastPick !== pick) {
    setLastPick(pick);
    if (pick) select(pick.id);
  }
  const drawerOpen = selected !== null && (!isPhone || sheetOpen);
  // Asking for the interpretations brings them forward.
  const rootClass = `canvas-root${mode === 'prepare' && confidence !== 'interpretation' ? ' canvas-root--prepare' : ''}`;
  const backing = selected ? confidenceOf(facts, selected.id) : null;

  function select(id: string | null, fromKeyboard = false) {
    setSelectedId(id);
    setTakeFocus(fromKeyboard);
    // A card from the list of the inspector that is not around the one in focus takes its place.
    const isAround = id === focusId || relations.some(({ edge }) => [edge.fromEntityId, edge.toEntityId].every((end) => end === id || end === focusId));
    if (focusId !== null && id !== null && !isAround) setFocusId(id);
  }

  const cardOf = (id: string) => root.current?.querySelector<HTMLElement>(`[data-node-id="${CSS.escape(id)}"]`);

  function close() {
    const id = selected?.id;
    if (isPhone) setSheetOpen(false);
    else select(null);
    // After the render, when the list behind the sheet is no longer inert.
    if (id) requestAnimationFrame(() => cardOf(id)?.focus({ preventScroll: true }));
  }

  // Phone: the list scrolls to it. The desktop canvas centres it itself.
  useEffect(() => {
    if (openAt) cardOf(openAt)?.scrollIntoView({ block: 'center' });
    // Once, for what the page was opened with.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The same on the phone for a new answer and for a source of it, but not for the ones it was opened with.
  const seen = useRef({ answer: openAt === null ? null : answer, pick });
  useEffect(() => {
    const { current } = seen;
    seen.current = { answer, pick };
    if (!isPhone) return;
    if (pick && pick !== current.pick) cardOf(pick.id)?.scrollIntoView({ block: 'center' });
    else if (lit && answer !== current.answer) cardOf([...lit][0]!)?.scrollIntoView({ block: 'start' });
  }, [isPhone, lit, answer, pick]);

  function leaveFocus() {
    const id = focusId!;
    setFocusId(null);
    // The button is gone with the view it belonged to.
    requestAnimationFrame(() => {
      if (document.activeElement === document.body) cardOf(id)?.focus({ preventScroll: true });
    });
  }

  const escape = focusId === null ? close : leaveFocus;
  const escapeRef = useRef(escape);
  useEffect(() => {
    escapeRef.current = escape;
  });
  const canEscape = drawerOpen || focusId !== null;
  useEffect(() => {
    if (!canEscape) return;
    const onKey = (event: KeyboardEvent) => {
      // Not the Escape of a dialog above it.
      if (event.key === 'Escape' && !event.defaultPrevented) escapeRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [canEscape]);

  function focusOnCanvas(id: string) {
    if (!isPhone) {
      setFocusId(id);
      return;
    }
    setSheetOpen(false);
    requestAnimationFrame(() => {
      cardOf(id)?.scrollIntoView({ block: 'center' });
      cardOf(id)?.focus({ preventScroll: true });
    });
  }

  const drawer = drawerOpen ? (
    <InspectorDrawer
      entity={selected}
      entities={entities}
      facts={facts}
      relations={relations}
      onSelect={(id) => select(id, true)}
      onClose={close}
      onFocus={focusOnCanvas}
      onWhy={
        onWhy &&
        ((id) => {
          // The answer comes behind the sheet.
          setSheetOpen(false);
          onWhy(id);
        })
      }
      canAsk={canAsk}
      onEdit={onEdit}
      takeFocus={takeFocus || isPhone}
    />
  ) : null;

  if (!isPhone) {
    return (
      <div className={rootClass} ref={root}>
        <GraphCanvas
          entities={entities}
          facts={facts}
          edges={edges}
          titleOrder={titleOrder}
          selectedId={selected?.id ?? null}
          onSelect={select}
          onMove={onMove}
          focusId={focusId}
          onLeaveFocus={leaveFocus}
          openAt={openAt}
          marker={marker}
          confidence={confidence}
          allLines={allLines}
          top={top}
          lit={lit}
          answer={answer}
          cover={cover}
          pick={pick}
        />
        {drawer}
      </div>
    );
  }

  return (
    <div className={`${rootClass} canvas-root--phone`} ref={root}>
      <div className="canvas-phone-main" inert={drawerOpen}>
        <NodeList
          entities={entities}
          keep={confidence ? (id) => matchesConfidence(facts, relations, id, confidence) : undefined}
          facts={facts}
          relations={relations}
          selectedId={selected?.id ?? null}
          onSelect={(id) => select(id)}
          lit={lit}
        />
        {selected ? (
          <div className="canvas-inspect-bar">
            <Portrait entity={selected} />
            <div className="canvas-inspect-text">
              <strong>{selected.name}</strong>
              <span>
                {[
                  subLine(selected),
                  tag(selected.debutTitleId, selected.debutSeason, selected.debutEpisode),
                  backing && (backing === 'interpretation' ? 'Interpretation' : 'Confirmed'),
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </div>
            <button type="button" className="canvas-btn canvas-btn--primary" onClick={() => setSheetOpen(true)}>
              Inspect
            </button>
          </div>
        ) : null}
      </div>
      {drawer ? (
        <>
          <div className="canvas-scrim" onClick={close} />
          {drawer}
        </>
      ) : null}
    </div>
  );
}
