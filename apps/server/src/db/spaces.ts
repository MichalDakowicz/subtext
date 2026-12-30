import type {
  AddTitleResponse,
  CreateSpaceRequest,
  NewTitle,
  ProgressCoord,
  SpaceDetail,
  SpaceMode,
  SpaceSummary,
  SpaceTitle,
  UpdateSpaceRequest,
  UpdateTitleRequest,
} from '@subtext/shared';
import type { PostgrestError, SupabaseClient } from '@supabase/supabase-js';
import { fail } from '../http.js';
import { databaseError } from './clients.js';
import type { ScopedClient } from './scoped-client.js';

// Every function takes the client of the signed-in user (createUserClient): row-level security hides what is not theirs.
// `listOwnSpaces` and `createSpace` also work without a sign-in, for the user of an access token.

const SPACE_COLUMNS = '*, space_titles(*), viewing_progress(*)';

interface TitleRow {
  id: string;
  space_id: string;
  user_id: string;
  tmdb_id: number | null;
  tvmaze_id: number | null;
  wikipedia_slug: string | null;
  media_type: SpaceTitle['mediaType'];
  title: string;
  release_year: number | null;
  watch_order: number;
  total_seasons: number;
  episode_counts: Record<string, number>;
}

interface ProgressRow {
  title_id: string;
  status: ProgressCoord['status'];
  season: number;
  episode: number;
}

export interface SpaceRow {
  id: string;
  user_id: string;
  name: string;
  mode: SpaceMode;
  created_at: string;
  updated_at: string;
  space_titles: TitleRow[];
  viewing_progress: ProgressRow[];
}

interface CountRow {
  space_id: string;
  entity_count: number;
  cast_count: number;
}

const toTitle = (row: TitleRow): SpaceTitle => ({
  id: row.id,
  spaceId: row.space_id,
  userId: row.user_id,
  tmdbId: row.tmdb_id,
  tvmazeId: row.tvmaze_id,
  wikipediaSlug: row.wikipedia_slug,
  mediaType: row.media_type,
  title: row.title,
  releaseYear: row.release_year,
  watchOrder: row.watch_order,
  totalSeasons: row.total_seasons,
  episodeCounts: row.episode_counts,
});

const toProgress = (row: ProgressRow): ProgressCoord => ({
  titleId: row.title_id,
  status: row.status,
  season: row.season,
  episode: row.episode,
});

export const toSpace = (row: SpaceRow): SpaceDetail => ({
  id: row.id,
  userId: row.user_id,
  name: row.name,
  mode: row.mode,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  titles: row.space_titles.map(toTitle).sort((a, b) => a.watchOrder - b.watchOrder),
  progress: row.viewing_progress.map(toProgress),
});

/** Fields that are left out stay out: undefined does not get into the JSON. */
const toTitleRow = (title: Partial<NewTitle>) => ({
  title: title.title,
  media_type: title.mediaType,
  release_year: title.releaseYear,
  watch_order: title.watchOrder,
  total_seasons: title.totalSeasons,
  episode_counts: title.episodeCounts,
  tmdb_id: title.tmdbId,
  tvmaze_id: title.tvmazeId,
  wikipedia_slug: title.wikipediaSlug,
});

export interface DbResult {
  data: unknown;
  error: PostgrestError | null;
  status: number;
}

/** What can call database functions: the client of a signed-in user, or the scoped one, which adds the id of its user. */
export interface FunctionCaller {
  rpc(name: string, args: Record<string, unknown>): PromiseLike<DbResult>;
}

/** `T` is what the query asked for: the client knows no types of this database. */
export function unwrap<T>({ data, error, status }: DbResult): T {
  if (!error) {
    return data as T;
  }
  if (status === 401) {
    return fail(401, 'Sign in to continue');
  }
  // Class 22 and 23: the database refused a value, for example a NUL character in a name.
  if (/^2[23]/.test(error.code)) {
    return fail(400, 'One of these values cannot be saved');
  }
  if (status === 0 || status >= 502) {
    return fail(503, 'The database does not answer. Try again in a moment.', databaseError({ error, status }));
  }
  throw databaseError({ error, status });
}

