import { Background, useViewportStore } from '@xyflow/react';

const SPACING = 20;

/** The dots are part of the map. Far out every second, fourth... is left away, so that they stay 16 to 32px apart on the screen. */
export function DotGrid() {
  const step = useViewportStore(({ transform }) => 2 ** Math.ceil(Math.log2(16 / (SPACING * transform[2]))));
  const zoom = useViewportStore(({ transform }) => transform[2]);
  return (
    <div className="canvas-dots" aria-hidden="true">
      <Background gap={SPACING * step} size={2 / zoom} color="var(--canvas-dot-color)" />
    </div>
  );
}
