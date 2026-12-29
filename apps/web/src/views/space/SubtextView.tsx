import { useMemo } from 'react';
import type {
  BriefingResponse,
  SetProgressRequest,
  SpaceMode,
  SpaceTitle,
  VisibleBeat,
  VisibleEntity,
} from '@subtext/shared';
import type { TitleOrder } from '../../components/canvas/graph';
import { useEpisodeTag } from '../../lib/episode-tag';
import { OpenInGraph, Page, Source, Statement } from './reading';
import { markerLabel } from './progress';
import { debriefNotes, motifsOf, pickBriefing, type Note } from './subtext';

export type SubtextFilter = 'all' | 'confirmed' | 'interpretation' | 'motifs';

const FILTERS: readonly { id: SubtextFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'confirmed', label: 'Confirmed' },
  { id: 'interpretation', label: 'Interpretation' },
  { id: 'motifs', label: 'Motifs' },
];

export interface SubtextViewProps {
  mode: SpaceMode;
  briefing: BriefingResponse;
  /** The nodes of the graph with their facts. */
  entities: readonly VisibleEntity[];
  beats: readonly VisibleBeat[];
  /** In watch order. */
  titles: readonly SpaceTitle[];
  titleOrder: TitleOrder;
  /** The title chosen in the progress control. */
  titleId: string | undefined;
  markerOf: (titleId: string) => SetProgressRequest;
  at: string;
  filter: SubtextFilter;
  onFilter: (filter: SubtextFilter) => void;
  onOpen: (entityId: string) => void;
}

export function SubtextView(props: SubtextViewProps) {
  return <Page view={`subtext:${props.mode}`}>{props.mode === 'prepare' ? <Prepare {...props} /> : <Debrief {...props} />}</Page>;
}

/** Which title and episode a text is about. */
function useWhere(titles: readonly SpaceTitle[]) {
  const tag = useEpisodeTag();
  return (titleId: string, season: number, episode: number) => {
    const title = titles.length > 1 ? titles.find((item) => item.id === titleId)?.title : undefined;
    return [title, tag(titleId, season, episode)].filter(Boolean).join(', ');
  };
}

function Prepare({ briefing: data, entities, titles, titleId, markerOf, at, onOpen }: SubtextViewProps) {
  const where = useWhere(titles);
  const briefing = pickBriefing(data.briefings, 'prepare', titleId);
  const spotlight = new Map(data.spotlight.map((entity) => [entity.id, entity]));
  const watchFor = briefing?.spotlightEntityIds.flatMap((id) => spotlight.get(id) ?? []) ?? [];
  const onCanvas = new Set(entities.map((entity) => entity.id));
  const several = titles.length > 1;

  return (
    <>
      <header className="read-header">
        <h1>Before you watch</h1>
      </header>

      {briefing ? (
        <div className="read-lead">
          <p>{briefing.summary}</p>
          <span className="read-cite">
            <span>Written for: {where(briefing.titleId, briefing.season, briefing.episode)}</span>
            <Source url={briefing.sourceUrl} label={null} />
          </span>
        </div>
      ) : (
        <p className="read-empty">No briefing yet at {at}.</p>
      )}

      {watchFor.length > 0 ? (
        <section className="read-row">
          <h2 className="read-margin">Who to watch for</h2>
          <div className="read-items">
            {watchFor.map((entity) => {
              const cue = entity.facts.find((fact) => fact.layer === 'visual_cue');
              return (
                <article key={entity.id} className="read-item">
                  <h3>{entity.name}</h3>
                  <p className="read-seen">{[entity.actorName, entity.subtitle].filter(Boolean).join(', ')}</p>
                  {cue ? <p className="read-meant">{cue.content}</p> : null}
                  {onCanvas.has(entity.id) ? (
                    <div className="read-cite">
                      <OpenInGraph name={entity.name} onOpen={() => onOpen(entity.id)} />
                    </div>
                  ) : null}
                </article>
              );
            })}
          </div>
        </section>
      ) : null}

      {data.glossary.length > 0 ? (
        <section className="read-row">
          <h2 className="read-margin">Key terms</h2>
          <dl className="read-terms">
            {data.glossary.map((term) => (
              <div key={term.id}>
                <dt>{term.name}</dt>
                <dd>{term.facts[0]?.content ?? term.subtitle}</dd>
              </div>
            ))}
          </dl>
        </section>
      ) : null}

      {several || briefing?.watchOrderNotes ? (
        <section className="read-row">
          <h2 className="read-margin">Watch order</h2>
          <div className="read-items">
            {several ? (
              <ol className="read-order">
                {titles.map((title) => (
                  <li key={title.id}>
                    <span>{title.title}</span>
                    <span className="mono">{markerLabel(title, markerOf(title.id))}</span>
                  </li>
                ))}
              </ol>
            ) : null}
            {briefing?.watchOrderNotes ? <p className="read-seen">{briefing.watchOrderNotes}</p> : null}
          </div>
        </section>
      ) : null}
    </>
  );
}

