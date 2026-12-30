import type { MediaType, TmdbResult, TmdbTitle } from '@subtext/shared';
import { z } from 'zod';
import { fail } from '../http.js';

// TMDB data is for showing only and never goes into a prompt (docs/pipeline/app/tech.md, "Outside services").
// It stays recognisable where it is stored: `tmdb_id` on a title, `tmdb_person_id` and `actor_profile_path` on a character.

const BASE_URL = 'https://api.themoviedb.org/3';
const TIMEOUT_MS = 8_000;
const CACHE_MS = 10 * 60_000;
const CACHE_ENTRIES = 500;
const DbIdSchema = z.number().int().min(1).max(2_147_483_647);
// The limits of a title in our own API.
const MAX_TITLE = 300;
const MAX_COUNT = 9998;

// Part of an address that the browser loads.
const PICTURE = /^\/[\w-]+\.(jpe?g|png|webp)$/;
const MAX_NAME = 120;

const V3_KEY = /^[0-9a-f]{32}$/i;
const ACCESS_TOKEN = /^eyJ[\w-]+\.[\w-]+\.[\w-]+$/;

export const isTmdbKey = (key: string) => V3_KEY.test(key) || ACCESS_TOKEN.test(key);

const AnySchema = z.unknown();
const TextSchema = z.string().nullish();
const TitleSchema = z.object({
  id: z.number(),
  // Films have `title` and `release_date`, series `name` and `first_air_date`.
  title: TextSchema,
  name: TextSchema,
  release_date: TextSchema,
  first_air_date: TextSchema,
});
const SearchSchema = z.object({ results: z.array(TitleSchema.extend({ media_type: z.string() })) });
const DetailsSchema = TitleSchema.extend({
  seasons: z.array(z.object({ season_number: z.number(), episode_count: z.number() })).nullish(),
});

/** Volunteers fill these lists. An entry that is not as it should be is left out alone, and the rest counts. */
const listOf = <T extends z.ZodType>(entry: T) =>
  z.array(z.unknown()).transform((list) =>
    list.flatMap((raw) => {
      const parsed = entry.safeParse(raw);
      return parsed.success ? [parsed.data] : [];
    }),
  );
const CreditSchema = z.object({
  id: DbIdSchema, name: TextSchema, character: TextSchema, profile_path: TextSchema, order: z.number().nullish(),
});
const CreditsSchema = z.object({ cast: listOf(CreditSchema) });
const SeasonSchema = z.object({
  episodes: listOf(z.object({ episode_number: z.number().int().min(1), guest_stars: listOf(CreditSchema).nullish() })),
  credits: CreditsSchema,
});

/** One line of a cast list. `character` is the raw text of TMDB. */
export interface Credit {
  readonly personId: number;
  readonly actor: string;
  readonly character: string;
  readonly profilePath: string | null;
}
export interface SeasonCredits {
  readonly regulars: readonly Credit[];
  readonly episodes: readonly { readonly episode: number; readonly guests: readonly Credit[] }[];
}

/** By whole characters: half of one cannot be stored. */
export const cut = (text: string, max: number) => [...text].slice(0, max).join('').trim();
// Postgres cannot store these.
const cleanText = (text: string | null | undefined) => (text ?? '').replace(/[\0\p{Surrogate}]/gu, '').trim();

/** In billing order, without entries that name nobody. */
const toCredits = (cast: readonly z.infer<typeof CreditSchema>[]): Credit[] =>
  [...cast]
    .sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity) || 0)
    .flatMap((raw) => {
      const actor = cut(cleanText(raw.name), MAX_NAME);
      const path = raw.profile_path ?? '';
      return actor
        ? [{ personId: raw.id, actor, character: cleanText(raw.character), profilePath: PICTURE.test(path) ? path : null }]
        : [];
    });

/** Null for an entry without a name, or with an id our database cannot hold. */
function toResult(mediaType: MediaType, raw: z.infer<typeof TitleSchema>): TmdbResult | null {
  const [name, date] = mediaType === 'movie' ? [raw.title, raw.release_date] : [raw.name, raw.first_air_date];
  const title = name && cut(name.trim(), MAX_TITLE);
  if (!title || !DbIdSchema.safeParse(raw.id).success) {
    return null;
  }
  const year = Number(date?.slice(0, 4));
  return { tmdbId: raw.id, mediaType, title, releaseYear: year >= 1800 && year <= 2200 ? year : null };
}

/** Without specials (season 0), and without announced seasons that have no episodes yet. */
function toSeasons(seasons: z.infer<typeof DetailsSchema>['seasons']) {
  const real = (seasons ?? []).filter(
    ({ season_number: number, episode_count: count }) => number >= 1 && number <= MAX_COUNT && count >= 1,
  );
  return {
    totalSeasons: Math.max(0, ...real.map((season) => season.season_number)),
    episodeCounts: Object.fromEntries(
      real
        .filter((season) => season.episode_count <= MAX_COUNT)
        .map((season) => [String(season.season_number), season.episode_count]),
    ),
  };
}

