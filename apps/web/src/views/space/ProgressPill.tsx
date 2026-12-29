import type { SetProgressRequest, SpaceMode, SpaceTitle } from '@subtext/shared';
import { ChevronDownIcon } from '../../components/Icons';
import { markerLabel, seasonChoices, stepMarker } from './progress';

export interface ProgressPillProps {
  titles: readonly SpaceTitle[];
  title: SpaceTitle;
  marker: SetProgressRequest;
  mode: SpaceMode;
  onTitle: (titleId: string) => void;
  onMarker: (marker: SetProgressRequest) => void;
  onMode: (mode: SpaceMode) => void;
}

const valueOf = (marker: SetProgressRequest) =>
  marker.status === 'in_progress' ? `${marker.season}:${marker.episode}` : marker.status;

function markerOf(value: string): SetProgressRequest {
  if (value === 'not_started' || value === 'watched') return { status: value };
  const [season, episode] = value.split(':').map(Number) as [number, number];
  return { status: 'in_progress', season, episode };
}

export function ProgressPill({ titles, title, marker, mode, onTitle, onMarker, onMode }: ProgressPillProps) {
  const option = (value: string) => (
    <option key={value} value={value}>
      {markerLabel(title, markerOf(value))}
    </option>
  );
  const step = (delta: 1 | -1) => {
    const next = stepMarker(title, marker, delta);
    return (
      <button
        type="button"
        className={`icon-btn progress-step${delta === 1 ? ' progress-step--next' : ''}`}
        aria-label={delta === 1 ? 'One step forward' : 'One step back'}
        // Not `disabled`: that would drop the focus of somebody stepping with the keyboard.
        aria-disabled={!next}
        onClick={() => next && onMarker(next)}
      >
        <ChevronDownIcon />
      </button>
    );
  };

  return (
    <div className="progress-bar">
      <div className="progress-pill" role="group" aria-label="Viewing progress">
        {titles.length > 1 ? (
          <select
            className="progress-select progress-select--title"
            aria-label="Title"
            value={title.id}
            onChange={(event) => onTitle(event.target.value)}
          >
            {titles.map((item) => (
              <option key={item.id} value={item.id}>
                {item.title}
              </option>
            ))}
          </select>
        ) : null}
        {step(-1)}
        <select
          className="progress-select mono"
          aria-label={`Watched in ${title.title}`}
          value={valueOf(marker)}
          onChange={(event) => onMarker(markerOf(event.target.value))}
        >
          {option('not_started')}
          {seasonChoices(title, marker).map(({ season, episodes }) => (
            <optgroup key={season} label={`Season ${season}`}>
              {episodes.map((episode) => option(`${season}:${episode}`))}
            </optgroup>
          ))}
          {option('watched')}
        </select>
        {step(1)}
      </div>
      <div className="view-tabs progress-mode" role="group" aria-label="Mode">
        {(['prepare', 'debrief'] as const).map((item) => (
          <button
            key={item}
            type="button"
            className={`view-tab${mode === item ? ' view-tab--active' : ''}`}
            aria-pressed={mode === item}
            onClick={() => mode !== item && onMode(item)}
          >
            {item === 'prepare' ? 'Prepare' : 'Debrief'}
          </button>
        ))}
      </div>
    </div>
  );
}
