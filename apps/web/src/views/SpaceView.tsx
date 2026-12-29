import { useEffect, useMemo, useRef, useState } from 'react';
import { ReactFlowProvider } from '@xyflow/react';
import type { SetProgressRequest } from '@subtext/shared';
import { Banner } from '../components/Banner';
import { SpaceCanvas } from '../components/canvas/SpaceCanvas';
import { ZoomControls } from '../components/canvas/ZoomControls';
import { IconRail } from '../components/IconRail';
import {
  GraphIcon,
  LockIcon,
  RefreshIcon,
  SettingsIcon,
  SpacesIcon,
  SubtextLayersIcon,
  TimelineIcon,
} from '../components/Icons';
import { SculptedFrame } from '../components/SculptedFrame';
import { TopBar } from '../components/TopBar';
import { ViewTabs } from '../components/ViewTabs';
import { FilmTitles } from '../lib/episode-tag';
import { matchSpaceRoute, useRouter } from '../lib/router-context';
import { useIsPhone } from '../lib/useIsPhone';
import { ManageTitlesModal } from './library/ManageTitlesModal';
import './library/library.css';
import { sortByWatchOrder } from './library/titles';
import { isForward, markerLabel, toMarker } from './space/progress';
import { ProgressPill } from './space/ProgressPill';
import { ScrollMemory } from './space/scroll-memory';
import { SpaceSwitcher } from './space/SpaceSwitcher';
import { SubtextView, type SubtextFilter } from './space/SubtextView';
import type { Order } from './space/timeline';
import { TimelineView } from './space/TimelineView';
import './space/space.css';
import { useSpaceGraph } from './space/useSpaceGraph';

const UNDO_MS = 8_000;

const VIEWS = [
  { id: 'graph', label: 'Graph', icon: <GraphIcon /> },
  { id: 'timeline', label: 'Timeline', icon: <TimelineIcon /> },
  { id: 'subtext', label: 'Subtext', icon: <SubtextLayersIcon /> },
] as const;
type View = (typeof VIEWS)[number]['id'];
const NEEDS = { graph: [], timeline: ['timeline'], subtext: ['timeline', 'briefing'] } as const;

interface Undo {
  titleId: string;
  marker: SetProgressRequest;
  label: string;
}

