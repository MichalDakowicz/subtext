import { useMemo, useRef, useState } from 'react';
import type { SetProgressRequest, SpaceTitle, TimelineResponse, VisibleBeat } from '@subtext/shared';
import { LockIcon } from '../../components/Icons';
import { useEpisodeTag } from '../../lib/episode-tag';
import { BeatDrawer } from './BeatDrawer';
import { OpenInGraph, Page, Source } from './reading';
import { Confidence } from '../../components/canvas/NodeSummary';
import { graphNodeOf } from './subtext';
import { byEpisode, flashbacks, hiddenRange, orderBeats, type Order } from './timeline';

export interface TimelineViewProps {
  data: TimelineResponse;
  /** In watch order. */
  titles: readonly SpaceTitle[];
  markerOf: (titleId: string) => SetProgressRequest;
  /** The progress marker of the chosen title, written out. */
  at: string;
  order: Order;
  onOrder: (order: Order) => void;
  /** 'all' or a title id. */
  only: string;
  onOnly: (titleId: string) => void;
  onOpen: (entityId: string) => void;
  /** Without a beat: a new one. */
  onEdit: (beat?: VisibleBeat) => void;
}

export function TimelineView({ data, titles, markerOf, at, order, onOrder, only, onOnly, onOpen, onEdit }: TimelineViewProps) {
  const tag = useEpisodeTag();
  const [marked, setMarked] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  /** The row the panel was opened from: focus goes back to it. */
  const opener = useRef<HTMLElement | null>(null);
  const several = titles.length > 1;
  const chosen = titles.some((title) => title.id === only) ? only : 'all';

  const beats = useMemo(() => new Map(data.beats.map((beat) => [beat.id, beat])), [data.beats]);
  const entities = useMemo(
    () => new Map(data.entities.filter((entity) => entity.lane !== 'glossary').map((entity) => [entity.id, entity])),
    [data.entities],
  );
  // Over all beats, so that filtering a title does not change what counts as one.
  const earlier = useMemo(() => flashbacks(data.beats), [data.beats]);
  // A beat that left the data (progress rewound) shows nothing, and stays closed when it comes back.
  const open = openId === null ? undefined : beats.get(openId);
  if (openId !== null && !open) setOpenId(null);
  const groups = byEpisode(
    orderBeats(
      data.beats.filter((beat) => chosen === 'all' || beat.titleId === chosen),
      order,
    ),
  );
  const hidden = titles.flatMap((title) => {
    if (chosen !== 'all' && title.id !== chosen) return [];
    const range = hiddenRange(title, markerOf(title.id));
    if (!range) return [];
    if (!several) return [{ title, range }];
    // A film is named in the sentence, the episodes of a series stand behind its name.
    return [{ title, range: title.mediaType === 'movie' ? `${title.title} is hidden.` : `${title.title}: ${range}` }];
  });

  function jump(id: string) {
    if (chosen !== 'all' && beats.get(id)!.titleId !== chosen) onOnly('all');
    setMarked(id);
    requestAnimationFrame(() => {
      const target = document.getElementById(`beat-${id}`);
      target?.scrollIntoView({ block: 'center' });
      target?.focus({ preventScroll: true });
    });
  }

  function show(id: string) {
    opener.current = document.getElementById(`beat-${id}`)?.querySelector('h3 button') ?? null;
    setOpenId(id);
  }

  function close() {
    setOpenId(null);
    requestAnimationFrame(() => opener.current?.focus({ preventScroll: true }));
  }

  const links = (label: string, targets: readonly VisibleBeat[]) =>
    targets.length > 0 ? (
      <p className="read-links">
        <span>{label}</span>
        {targets.map((target) => (
          <button key={target.id} type="button" className="read-link" onClick={() => jump(target.id)}>
            {target.title}
          </button>
        ))}
      </p>
    ) : null;

  return (
    <div className="canvas-root">
    <Page view="timeline">
      <header className="read-header">
        <h1>Timeline</h1>
        <div className="view-tabs" role="group" aria-label="Order">
          {(['episode', 'story'] as const).map((item) => (
            <button
              key={item}
              type="button"
              className={`view-tab${order === item ? ' view-tab--active' : ''}`}
              aria-pressed={order === item}
              onClick={() => onOrder(item)}
            >
              {item === 'episode' ? 'Episode order' : 'Story chronology'}
            </button>
          ))}
        </div>
        {several ? (
          <select className="read-select" aria-label="Show title" value={chosen} onChange={(e) => onOnly(e.target.value)}>
            <option value="all">All titles</option>
            {titles.map((title) => (
              <option key={title.id} value={title.id}>
                {title.title}
              </option>
            ))}
          </select>
        ) : null}
        <button type="button" className="btn" onClick={() => onEdit()}>
          Add beat
        </button>
      </header>

      {groups.length === 0 ? <p className="read-empty">No timeline beats yet at {at}.</p> : null}

      {groups.map((group) => (
        <section key={group.key} className="read-row">
          <h2 className="read-margin">
            <span className="mono">{tag(group.titleId, group.season, group.episode)}</span>
            {several ? <span>{titles.find((title) => title.id === group.titleId)?.title}</span> : null}
          </h2>
          <div className="read-items">
            {group.beats.map((beat) => {
              const cause = beat.causeBeatId ? beats.get(beat.causeBeatId) : undefined;
              const involved = beat.linkedEntityIds.flatMap((id) => entities.get(id) ?? []);
              const node = graphNodeOf(beat, entities);
              return (
                <article
                  key={beat.id}
                  id={`beat-${beat.id}`}
                  tabIndex={-1}
                  className={`read-item read-item--opens${marked === beat.id ? ' read-item--marked' : ''}`}
                  onClick={(event) => {
                    // What can be clicked in the row does its own thing.
                    if (!(event.target as Element).closest('button, a') && !window.getSelection()?.toString()) show(beat.id);
                  }}
                >
                  {order === 'story' && earlier.has(beat.id) ? <span className="read-flag">Flashback</span> : null}
                  <h3>
                    <button type="button" className="read-title" onClick={() => show(beat.id)}>
                      {beat.title}
                    </button>
                  </h3>
                  <p className="read-seen">{beat.summary}</p>
                  {beat.subtext ? <p className="read-meant">{beat.subtext}</p> : null}
                  {involved.length > 0 ? (
                    <p className="read-links">
                      <span>In it</span>
                      {involved
                        .sort((a, b) => Number(b.kind === 'character') - Number(a.kind === 'character'))
                        .map((entity) => (
                          <button
                            key={entity.id}
                            type="button"
                            className="read-link"
                            aria-label={`Open ${entity.name} in graph`}
                            onClick={() => onOpen(entity.id)}
                          >
                            {entity.name}
                          </button>
                        ))}
                    </p>
                  ) : null}
                  {links('Because of', cause ? [cause] : [])}
                  {links(
                    'Leads to',
                    data.beats.filter((other) => other.causeBeatId === beat.id),
                  )}
                  <div className="read-cite">
                    <Confidence interpretation={beat.confidence === 'interpretation'} />
                    <Source url={beat.sourceUrl} label={null} />
                    {node ? <OpenInGraph name={beat.title} onOpen={() => onOpen(node)} /> : null}
                    <button type="button" className="read-link" aria-label={`Edit ${beat.title}`} onClick={() => onEdit(beat)}>
                      Edit
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      ))}

      {hidden.length > 0 ? (
        <aside className="read-curtain" aria-label="Spoiler boundary">
          <LockIcon size={16} />
          <div>
            {hidden.map(({ title, range }) => (
              <p key={title.id}>{range}</p>
            ))}
            <p className="read-curtain-note">Advance your progress marker as you watch.</p>
          </div>
        </aside>
      ) : null}
    </Page>
    {open ? (
      <BeatDrawer
        beat={open}
        involved={open.linkedEntityIds.flatMap((id) => entities.get(id) ?? [])}
        node={graphNodeOf(open, entities)}
        onOpen={onOpen}
        onEdit={onEdit}
        onClose={close}
      />
    ) : null}
    </div>
  );
}
