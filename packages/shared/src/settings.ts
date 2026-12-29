import { z } from 'zod';
import { MediaTypeSchema, ProviderIdSchema } from './contracts.js';

// Stored keys and the title search that needs one. A key goes to the server once and never comes back.

export const KeyStatusSchema = z.object({
  provider: ProviderIdSchema,
  /** There is a key and the server can use it. */
  configured: z.boolean(),
  /** There is a key, but the server cannot open it any more: it has to be entered again. */
  unreadable: z.boolean(),
  /** The last four characters. */
  keyHint: z.string().nullable(),
  defaultModel: z.string().nullable(),
  isActive: z.boolean(),
});
export type KeyStatus = z.infer<typeof KeyStatusSchema>;

// GET /api/settings/keys: one entry per provider, also for those without a key
export const ListKeysResponseSchema = z.object({ keys: z.array(KeyStatusSchema) });
export type ListKeysResponse = z.infer<typeof ListKeysResponseSchema>;

// PUT /api/settings/keys/:provider. DELETE of the same path answers DeletedResponse.
export const SaveKeyRequestSchema = z.object({
  // The minimum keeps the last four characters from being most of the key.
  key: z
    .string()
    .trim()
    .min(16, 'This key is too short')
    .max(1000, 'This key is too long')
    .regex(/^[\x21-\x7e]*$/, 'A key has no spaces or special characters'),
});
export type SaveKeyRequest = z.infer<typeof SaveKeyRequestSchema>;

export const KeyResponseSchema = z.object({ key: KeyStatusSchema });
export type KeyResponse = z.infer<typeof KeyResponseSchema>;

// POST /api/settings/keys/:provider/test. A key that fails is an error with the reason.
export const TestKeyResponseSchema = z.object({ ok: z.literal(true) });
export type TestKeyResponse = z.infer<typeof TestKeyResponseSchema>;

// GET /api/tmdb/search?query=
export const TmdbResultSchema = z.object({
  tmdbId: z.number().int().positive(),
  mediaType: MediaTypeSchema,
  title: z.string().min(1),
  releaseYear: z.number().int().nullable(),
});
export type TmdbResult = z.infer<typeof TmdbResultSchema>;

export const TmdbSearchResponseSchema = z.object({ results: z.array(TmdbResultSchema) });
export type TmdbSearchResponse = z.infer<typeof TmdbSearchResponseSchema>;

// GET /api/tmdb/titles/:mediaType/:tmdbId. Specials (season 0) are left out.
export const TmdbTitleSchema = TmdbResultSchema.extend({
  totalSeasons: z.number().int().min(0),
  episodeCounts: z.record(z.string(), z.number().int().min(1)),
});
export type TmdbTitle = z.infer<typeof TmdbTitleSchema>;

export const TmdbTitleResponseSchema = z.object({ title: TmdbTitleSchema });
export type TmdbTitleResponse = z.infer<typeof TmdbTitleResponseSchema>;