/** S3, S5 and S6. Its own chunk: React Flow is loaded here and nowhere else. */
export default function SpaceView({ spaceId }: { spaceId: string }) {
  const { pathname, search, navigate } = useRouter();
  const subview = matchSpaceRoute(pathname)?.subview;
  // Cast has no view yet.
  const view: View = subview === 'timeline' || subview === 'subtext' ? subview : 'graph';
  const space = useSpaceGraph(spaceId);
  const { data, error, saveError, stale, choices } = space;
  const isPhone = useIsPhone();
  const [titleId, setTitleId] = useState<string | null>(null);
  const [managing, setManaging] = useState(false);
  const [undo, setUndo] = useState<Undo | null>(null);
  // Kept here, so that a view is as it was left after a look at another one.
  const [order, setOrder] = useState<Order>('episode');
  const [only, setOnly] = useState('all');
  const [filter, setFilter] = useState<SubtextFilter>('all');
  const scroll = useRef(new Map<string, number>());

  useEffect(() => {
    space.need(NEEDS[view]);
  });

  useEffect(() => {
    if (!undo) return;
    const timer = setTimeout(() => setUndo(null), UNDO_MS);
    return () => clearTimeout(timer);
  }, [undo]);

  const titles = useMemo(() => sortByWatchOrder(data?.space.titles ?? []), [data?.space.titles]);
  const titleOrder = useMemo(() => Object.fromEntries(titles.map((title, index) => [title.id, index])), [titles]);
  const films = useMemo(
    () => new Set(titles.filter((title) => title.mediaType === 'movie').map((title) => title.id)),
    [titles],
  );
  const facts = useMemo(() => data?.graph.entities.flatMap((entity) => entity.facts) ?? [], [data?.graph]);
  const edges = useMemo(() => data?.graph.edges.flatMap((edge) => [edge, ...edge.history]) ?? [], [data?.graph]);

  const markerOf = (id: string) =>
    choices[id] ?? toMarker(data?.graph.progress.find((marker) => marker.titleId === id));
  // Until one is chosen: the first title that is not finished.
  const title =
    titles.find((item) => item.id === titleId) ??
    titles.find((item) => markerOf(item.id).status !== 'watched') ??
    titles.at(-1);

  const missing = error?.gone === true;
  const shown = missing ? null : data;
  const entities = shown?.graph.entities ?? [];
  const locked = shown?.graph.locked.reduce((sum, item) => sum + item.count, 0) ?? 0;
  const lockedText = locked === 1 ? '1 item unlocks as you watch' : `${locked} items unlock as you watch`;
  const hasCanvas = entities.length > 0;

  function setMarker(marker: SetProgressRequest) {
    const from = markerOf(title!.id);
    // Kept for the title that was stepped, also while another one is chosen.
    setTitleId(title!.id);
    setUndo(
      isForward(from, marker)
        ? { titleId: title!.id, marker: from, label: `${title!.title}: ${markerLabel(title!, marker)}` }
        : null,
    );
    space.setProgress(title!.id, marker);
  }

  const base = `/spaces/${encodeURIComponent(spaceId)}`;
  const show = (id: string) => {
    if (id !== view) navigate(id === 'graph' ? base : `${base}/${id}`);
  };
  const openInGraph = (entityId: string) => navigate(`${base}?node=${encodeURIComponent(entityId)}`);
  const at = title ? markerLabel(title, markerOf(title.id)) : '';

  return (
    <FilmTitles value={films}>
    <ScrollMemory value={scroll}>
    <ReactFlowProvider>
      <SculptedFrame
        canvasLabel="Space"
        scrollBody={false}
        leftRail={
          <IconRail
            items={[
              { id: 'spaces', label: 'Spaces', icon: <SpacesIcon />, onClick: () => navigate('/') },
              ...VIEWS.map((item) => ({ ...item, active: item.id === view, onClick: () => show(item.id) })),
              {
                id: 'settings',
                label: 'Settings',
                icon: <SettingsIcon />,
                dividerBefore: true,
                onClick: () => navigate('/settings'),
              },
            ]}
          />
        }
        topBar={
          <div className="space-top">
            <TopBar
              onBrandClick={(event) => {
                event.preventDefault();
                navigate('/');
              }}
              left={
                shown ? (
                  <SpaceSwitcher
                    api={space.api}
                    spaceId={spaceId}
                    name={shown.space.name}
                    onOpen={(id) => navigate(`/spaces/${encodeURIComponent(id)}`)}
                    onManageTitles={() => setManaging(true)}
                  />
                ) : null
              }
              center={
                shown && title ? (
                  <ProgressPill
                    titles={titles}
                    title={title}
                    marker={markerOf(title.id)}
                    mode={shown.space.mode}
                    onTitle={setTitleId}
                    onMarker={setMarker}
                    onMode={space.setMode}
                  />
                ) : null
              }
              right={
                isPhone ? (
                  <>
                    <button type="button" className="icon-btn" aria-label="Spaces" onClick={() => navigate('/')}>
                      <SpacesIcon />
                    </button>
                    <button type="button" className="icon-btn" aria-label="Settings" onClick={() => navigate('/settings')}>
                      <SettingsIcon />
                    </button>
                  </>
                ) : (
                  <>
                    {view === 'graph' && entities.some((entity) => entity.positionX !== null) ? (
                      <button type="button" className="btn" onClick={space.resetLayout}>
                        <RefreshIcon size={14} />
                        Reset layout
                      </button>
                    ) : null}
                    {hasCanvas && view === 'graph' ? <ZoomControls /> : null}
                  </>
                )
              }
            />
          </div>
        }
        subHeader={
          <div className="space-subheader">
          <div className="view-switch">
            <ViewTabs items={VIEWS} activeId={view} onSelect={show} />
          </div>
          <div className="space-status">
            {saveError || (error && shown) ? (
              <>
                <Banner message={saveError ?? error!.message} />
                {error ? (
                  <button type="button" className="btn" onClick={space.retry}>
                    Retry
                  </button>
                ) : null}
              </>
            ) : undo ? (
              <p role="status">
                <span>{undo.label}</span>
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    setUndo(null);
                    setTitleId(undo.titleId);
                    space.setProgress(undo.titleId, undo.marker);
                  }}
                >
                  Undo
                </button>
              </p>
            ) : hasCanvas && locked > 0 && !stale ? (
              <p>
                <LockIcon size={14} />
                {lockedText}
              </p>
            ) : null}
          </div>
          </div>
        }
      >
        {missing || (error && !data) ? (
          <div className="workspace-stage">
            <section className="workspace-card">
              <Banner message={error!.message} />
              <button type="button" className="btn" onClick={missing ? () => navigate('/') : space.retry}>
                {missing ? 'Back to Spaces' : 'Retry'}
              </button>
            </section>
          </div>
        ) : view !== 'graph' ? (
          shown && !stale && view === 'timeline' && shown.timeline ? (
            <TimelineView
              data={shown.timeline}
              titles={titles}
              markerOf={markerOf}
              at={at}
              order={order}
              onOrder={setOrder}
              only={only}
              onOnly={setOnly}
              onOpen={openInGraph}
            />
          ) : shown && !stale && view === 'subtext' && shown.timeline && shown.briefing ? (
            <SubtextView
              mode={shown.space.mode}
              briefing={shown.briefing}
              entities={entities}
              beats={shown.timeline.beats}
              titles={titles}
              titleOrder={titleOrder}
              titleId={title?.id}
              markerOf={markerOf}
              at={at}
              filter={filter}
              onFilter={setFilter}
              onOpen={openInGraph}
            />
          ) : error ? null : (
            <Skeleton />
          )
        ) : !shown || (stale && !hasCanvas) ? (
          <Loading />
        ) : hasCanvas ? (
          <>
            {/* Hidden, not removed: zoom, place and the open card stay. */}
            <div className={`space-graph${stale ? ' space-graph--stale' : ''}`} inert={stale}>
              <SpaceCanvas
                entities={entities}
                facts={facts}
                edges={edges}
                titleOrder={titleOrder}
                mode={shown.space.mode}
                onMove={space.move}
                openAt={new URLSearchParams(search).get('node')}
              />
            </div>
            {stale && !error ? (
              <div className="space-wait">
                <Loading />
              </div>
            ) : null}
          </>
        ) : (
          <div className="workspace-stage">
            <section className="workspace-card">
              <h1 className="workspace-title">No notes yet</h1>
              <p className="workspace-copy">This space has no notes yet at this point.</p>
              {locked > 0 ? <p className="workspace-copy">{lockedText}.</p> : null}
            </section>
          </div>
        )}
      </SculptedFrame>
      {managing && data ? (
        <ManageTitlesModal
          api={space.api}
          space={data.space}
          onChange={space.titlesChanged}
          onClose={() => setManaging(false)}
        />
      ) : null}
    </ReactFlowProvider>
    </ScrollMemory>
    </FilmTitles>
  );
}

function Skeleton() {
  return (
    <div className="read-page" role="status" aria-label="Loading">
      <div className="read-column">
        {[0, 1, 2, 3].map((row) => (
          <div key={row} className="read-skeleton" />
        ))}
      </div>
    </div>
  );
}

function Loading() {
  return (
    <div className="workspace-stage">
      <div className="auth-loading" role="status">
        <span className="auth-spinner auth-spinner--light" aria-hidden="true" />
        <span>Loading space...</span>
      </div>
    </div>
  );
}
