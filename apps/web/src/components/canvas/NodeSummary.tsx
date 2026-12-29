import type { Confidence as Backing } from '@subtext/shared';
import { useEpisodeTag } from '../../lib/episode-tag';
import { subLine, type CanvasEntity } from './graph';
import { Portrait } from './Portrait';

export function Confidence({ interpretation }: { interpretation: boolean }) {
  return (
    <span className="canvas-confidence">
      <span className={`canvas-dot${interpretation ? ' canvas-dot--inferred' : ''}`} aria-hidden="true" />
      {interpretation ? 'Interpretation' : 'Confirmed'}
    </span>
  );
}

/** Portrait, name, sub line and debut tag: the face of a node on the canvas and in the phone list. */
export function NodeSummary({ entity, backing }: { entity: CanvasEntity; backing: Backing | null }) {
  const tag = useEpisodeTag();
  return (
    <span className="canvas-summary">
      <Portrait entity={entity} />
      <span className="canvas-summary-text">
        <span className="canvas-name">{entity.name}</span>
        <span className="canvas-sub">{subLine(entity)}</span>
        <span className="canvas-meta">
          <span className="mono">{tag(entity.debutTitleId, entity.debutSeason, entity.debutEpisode)}</span>
          {backing ? <Confidence interpretation={backing === 'interpretation'} /> : null}
        </span>
      </span>
    </span>
  );
}
