import { useReactFlow, useViewport } from '@xyflow/react';
import { PlusIcon } from '../Icons';
import { mapBounds, mapPadding, motionDuration } from './viewport';
import './canvas.css';

/** `85% - + fit` for the top bar; needs the same `ReactFlowProvider` as the canvas. `top`: what covers the canvas there. */
export function ZoomControls({ top = 28 }: { top?: number }) {
  const { zoomIn, zoomOut, fitBounds, getNodes } = useReactFlow();
  const { zoom } = useViewport();
  const options = () => ({ duration: motionDuration() });
  function fit() {
    void fitBounds(mapBounds(getNodes().map(({ position }) => position)), { ...options(), padding: mapPadding(top) });
  }

  return (
    <div className="canvas-zoom" role="group" aria-label="Canvas zoom">
      <span className="mono canvas-zoom-value">{Math.round(zoom * 100)}%</span>
      <button type="button" aria-label="Zoom out" onClick={() => void zoomOut(options())}>
        <span aria-hidden="true">&minus;</span>
      </button>
      <button type="button" aria-label="Zoom in" onClick={() => void zoomIn(options())}>
        <PlusIcon size={14} />
      </button>
      <button type="button" aria-label="Fit graph" onClick={fit}>
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
          <path d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10" />
        </svg>
      </button>
    </div>
  );
}
