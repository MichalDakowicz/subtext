import { useMemo } from 'react';
import type { CastResponse, SpaceTitle, VisibleEntity } from '@subtext/shared';
import type { Api } from '../../api/client';
import { Banner } from '../../components/Banner';
import type { EditTarget } from '../../components/canvas/edit-target';
import { Portrait } from '../../components/canvas/Portrait';
import { TmdbNotice } from '../../components/TmdbNotice';
import { useWhere } from '../../lib/episode-tag';
import { useTitleSearch } from '../library/title-search';
import { TitleSearchNote } from '../library/TitleEntry';
import { OpenInGraph, Page } from './reading';
import './cast.css';

export interface CastViewProps {
  api: Api;
  data: CastResponse;
  /** In watch order. */
  titles: readonly SpaceTitle[];
  /** The ids of the notes on the graph. */
  inGraph: ReadonlySet<string>;
  at: string;
  /** '' for all. */
  department: string;
  onDepartment: (department: string) => void;
  sync: { busy: boolean; error: string | null; done: boolean; start: () => void };
  onOpen: (entityId: string) => void;
  onEdit: (target: EditTarget) => void;
  onLink: (title: SpaceTitle) => void;
}

export function CastView({ api, data, titles, inGraph, at, department, onDepartment, sync, onOpen, onEdit, onLink }: CastViewProps) {
  const key = useTitleSearch(api, 'load the cast');
  const where = useWhere(titles);
  const unlinked = titles.filter((title) => title.tmdbId === null);
  const isOnTmdb = unlinked.length < titles.length;
  const guests = useMemo(() => new Set(data.guests), [data.guests]);
  const departments = useMemo(() => {
    const counts = new Map<string, number>();
    data.cast.forEach((entity) => entity.department && counts.set(entity.department, (counts.get(entity.department) ?? 0) + 1));
    return [...counts];
  }, [data.cast]);
  const cast = useMemo(() => {
    const place = ({ debutTitleId, debutSeason: season, debutEpisode: episode }: VisibleEntity) => {
      const isBefore = season === 0 && episode === 0;
      // Before watching comes first in every title, and a special after its series.
      return [Number(!isBefore), titles.findIndex((title) => title.id === debutTitleId), Number(season === 0), season, episode];
    };
    return [...data.cast].sort((a, b) => {
      const [here, there] = [place(a), place(b)];
      return here.map((value, index) => value - there[index]!).find((difference) => difference !== 0) ?? 0;
    });
  }, [data.cast, titles]);
  // The chosen one can be gone at an earlier marker.
  const chosen = departments.some(([name]) => name === department) ? department : '';
  const shown = cast.filter((entity) => !chosen || entity.department === chosen);
  const main = shown.filter(({ id }) => !guests.has(id));
  const others = shown.filter(({ id }) => guests.has(id));
  const since = (entity: VisibleEntity) => where(entity.debutTitleId, entity.debutSeason, entity.debutEpisode);

  const edits = (entity: VisibleEntity) => (
    <button
      type="button"
      className="read-link"
      aria-label={`Edit ${entity.name}`}
      onClick={() => onEdit({ type: 'note', record: entity })}
    >
      Edit note
    </button>
  );
  const addCue = (entity: VisibleEntity) => (
    <button
      type="button"
      className="read-link"
      aria-label={`Add cue for ${entity.name}`}
      onClick={() => onEdit({ type: 'fact', entityId: entity.id, layer: 'visual_cue' })}
    >
      Add cue
    </button>
  );

  return (
    <Page view="cast" wide>
      <header className="read-header cast-header">
        <div>
          <h1 tabIndex={-1}>Cast &amp; character look</h1>
          <p>Who is who up to where you are, and what to recognise them by.</p>
        </div>
        {data.cast.length > 0 ? (
          <button type="button" className="btn" onClick={() => onEdit({ type: 'note' })}>
            Add character
          </button>
        ) : null}
        {isOnTmdb ? (
          <button type="button" className="btn" disabled={sync.busy || key !== 'ready'} onClick={sync.start}>
            {sync.busy ? 'Syncing...' : 'Sync TMDB cast'}
          </button>
        ) : null}
      </header>

      <div className="cast-notes">
        {sync.error ? <Banner message={sync.error} /> : null}
        <TitleSearchNote search={key} />
        {unlinked.length > 0 ? (
          <div>
            <p className="auth-field-hint">Not linked to TMDB, so without a cast from there:</p>
            <ul className="cast-unlinked">
              {unlinked.map((title) => (
                <li key={title.id}>
                  <span>{title.title}</span>
                  <button
                    type="button"
                    className="read-link"
                    aria-label={`Find ${title.title} on TMDB`}
                    disabled={sync.busy || key !== 'ready'}
                    onClick={() => onLink(title)}
                  >
                    Find on TMDB
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {sync.done && data.cast.length > 0 ? (
          <p className="auth-field-hint" role="status">
            The cast is up to date.
          </p>
        ) : null}
      </div>

      {departments.length > 0 ? (
        <div className="cast-filter" role="group" aria-label="Show department">
          {[['', data.cast.length] as const, ...departments].map(([name, count]) => (
            <button
              key={name}
              type="button"
              className={`view-tab${chosen === name ? ' view-tab--active' : ''}`}
              aria-pressed={chosen === name}
              onClick={() => onDepartment(name)}
            >
              <span>{name || 'All cast'}</span>
              <span className="view-tab-count">{count}</span>
            </button>
          ))}
        </div>
      ) : null}

      {data.cast.length === 0 ? (
        <section className="cast-empty">
          <p>{sync.done ? `Nobody to show yet at ${at}.` : `No cast yet at ${at}.`}</p>
          <button type="button" className="btn" onClick={() => onEdit({ type: 'note' })}>
            Add character
          </button>
        </section>
      ) : null}

      {main.length > 0 ? (
        <ul className="cast-grid">
          {main.map((entity) => {
            const cues = entity.facts.filter((fact) => fact.layer === 'visual_cue');
            const line = entity.subtitle ?? entity.facts.find((fact) => fact.layer === 'on_screen')?.content;
            return (
              <li key={entity.id} className="cast-card">
                <div className="cast-who">
                  <Portrait entity={entity} large />
                  <div>
                    <span className="cast-since mono">{since(entity)}</span>
                    <h2>{entity.name}</h2>
                    {entity.actorName ? <p>{entity.actorName}</p> : null}
                  </div>
                </div>
                <div className="cast-look">
                  <h3>Visual recognition cues</h3>
                  {cues.map((cue) => (
                    <p key={cue.id}>
                      {cue.content}{' '}
                      <button
                        type="button"
                        className="read-link"
                        aria-label={`Edit cue: ${cue.content}`}
                        onClick={() => onEdit({ type: 'fact', entityId: entity.id, record: cue })}
                      >
                        Edit cue
                      </button>
                    </p>
                  ))}
                  {cues.length === 0 ? <p className="cast-none">None yet. {addCue(entity)}</p> : null}
                  {line ? <p className="read-seen">{line}</p> : null}
                </div>
                <div className="cast-foot">
                  {entity.department ? <span>{entity.department}</span> : null}
                  {edits(entity)}
                  {inGraph.has(entity.id) ? <OpenInGraph name={entity.name} onOpen={() => onOpen(entity.id)} /> : null}
                </div>
              </li>
            );
          })}
        </ul>
      ) : null}

      {others.length > 0 ? (
        <section aria-labelledby="cast-guests">
          <h2 id="cast-guests" className="read-section">
            Guests
          </h2>
          <ul className="cast-guests">
            {others.map((entity) => (
              <li key={entity.id}>
                <Portrait entity={entity} />
                <div>
                  <h3>{entity.name}</h3>
                  <p>{entity.actorName}</p>
                  <div className="read-cite">
                    <span className="mono">{since(entity)}</span>
                    {addCue(entity)}
                    {edits(entity)}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <footer className="cast-notice">
        <TmdbNotice />
      </footer>
    </Page>
  );
}

export function CastSkeleton() {
  return (
    <div className="read-page" role="status" aria-label="Loading">
      <div className="read-column read-column--wide cast-grid">
        {[0, 1, 2, 3, 4, 5].map((tile) => (
          <div key={tile} className="read-skeleton cast-skeleton" />
        ))}
      </div>
    </div>
  );
}
