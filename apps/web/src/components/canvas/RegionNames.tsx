import { Fragment } from 'react';
import { ViewportPortal } from '@xyflow/react';
import type { RegionBox } from './layout';

/** What a group of cards is called: quiet close by, and what is read first from far away. */
export function RegionNames({ regions, area }: { regions: readonly (RegionBox & { title: string })[]; area: boolean }) {
  return (
    <ViewportPortal>
      {regions.map(({ id, title, x, y, width, height }) => (
        <Fragment key={id}>
          {area ? <div className="canvas-region-area" style={{ transform: `translate(${x}px, ${y}px)`, width, height }} /> : null}
          <div className="canvas-region" style={{ transform: `translate(${x}px, ${y}px)`, width }}>
            <span className="canvas-region-name">{title}</span>
          </div>
        </Fragment>
      ))}
    </ViewportPortal>
  );
}