/** `hasCast`: it has cards of the cast sync, and those the counts cannot tell from the notes about the same characters. */
export async function listSpaces(db: SupabaseClient): Promise<(SpaceSummary & { hasCast: boolean })[]> {
  const [spaces, counts] = await Promise.all([
    db
      .from('spaces')
      .select(`${SPACE_COLUMNS}, entities(id)`)
      .like('entities.dedup_key', 'tmdb:%')
      .limit(1, { referencedTable: 'entities' })
      .order('updated_at', { ascending: false }),
    db.rpc('visible_space_counts'),
  ]);
  const bySpace = new Map(unwrap<CountRow[]>(counts).map((row) => [row.space_id, row]));
  return unwrap<(SpaceRow & { entities: unknown[] })[]>(spaces).map((row) => {
    const count = bySpace.get(row.id);
    return {
      ...toSpace(row),
      counts: { entities: count?.entity_count ?? 0, cast: count?.cast_count ?? 0 },
      hasCast: row.entities.length > 0,
    };
  });
}

/** Of the user the scoped client is bound to, last changed first. */
export async function listOwnSpaces(db: ScopedClient): Promise<SpaceDetail[]> {
  const rows = await db.select('spaces', SPACE_COLUMNS).order('updated_at', { ascending: false });
  return unwrap<SpaceRow[]>(rows).map(toSpace);
}

export async function createSpace(db: FunctionCaller, request: CreateSpaceRequest): Promise<SpaceDetail> {
  const titles = request.titles.map((title, index) =>
    toTitleRow({ ...title, watchOrder: title.watchOrder ?? index }),
  );
  return toSpace(unwrap(await db.rpc('create_space', { p_name: request.name, p_titles: titles })));
}

export async function getSpace(db: SupabaseClient, spaceId: string): Promise<SpaceDetail | null> {
  const row = unwrap<SpaceRow | null>(
    await db.from('spaces').select(SPACE_COLUMNS).eq('id', spaceId).maybeSingle(),
  );
  return row && toSpace(row);
}

/** Changes with everything in the space. Null when there is no such space. */
export async function getSpaceVersion(db: SupabaseClient, spaceId: string): Promise<string | null> {
  const row = unwrap<{ updated_at: string } | null>(
    await db.from('spaces').select('updated_at').eq('id', spaceId).maybeSingle(),
  );
  return row && row.updated_at;
}

export async function updateSpace(
  db: SupabaseClient,
  spaceId: string,
  changes: UpdateSpaceRequest,
): Promise<SpaceDetail | null> {
  const row = unwrap<SpaceRow | null>(
    await db.from('spaces').update(changes).eq('id', spaceId).select(SPACE_COLUMNS).maybeSingle(),
  );
  return row && toSpace(row);
}

export async function deleteSpace(db: SupabaseClient, spaceId: string): Promise<boolean> {
  return unwrap<unknown[]>(await db.from('spaces').delete().eq('id', spaceId).select('id')).length > 0;
}

export async function addTitle(
  db: SupabaseClient,
  spaceId: string,
  title: NewTitle,
): Promise<AddTitleResponse | null> {
  const added = unwrap<{ title: TitleRow; progress: ProgressRow } | null>(
    await db.rpc('add_space_title', { p_space_id: spaceId, p_title: toTitleRow(title) }),
  );
  return added && { title: toTitle(added.title), progress: toProgress(added.progress) };
}

export async function updateTitle(
  db: SupabaseClient,
  spaceId: string,
  titleId: string,
  { tmdbId, ...rest }: UpdateTitleRequest,
): Promise<SpaceTitle | null> {
  let changes = rest;
  if (tmdbId !== undefined) {
    // The function below leaves this column alone. Asked in the same statement, so two at once cannot both find it empty.
    const linked = unwrap<unknown[]>(
      await db.from('space_titles').update({ tmdb_id: tmdbId }).eq('id', titleId).eq('space_id', spaceId).is('tmdb_id', null).select('id'),
    );
    if (linked.length === 0) {
      const space = await getSpace(db, spaceId);
      return space?.titles.some(({ id }) => id === titleId) ? fail(409, 'This title is linked to TMDB already.') : null;
    }
    // A year that comes with the link only fills a gap, never replaces one.
    const { releaseYear, ...others } = changes;
    changes = others;
    if (releaseYear != null) {
      unwrap(
        await db.from('space_titles').update({ release_year: releaseYear }).eq('id', titleId).eq('space_id', spaceId).is('release_year', null).select('id'),
      );
    }
  }
  const row = unwrap<TitleRow | null>(
    await db.rpc('update_space_title', {
      p_space_id: spaceId,
      p_title_id: titleId,
      p_changes: toTitleRow(changes),
    }),
  );
  return row && toTitle(row);
}

export async function deleteTitle(
  db: SupabaseClient,
  spaceId: string,
  titleId: string,
): Promise<'deleted' | 'last_title' | 'not_found'> {
  return unwrap(await db.rpc('delete_space_title', { p_space_id: spaceId, p_title_id: titleId }));
}
