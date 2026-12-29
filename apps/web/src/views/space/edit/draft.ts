import {
  isVisibleAtProgress,
  NewBeatSchema,
  NewEdgeSchema,
  NewEntitySchema,
  NewFactSchema,
  type SetProgressRequest,
  type SpaceTitle,
} from '@subtext/shared';
import type { EditTarget } from '../../../components/canvas/edit-target';
import { seasonChoices, stepMarker } from '../progress';

/** A form as it is typed. `at` is "season:episode". */
export interface Draft {
  text: Record<string, string>;
  /** The notes a beat involves. */
  linked: string[];
}

export const SCHEMAS = { note: NewEntitySchema, fact: NewFactSchema, edge: NewEdgeSchema, beat: NewBeatSchema };

/** Which fields say when something happens. They only change together. */
export const PLACE = {
  note: ['debutTitleId', 'debutSeason', 'debutEpisode'],
  fact: ['sourceTitleId', 'sourceSeason', 'sourceEpisode'],
  edge: ['sourceTitleId', 'sourceSeason', 'sourceEpisode'],
  beat: ['titleId', 'season', 'episode'],
} as const;

/** The episode the marker stands on, as records are tagged. A finished series: its last known episode. */
export function markerPlace(title: SpaceTitle, marker: SetProgressRequest): string {
  const film = title.mediaType === 'movie';
  if (marker.status === 'not_started') return '0:0';
  if (film) return '1:1';
  const here = marker.status === 'watched' ? stepMarker(title, marker, -1) : marker;
  return here?.status === 'in_progress' ? `${here.season}:${here.episode}` : '1:1';
}

/** Every episode a record can be tagged with, past the marker too. */
export function places(title: SpaceTitle, current: string): string[] {
  const [season = 0, episode = 0] = current.split(':').map(Number);
  const marker: SetProgressRequest =
    season > 0 ? { status: 'in_progress', season, episode } : { status: 'not_started' };
  const all =
    title.mediaType === 'movie'
      ? ['0:0', '1:1']
      : ['0:0', ...seasonChoices(title, marker).flatMap((s) => s.episodes.map((e) => `${s.season}:${e}`))];
  return all.includes(current) ? all : [...all, current];
}

export function isAhead(title: SpaceTitle, marker: SetProgressRequest, place: string): boolean {
  const [sourceSeason, sourceEpisode] = place.split(':').map(Number) as [number, number];
  return !isVisibleAtProgress(
    { sourceTitleId: title.id, sourceSeason, sourceEpisode },
    { [title.id]: { season: 0, episode: 0, ...marker, mediaType: title.mediaType } },
  );
}

const PLAIN = {
  note: { kind: 'character', name: '', subtitle: '', actorName: '', department: '' },
  fact: { layer: 'on_screen', content: '', confidence: 'confirmed', sourceTimestamp: '', sourceLabel: '', sourceUrl: '' },
  edge: { fromEntityId: '', label: '', toEntityId: '', explanation: '', confidence: 'confirmed', sourceUrl: '' },
  beat: { title: '', summary: '', subtext: '', causeBeatId: '', confidence: 'confirmed', sourceUrl: '' },
};

export function startDraft(target: EditTarget, titleId: string, place: string): Draft {
  const record = target.record as unknown as Record<string, unknown> | undefined;
  const [titleKey, seasonKey, episodeKey] = PLACE[target.type];
  const text: Record<string, string> = Object.fromEntries(
    Object.entries(PLAIN[target.type]).map(([key, plain]) => [key, record ? String(record[key] ?? '') : plain]),
  );
  text.titleId = record ? String(record[titleKey]) : titleId;
  text.at = record ? `${record[seasonKey]}:${record[episodeKey]}` : place;
  if (target.type === 'edge' && !record) text.fromEntityId = target.from ?? '';
  if (target.type === 'fact' && !record && target.layer) text.layer = target.layer;
  return { text, linked: target.type === 'beat' ? [...(target.record?.linkedEntityIds ?? [])] : [] };
}

/** The draft as the server takes a new record. Empty optional fields are null. */
export function toBody(type: EditTarget['type'], { text, linked }: Draft): Record<string, unknown> {
  const { titleId, at = '', ...fields } = text;
  const [titleKey, seasonKey, episodeKey] = PLACE[type];
  const [season, episode] = at.split(':').map(Number);
  const optional = ['subtitle', 'actorName', 'department', 'sourceTimestamp', 'sourceLabel', 'sourceUrl'];
  return {
    ...Object.fromEntries(
      Object.entries(fields).map(([key, value]) => [
        key,
        value.trim() === '' && [...optional, 'explanation', 'subtext', 'causeBeatId'].includes(key) ? null : value.trim(),
      ]),
    ),
    ...(type === 'note' && fields.kind !== 'character' ? { actorName: null } : {}),
    ...(type === 'beat' ? { linkedEntityIds: linked } : {}),
    [titleKey]: titleId,
    [seasonKey]: season,
    [episodeKey]: episode,
  };
}

/** Only what was changed goes out: the rest stays as stored, also what another device saved in the meantime. */
export function changedFields(type: EditTarget['type'], before: Record<string, unknown>, after: Record<string, unknown>) {
  const changed = new Set(Object.keys(after).filter((key) => JSON.stringify(after[key]) !== JSON.stringify(before[key])));
  if (PLACE[type].some((key) => changed.has(key))) PLACE[type].forEach((key) => changed.add(key));
  // The ends of a connection are fixed.
  if (type === 'edge') ['fromEntityId', 'toEntityId'].forEach((key) => changed.delete(key));
  return Object.fromEntries([...changed].map((key) => [key, after[key]]));
}
