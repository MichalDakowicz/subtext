import { SpacesIcon, SubtextLayersIcon, TimelineIcon } from '../Icons';
import type { CanvasEntity } from './graph';

const LANE_ICONS = {
  factions_places: SpacesIcon,
  turning_points: TimelineIcon,
  subtext_motifs: SubtextLayersIcon,
};

/** Actor photo for characters (initials without one), lane icon for everything else. */
export function Portrait({ entity, large = false }: { entity: CanvasEntity; large?: boolean }) {
  const className = `canvas-portrait canvas-portrait--${entity.lane}${large ? ' canvas-portrait--large' : ''}`;
  if (entity.kind === 'character' && entity.actorProfilePath) {
    return (
      <img
        className={className}
        src={`https://image.tmdb.org/t/p/w185${entity.actorProfilePath}`}
        alt=""
        draggable={false}
      />
    );
  }
  const Icon = entity.lane === 'characters' || entity.lane === 'glossary' ? null : LANE_ICONS[entity.lane];
  return (
    <span className={className} aria-hidden="true">
      {Icon ? (
        <Icon />
      ) : (
        entity.name
          .split(/\s+/)
          .slice(0, 2)
          .map((word) => [...word][0])
          .join('')
      )}
    </span>
  );
}
