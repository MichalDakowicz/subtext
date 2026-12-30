import { useState } from 'react';
import { SpacesIcon, SubtextLayersIcon, TimelineIcon } from '../Icons';
import type { CanvasEntity } from './graph';

const LANE_ICONS = {
  factions_places: SpacesIcon,
  turning_points: TimelineIcon,
  subtext_motifs: SubtextLayersIcon,
};

/** Actor photo for characters (initials without one that loads), lane icon for everything else. */
export function Portrait({ entity, large = false }: { entity: CanvasEntity; large?: boolean }) {
  const [broken, setBroken] = useState<string | null>(null);
  const className = `canvas-portrait canvas-portrait--${entity.lane}${large ? ' canvas-portrait--large' : ''}`;
  if (entity.kind === 'character' && entity.actorProfilePath && entity.actorProfilePath !== broken) {
    return (
      <img
        className={className}
        src={`https://image.tmdb.org/t/p/w185${entity.actorProfilePath}`}
        // A small one is part of a button that has the name already.
        alt={large ? [entity.actorName, entity.name].filter(Boolean).join(' as ') : ''}
        loading="lazy"
        referrerPolicy="no-referrer"
        draggable={false}
        onError={() => setBroken(entity.actorProfilePath)}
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
          // Not the quote of a nickname.
          .flatMap((word) => /[\p{L}\p{N}]/u.exec(word) ?? [])
          .slice(0, 2)
          .join('')
      )}
    </span>
  );
}
