import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { Edge, Entity, EntityFact } from '@subtext/shared';
import { GraphCanvas } from './GraphCanvas';
import { canvasEntities, episodeTag, isInterpretation, pairRelations, subLine, type TitleOrder } from './graph';
import { InspectorDrawer } from './InspectorDrawer';
import type { Point } from './layout';
import { NodeList } from './NodeList';
import { Portrait } from './Portrait';
import './canvas.css';

const PHONE = '(max-width: 767px)';

function useIsPhone(): boolean {
  return useSyncExternalStore(
    (notify) => {
      const query = window.matchMedia(PHONE);
      query.addEventListener('change', notify);
      return () => query.removeEventListener('change', notify);
    },
    () => window.matchMedia(PHONE).matches,
  );
}

export interface SpaceCanvasProps {
  entities: readonly Entity[];
  facts: readonly EntityFact[];
  edges: readonly Edge[];
  titleOrder?: TitleOrder;
  /** Shown in the canvas hint, e.g. `S01 E04`. */
  progressLabel: string;
  onMove?: (id: string, position: Point) => void;
  onWhy: (id: string) => void;
}

/** S3: the graph (a list on phones) with its inspector. Needs a `ReactFlowProvider` above it. */
export function SpaceCanvas({ entities, facts, edges, titleOrder, progressLabel, onMove, onWhy }: SpaceCanvasProps) {
  const isPhone = useIsPhone();
  const root = useRef<HTMLDivElement>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [takeFocus, setTakeFocus] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [focusRequest, setFocusRequest] = useState(0);

  const relations = useMemo(() => pairRelations(entities, edges, titleOrder), [entities, edges, titleOrder]);
  // A selection that left the data (progress rewound) shows nothing.
  const selected = canvasEntities(entities).find((entity) => entity.id === selectedId) ?? null;
  const drawerOpen = selected !== null && (!isPhone || sheetOpen);

  function select(id: string | null, fromKeyboard = false) {
    setSelectedId(id);
    setTakeFocus(fromKeyboard);
  }

  const cardOf = (id: string) => root.current?.querySelector<HTMLElement>(`[data-node-id="${CSS.escape(id)}"]`);

  function close() {
    const id = selected?.id;
    if (isPhone) setSheetOpen(false);
    else select(null);
    // After the render, when the list behind the sheet is no longer inert.
    if (id) requestAnimationFrame(() => cardOf(id)?.focus({ preventScroll: true }));
  }

  const closeRef = useRef(close);
  useEffect(() => {
    closeRef.current = close;
  });
  useEffect(() => {
    if (!drawerOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [drawerOpen]);

  function focusOnCanvas(id: string) {
    if (!isPhone) {
      setFocusRequest((count) => count + 1);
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
      onWhy={onWhy}
      takeFocus={takeFocus || isPhone}
    />
  ) : null;

  if (!isPhone) {
    return (
      <div className="canvas-root" ref={root}>
        <GraphCanvas
          entities={entities}
          facts={facts}
          edges={edges}
          titleOrder={titleOrder}
          selectedId={selected?.id ?? null}
          onSelect={select}
          onMove={onMove}
          focusRequest={focusRequest}
        />
        <p className="canvas-hint">
          Hover a card to trace edges. Click to inspect on the right · Spoiler-filtered to {progressLabel}.
        </p>
        {drawer}
      </div>
    );
  }

  return (
    <div className="canvas-root canvas-root--phone" ref={root}>
      <div className="canvas-phone-main" inert={drawerOpen}>
        <NodeList
          entities={entities}
          facts={facts}
          relations={relations}
          selectedId={selected?.id ?? null}
          onSelect={(id) => select(id)}
        />
        {selected ? (
          <div className="canvas-inspect-bar">
            <Portrait entity={selected} />
            <div className="canvas-inspect-text">
              <strong>{selected.name}</strong>
              <span>
                {[
                  subLine(selected),
                  episodeTag(selected.debutSeason, selected.debutEpisode),
                  isInterpretation(facts, selected.id) ? 'Interpretation' : 'Confirmed',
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
