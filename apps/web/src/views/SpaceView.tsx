import { useEffect, useMemo, useRef, useState } from 'react';
import { ReactFlowProvider } from '@xyflow/react';
import { MAX_QUESTION, type AskSource, type Confidence, type SetProgressRequest, type SpaceTitle } from '@subtext/shared';
import { AskDock } from '../components/AskDock';
import { Banner } from '../components/Banner';
import type { EditTarget } from '../components/canvas/edit-target';
import { canvasEntities } from '../components/canvas/graph';
import { SpaceCanvas } from '../components/canvas/SpaceCanvas';
import { ZoomControls } from '../components/canvas/ZoomControls';
import { IconRail } from '../components/IconRail';
import {
  CastIcon,
  GraphIcon,
  LockIcon,
  PlusIcon,
  RefreshIcon,
  SearchIcon,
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
import { useAction } from '../lib/useAction';
import { useIsPhone } from '../lib/useIsPhone';
import { AskAnswer } from './space/AskAnswer';
import './space/ask.css';
import { CastSkeleton, CastView } from './space/CastView';
import { EditDialog } from './space/edit/EditDialog';
import { LinkTitleModal } from './library/LinkTitleModal';
import { ManageTitlesModal } from './library/ManageTitlesModal';
import './library/library.css';
import { sortByWatchOrder } from './library/titles';
import { isForward, markerLabel, toMarker } from './space/progress';
import { ProgressPill } from './space/ProgressPill';
import { ResearchDialog, ResearchStatus } from './space/Research';
import { ScrollMemory } from './space/scroll-memory';
import { SpaceSwitcher } from './space/SpaceSwitcher';
import { SubtextView, type SubtextFilter } from './space/SubtextView';
import type { Order } from './space/timeline';
import { TimelineView } from './space/TimelineView';
import './space/space.css';
import { useAsk } from './space/useAsk';
import { useSpaceGraph } from './space/useSpaceGraph';

const UNDO_MS = 8_000;
/** The run whose result was closed, so that it does not come back with the next visit. */
const CLOSED_RUN = 'subtext-closed-research';

const VIEWS = [
  { id: 'graph', label: 'Graph', icon: <GraphIcon /> },
  { id: 'timeline', label: 'Timeline', icon: <TimelineIcon /> },
  { id: 'cast', label: 'Cast', icon: <CastIcon /> },
  { id: 'subtext', label: 'Subtext', icon: <SubtextLayersIcon /> },
] as const;
type View = (typeof VIEWS)[number]['id'];
const NEEDS = { graph: [], timeline: ['timeline'], cast: ['cast'], subtext: ['timeline', 'briefing'] } as const;

interface Undo {
  titleId: string;
  marker: SetProgressRequest;
  label: string;
}

/** S3 to S6. Its own chunk: React Flow is loaded here and nowhere else. */
export default function SpaceView({ spaceId }: { spaceId: string }) {
  const { pathname, search, navigate } = useRouter();
  const subview = matchSpaceRoute(pathname)?.subview;
  const view: View = subview === 'timeline' || subview === 'cast' || subview === 'subtext' ? subview : 'graph';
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
  const [department, setDepartment] = useState('');
  // Here, so that it goes on while another view is open.
  const sync = useAction();
  const [synced, setSynced] = useState(false);
  const scroll = useRef(new Map<string, number>());
  const [confidence, setConfidence] = useState<Confidence | null>(null);
  const [allLines, setAllLines] = useState(false);
  /** As it was when the form opened: a refresh behind it changes nothing in it. */
  const [editing, setEditing] = useState<EditTarget | null>(null);
  const [linking, setLinking] = useState<SpaceTitle | null>(null);
  const [researching, setResearching] = useState(false);
  const [closedRun, setClosedRun] = useState(() => localStorage.getItem(CLOSED_RUN));
  // Here, so that the answer stays while another view is open.
  const marker = data && !stale ? JSON.stringify(data.graph.progress) : null;
  const ask = useAsk(space.api, spaceId, marker);
  const answerCards = useMemo(
    () => ask.asked?.answer?.statements.flatMap(({ sources }) => sources.flatMap(({ cardIds }) => cardIds)) ?? null,
    [ask.asked?.answer],
  );
  const [pick, setPick] = useState<{ id: string } | null>(null);
  const answerBox = useRef<HTMLElement>(null);
  const askInput = useRef<HTMLInputElement>(null);
  const addNote = useRef<HTMLButtonElement>(null);
  const deleted = useRef<EditTarget['type']>(undefined);
  // What opened the dialog goes with a deleted record or a linked title: focus goes to what stays. After the dialog is gone.
  useEffect(() => {
    if (editing || linking || !deleted.current) return;
    const stays =
      view === 'cast' ? '.read-header h1' : deleted.current === 'beat' ? '.read-header > .btn' : '.canvas-inspector-title';
    (deleted.current === 'note' && view === 'graph' ? addNote.current : document.querySelector<HTMLElement>(stays))?.focus();
    deleted.current = undefined;
  }, [editing, linking, view]);

  useEffect(() => {
    space.need(NEEDS[view]);
  });

  useEffect(() => {
    if (!undo) return;
    const timer = setTimeout(() => setUndo(null), UNDO_MS);
    return () => clearTimeout(timer);
  }, [undo]);

  const closeAnswer = () => {
    // The button that has the focus goes with it. On a phone the keyboard would come up.
    if (!isPhone && answerBox.current?.contains(document.activeElement)) askInput.current?.focus();
    ask.close();
  };
  const closeAnswerRef = useRef(closeAnswer);
  useEffect(() => {
    closeAnswerRef.current = closeAnswer;
  });
  const canCloseAnswer = ask.asked !== null && !ask.isWaiting;
  useEffect(() => {
    if (!canCloseAnswer) return;
    const onKey = (event: KeyboardEvent) => {
      // One thing at a time: what is open above it, or what one is in, goes first.
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if ((event.target as Element).closest('.canvas-inspector') || document.querySelector('dialog[open], :popover-open')) return;
      event.preventDefault();
      closeAnswerRef.current();
    };
    // Before the canvas, which listens at the window.
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [canCloseAnswer]);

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
  const onCanvas = new Set(canvasEntities(entities).map(({ id }) => id));
  function openerOf({ kind, cardIds }: AskSource) {
    const card = cardIds.find((id) => onCanvas.has(id));
    if (card) return () => (view === 'graph' ? setPick({ id: card }) : openInGraph(card));
    // The glossary is a part of the briefing before watching.
    const isTerm = shown?.space.mode === 'prepare' && entities.some(({ id }) => cardIds.includes(id));
    const place = kind === 'beat' ? 'timeline' : kind === 'briefing' || isTerm ? 'subtext' : null;
    return place && place !== view ? () => show(place) : undefined;
  }
  const at = title ? markerLabel(title, markerOf(title.id)) : '';

  const run = space.research?.id === closedRun ? null : space.research;
  const openSettings = () => navigate('/settings');
  const manageTitles = () => {
    setResearching(false);
    setManaging(true);
  };
  // What is planned hangs on the marker, so not while a new one is being saved.
  const cannotResearch = !shown || !title || stale || run?.status === 'running';

  const status =
    saveError || (error && shown) ? (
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
    ) : run && shown ? (
      <ResearchStatus
        run={run}
        title={titles.find(({ id }) => id === run.titleId)}
        onStop={() => space.followResearch(() => space.api.stopResearch(spaceId))}
        onContinue={() => {
          setTitleId(run.titleId);
          setResearching(true);
        }}
        onSettings={openSettings}
        onManageTitles={manageTitles}
        onDismiss={() => {
          localStorage.setItem(CLOSED_RUN, run.id);
          setClosedRun(run.id);
        }}
      />
    ) : hasCanvas && locked > 0 && !stale ? (
      <p>
        <LockIcon size={14} />
        {lockedText}
      </p>
    ) : null;

  /** The map goes on under the status line. */
  const mapTop = status ? 64 : 28;
  const newNote = () => setEditing({ type: 'note' });

  function syncCast() {
    setSynced(false);
    void sync.run(async () => {
      await space.api.syncCast(spaceId);
      setSynced(true);
      space.retry();
    });
  }
  const tools =
    view === 'graph' && shown && !missing ? (
      <>
        {hasCanvas ? (
          <>
            <div className="view-tabs" role="group" aria-label="Show">
              {([null, 'confirmed', 'interpretation'] as const).map((item) => (
                <button
                  key={item ?? 'all'}
                  type="button"
                  className={`view-tab${confidence === item ? ' view-tab--active' : ''}`}
                  aria-pressed={confidence === item}
                  onClick={() => setConfidence(item)}
                >
                  {item === null ? 'All' : item === 'confirmed' ? 'Confirmed' : 'Interpretation'}
                </button>
              ))}
            </div>
            {isPhone ? null : (
              <button
                type="button"
                className={`btn space-lines${allLines ? ' space-lines--on' : ''}`}
                aria-pressed={allLines}
                onClick={() => setAllLines(!allLines)}
              >
                All lines
              </button>
            )}
          </>
        ) : null}
        <button type="button" className="btn space-add" ref={addNote} onClick={newNote}>
          <PlusIcon size={14} />
          {/* The phone's dock has room for the sign only. */}
          <span className={isPhone ? 'sr-only' : undefined}>Add note</span>
        </button>
      </>
    ) : undefined;

  return (
    <FilmTitles value={films}>
    <ScrollMemory value={scroll}>
    <ReactFlowProvider>
      <SculptedFrame
        canvasLabel="Space"
        scrollBody={false}
        bottomDock={
          shown ? (
            <AskDock
              tools={tools}
              value={ask.draft}
              onChange={ask.setDraft}
              onSubmit={(question) => void ask.ask(question)}
              disabled={ask.isWaiting || marker === null}
              input={askInput}
            />
          ) : undefined
        }
        aboveDock={
          ask.asked ? (
            <AskAnswer
              asked={ask.asked}
              titles={titles}
              openerOf={openerOf}
              box={answerBox}
              canResearch={!cannotResearch}
              onStop={ask.stop}
              onClose={closeAnswer}
              onSettings={openSettings}
              onResearch={() => setResearching(true)}
              onAddNote={newNote}
            />
          ) : null
        }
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
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label="Research up to here"
                      disabled={cannotResearch}
                      onClick={() => setResearching(true)}
                    >
                      <SearchIcon />
                    </button>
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
                    <button type="button" className="btn" disabled={cannotResearch} onClick={() => setResearching(true)}>
                      <SearchIcon size={14} />
                      Research up to here
                    </button>
                    {hasCanvas && view === 'graph' ? <ZoomControls top={mapTop} /> : null}
                  </>
                )
              }
            />
          </div>
        }
        subHeader={
          <div className="space-subheader">
          <div className="view-switch">
            <ViewTabs
              items={VIEWS.map((item) =>
                item.id === 'cast' && view === 'cast' && !stale ? { ...item, count: shown?.cast?.cast.length } : item,
              )}
              activeId={view}
              onSelect={show}
            />
          </div>
          <div className="space-status">
            {status}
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
              onEdit={(record) => setEditing({ type: 'beat', record })}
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
          ) : shown && !stale && view === 'cast' && shown.cast ? (
            <CastView
              api={space.api}
              data={shown.cast}
              titles={titles}
              inGraph={new Set(entities.map((entity) => entity.id))}
              at={at}
              department={department}
              onDepartment={setDepartment}
              sync={{ busy: sync.busy, error: sync.error, done: synced, start: syncCast }}
              onOpen={openInGraph}
              onEdit={setEditing}
              onLink={setLinking}
            />
          ) : error ? null : view === 'cast' ? (
            <CastSkeleton />
          ) : (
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
                onEdit={setEditing}
                confidence={confidence}
                allLines={allLines}
                top={mapTop}
                marker={JSON.stringify(shown.graph.progress)}
                onWhy={(id) => {
                  if (!isPhone) askInput.current?.focus();
                  void ask.ask(`Why does "${entities.find((entity) => entity.id === id)!.name}" matter?`.slice(0, MAX_QUESTION), id);
                }}
                canAsk={!ask.isWaiting}
                answer={answerCards}
                cover={answerBox}
                pick={pick}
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
              <button type="button" className="btn btn--primary" disabled={cannotResearch} onClick={() => setResearching(true)}>
                Research up to here
              </button>
              <button type="button" className="btn" onClick={newNote}>
                Add note
              </button>
            </section>
          </div>
        )}
      </SculptedFrame>
      {editing && data && title ? (
        <EditDialog
          target={editing}
          api={space.api}
          spaceId={spaceId}
          save={space.edit}
          titles={titles}
          titleId={title.id}
          markerOf={markerOf}
          entities={entities}
          beats={data.timeline?.beats ?? []}
          onClose={(gone) => {
            deleted.current = gone;
            setEditing(null);
          }}
        />
      ) : null}
      {researching && data && title && !stale ? (
        <ResearchDialog
          api={space.api}
          spaceId={spaceId}
          title={title}
          at={at}
          onStarted={(started) => void space.followResearch(async () => ({ run: started }))}
          onSettings={openSettings}
          onManageTitles={manageTitles}
          onClose={() => setResearching(false)}
        />
      ) : null}
      {linking && data ? (
        <LinkTitleModal
          api={space.api}
          spaceId={spaceId}
          title={linking}
          onLinked={() => {
            deleted.current = 'note';
            setSynced(false);
            setLinking(null);
            space.retry();
          }}
          onClose={() => setLinking(null)}
        />
      ) : null}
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
