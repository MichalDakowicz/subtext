import { NOT_STARTED_COORD, type SpaceMode } from '@subtext/shared';

const INITIAL_MODE: SpaceMode = 'prepare';

export function App() {
  const [season, episode] = NOT_STARTED_COORD;

  return (
    <div className="subtext-shell">
      <main className="subtext-canvas">
        <section className="subtext-shell-card" aria-label="Subtext workspace shell">
          <h1 className="subtext-wordmark">Subtext.</h1>
          <p className="subtext-copy">
            Spoiler-gated companion workspace for movies, series, and franchises.
          </p>
          <div className="subtext-meta">
            <span className="subtext-dot" aria-hidden="true" />
            <span>
              {INITIAL_MODE.toUpperCase()} · S{String(season).padStart(2, '0')} E
              {String(episode).padStart(2, '0')}
            </span>
          </div>
        </section>
      </main>
    </div>
  );
}
