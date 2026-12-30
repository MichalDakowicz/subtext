/** `/dev/canvas`: the canvas on sample data. Loaded only when `import.meta.env.DEV`. */
import { useState } from 'react';
import { ReactFlowProvider } from '@xyflow/react';
import { AskDock } from '../AskDock';
import { IconRail } from '../IconRail';
import { CastIcon, GraphIcon, SettingsIcon, SpacesIcon, SubtextLayersIcon, TimelineIcon } from '../Icons';
import { SculptedFrame } from '../SculptedFrame';
import { TopBar } from '../TopBar';
import { ViewTabs } from '../ViewTabs';
import { LARGE_SAMPLE, SMALL_SAMPLE } from './sample';
import { SpaceCanvas } from './SpaceCanvas';
import { ZoomControls } from './ZoomControls';

const RAIL = [
  { id: 'spaces', label: 'Spaces', icon: <SpacesIcon /> },
  { id: 'graph', label: 'Graph', icon: <GraphIcon />, active: true },
  { id: 'timeline', label: 'Timeline', icon: <TimelineIcon /> },
  { id: 'cast', label: 'Cast', icon: <CastIcon /> },
  { id: 'subtext', label: 'Subtext', icon: <SubtextLayersIcon /> },
  { id: 'settings', label: 'Settings', icon: <SettingsIcon />, dividerBefore: true },
];

const TABS = [
  { id: 'graph', label: 'Graph' },
  { id: 'timeline', label: 'Timeline' },
  { id: 'cast', label: 'Cast' },
  { id: 'subtext', label: 'Subtext' },
];

export default function DevCanvasPage() {
  const large = new URLSearchParams(window.location.search).get('sample') === '60';
  const [sample, setSample] = useState(large ? LARGE_SAMPLE : SMALL_SAMPLE);

  return (
    <ReactFlowProvider>
      <SculptedFrame
        topBar={
          <TopBar
            brandHref="/dev/canvas"
            center={
              <span className="canvas-progress">
                <span className="canvas-dot" aria-hidden="true" />
                Watched through <span className="mono">S01 E04</span>
              </span>
            }
            right={<ZoomControls />}
          />
        }
        subHeader={<ViewTabs items={TABS} activeId="graph" onSelect={() => {}} />}
        leftRail={<IconRail items={RAIL} />}
        bottomDock={<AskDock value="" onChange={() => {}} onSubmit={() => {}} disabled />}
        scrollBody={false}
      >
        <SpaceCanvas
          {...sample}
          onWhy={() => {}}
          onMove={(id, { x, y }) =>
            setSample((current) => ({
              ...current,
              entities: current.entities.map((e) => (e.id === id ? { ...e, positionX: x, positionY: y } : e)),
            }))
          }
        />
      </SculptedFrame>
    </ReactFlowProvider>
  );
}