/**
 * No error that comes out of here holds the key: a v3 key is part of the address, so neither the address nor
 * the error of `fetch` is passed on. A refused key is a 409, because the web app signs out on a 401.
 */
async function ask<T extends z.ZodType>(
  key: string,
  path: string,
  schema: T,
  params: Record<string, string> = {},
): Promise<z.infer<T>> {
  const away = (reason: string) =>
    fail(
      503,
      'TMDB does not answer right now. Try again in a moment.',
      Object.assign(new Error(`TMDB: ${reason}`), { name: 'TmdbError', detail: reason }),
    );
  const url = new URL(BASE_URL + path);
  url.search = new URLSearchParams(V3_KEY.test(key) ? { ...params, api_key: key } : params).toString();

  let status: number;
  let body: unknown = null;
  try {
    const response = await fetch(url, {
      headers: { Accept: 'application/json', ...(V3_KEY.test(key) ? {} : { Authorization: `Bearer ${key}` }) },
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    status = response.status;
    if (response.ok) {
      body = await response.json();
    } else {
      await response.body?.cancel();
    }
  } catch (error) {
    const { name, cause } = error as { name?: string; cause?: { code?: string } };
    return away([name, cause?.code].filter(Boolean).join(' '));
  }

  if (status === 401 || status === 403) {
    return fail(409, 'TMDB does not accept this key.');
  }
  if (status === 429) {
    return fail(429, 'TMDB takes no more requests right now. Wait a few seconds and try again.');
  }
  if (status === 404) {
    return fail(404, 'TMDB does not have this title any more.');
  }
  const parsed = schema.safeParse(body);
  return status === 200 && parsed.success ? parsed.data : away(status === 200 ? 'unexpected answer' : `status ${status}`);
}

export function createTmdbClient() {
  // shortcut: lives in this process and starts over with it, move it to Postgres when there is a second server.
  const cache = new Map<string, { until: number; value: unknown }>();

  /** `name` holds the user's id, never the key. Only good answers are kept. */
  async function cached<T>(name: string, load: () => Promise<T>): Promise<T> {
    const hit = cache.get(name);
    if (hit && hit.until > Date.now()) {
      return hit.value as T;
    }
    const value = await load();
    cache.delete(name);
    cache.set(name, { until: Date.now() + CACHE_MS, value });
    if (cache.size > CACHE_ENTRIES) {
      cache.delete(cache.keys().next().value!);
    }
    return value;
  }

  return {
    /** Fails with the reason when the key does not work. Always asks TMDB. */
    async testKey(key: string): Promise<void> {
      await ask(key, '/authentication', AnySchema);
    },

    search(userId: string, key: string, query: string): Promise<TmdbResult[]> {
      return cached(`${userId} search ${query.toLowerCase()}`, async () => {
        const { results } = await ask(key, '/search/multi', SearchSchema, { query, include_adult: 'false', language: 'en-US' });
        // The rest are people.
        return results.flatMap((raw) =>
          raw.media_type === 'movie' || raw.media_type === 'tv' ? (toResult(raw.media_type, raw) ?? []) : [],
        );
      });
    },

    title(userId: string, key: string, mediaType: MediaType, tmdbId: number): Promise<TmdbTitle> {
      return cached(`${userId} ${mediaType} ${tmdbId}`, async () => {
        const raw = await ask(key, `/${mediaType}/${tmdbId}`, DetailsSchema, { language: 'en-US' });
        const result = toResult(mediaType, raw) ?? fail(404, 'TMDB has no name for this title.');
        return { ...result, ...toSeasons(mediaType === 'tv' ? raw.seasons : []) };
      });
    },

    filmCredits(userId: string, key: string, tmdbId: number): Promise<Credit[]> {
      return cached(`${userId} movie ${tmdbId} credits`, async () =>
        toCredits((await ask(key, `/movie/${tmdbId}/credits`, CreditsSchema, { language: 'en-US' })).cast));
    },

    seasonCredits(userId: string, key: string, tmdbId: number, season: number): Promise<SeasonCredits> {
      return cached(`${userId} tv ${tmdbId} season ${season}`, async () => {
        const raw = await ask(key, `/tv/${tmdbId}/season/${season}`, SeasonSchema, { append_to_response: 'credits', language: 'en-US' });
        return {
          regulars: toCredits(raw.credits.cast),
          episodes: raw.episodes.map((episode) => ({ episode: episode.episode_number, guests: toCredits(episode.guest_stars ?? []) })),
        };
      });
    },
  };
}

export type TmdbClient = ReturnType<typeof createTmdbClient>;
