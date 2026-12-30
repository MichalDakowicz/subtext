import { ViewportPortal } from '@xyflow/react';
import type { Box } from './geometry';

export interface NamedGround extends Box {
  id: string;
  title: string;
  /** Where the name is written. */
  name: Box;
}

/** What a group of cards is called, on its ground: quiet close by, and what is read first from far away. */
export function RegionNames({ grounds, size }: { grounds: readonly NamedGround[]; size: number }) {
  return (
    <ViewportPortal>
      {grounds.map(({ id, title, name, x, y, width, height }) => (
        <div key={id} className="canvas-region" style={{ transform: `translate(${x}px, ${y}px)`, width, height }}>
          <span className="canvas-region-name" style={{ left: name.x - x, bottom: y + height - name.y - name.height, maxWidth: width - 2 * (name.x - x), maxHeight: size * 1.2 }}>
            {title}
          </span>
        </div>
      ))}
    </ViewportPortal>
  );
}