function Debrief(props: SubtextViewProps) {
  const { briefing: data, entities, beats, titles, titleOrder, titleId, at, filter, onFilter, onOpen } = props;
  const where = useWhere(titles);
  const briefing = pickBriefing(data.briefings, 'debrief', titleId);
  const notes = useMemo(() => debriefNotes(entities, beats, titleOrder), [entities, beats, titleOrder]);
  const motifs = useMemo(() => motifsOf(entities, beats, titleOrder), [entities, beats, titleOrder]);

  const kept = filter === 'confirmed' || filter === 'interpretation' ? filter : null;
  const shownNotes =
    filter === 'motifs'
      ? []
      : notes.flatMap((note) => {
          const meant = note.meant.filter((line) => !kept || line.confidence === kept);
          return meant.length > 0 ? [{ ...note, meant }] : [];
        });
  const shownMotifs = motifs.flatMap((motif) => {
    const places = motif.places.flatMap((place) => {
      const lines = place.lines.filter((line) => !kept || line.confidence === kept);
      return lines.length > 0 ? [{ ...place, lines }] : [];
    });
    return places.length > 0 || !kept ? [{ ...motif, places }] : [];
  });

  const episodes: { key: string; label: string; notes: Note[] }[] = [];
  for (const note of shownNotes) {
    const key = `${note.titleId}:${note.season}:${note.episode}`;
    const last = episodes.at(-1);
    if (last?.key === key) last.notes.push(note);
    else episodes.push({ key, label: where(note.titleId, note.season, note.episode), notes: [note] });
  }

  const nothing = notes.length === 0 && motifs.length === 0;

  return (
    <>
      <header className="read-header">
        <h1>What was easy to miss</h1>
        {nothing ? null : (
          <div className="view-tabs" role="group" aria-label="Show">
            {FILTERS.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`view-tab${filter === item.id ? ' view-tab--active' : ''}`}
                aria-pressed={filter === item.id}
                onClick={() => onFilter(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>
        )}
      </header>

      {briefing && filter === 'all' ? (
        <div className="read-lead">
          <p>{briefing.summary}</p>
          <span className="read-cite">
            <span>Written after: {where(briefing.titleId, briefing.season, briefing.episode)}</span>
            <Source url={briefing.sourceUrl} label={null} />
          </span>
        </div>
      ) : null}

      {nothing ? <p className="read-empty">No subtext notes yet at {at}.</p> : null}
      {!nothing && shownNotes.length === 0 && shownMotifs.length === 0 ? (
        <p className="read-empty">
          {filter === 'motifs' ? 'No motifs yet' : `Nothing marked as ${filter === 'confirmed' ? 'confirmed' : 'interpretation'}`}{' '}
          at {at}.
        </p>
      ) : null}

      {episodes.map((episode) => (
        <section key={episode.key} className="read-row">
          <h2 className="read-margin mono">{episode.label}</h2>
          <div className="read-items">
            {episode.notes.map((note) => (
              <article key={note.id} className="read-item">
                <h3>{note.name}</h3>
                {note.seen.length > 0 ? (
                  <div className="read-on-screen">
                    <h4>On screen</h4>
                    {note.seen.map((line) => (
                      <Statement key={line.id} line={line} className="read-seen" />
                    ))}
                  </div>
                ) : null}
                {note.meant.map((line) => (
                  <Statement key={line.id} line={line} className="read-meant" />
                ))}
                {note.entityId ? (
                  <div className="read-cite">
                    <OpenInGraph name={note.name} onOpen={() => onOpen(note.entityId!)} />
                  </div>
                ) : null}
              </article>
            ))}
          </div>
        </section>
      ))}

      {shownMotifs.length > 0 ? (
        <section aria-label="Motifs">
          <h2 className="read-section">Motifs</h2>
          {shownMotifs.map(({ entity, places }) => (
            <article key={entity.id} className="read-motif">
              <h3>{entity.name}</h3>
              {entity.subtitle ? <p className="read-seen">{entity.subtitle}</p> : null}
              <div className="read-cite">
                <OpenInGraph name={entity.name} onOpen={() => onOpen(entity.id)} />
              </div>
              {places.map((place) => (
                <div key={`${place.titleId}:${place.season}:${place.episode}`} className="read-row read-row--place">
                  <h4 className="read-margin mono">{where(place.titleId, place.season, place.episode)}</h4>
                  <div className="read-items">
                    {place.lines.map((line) => (
                      <Statement key={line.id} line={line} className={line.meant ? 'read-meant' : 'read-seen'} />
                    ))}
                  </div>
                </div>
              ))}
            </article>
          ))}
        </section>
      ) : null}
    </>
  );
}
