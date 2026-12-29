import { z } from 'zod';
import { CURATED_MODELS, MediaTypeSchema, ProviderIdSchema, type AiProviderId } from './contracts.js';

// Stored keys and the title search that needs one. A key goes to the server once and never comes back.

export const KeyStatusSchema = z.object({
  provider: ProviderIdSchema,
  /** There is a key and the server can use it. */
  configured: z.boolean(),
  /** There is a key, but the server cannot open it any more: it has to be entered again. */
  unreadable: z.boolean(),
  /** The last four characters. */
  keyHint: z.string().nullable(),
  /** The chosen AI model. Null: none was chosen, `recommendedModel` counts. */
  defaultModel: z.string().nullable(),
  /** The AI provider that is asked. At most one of them is. */
  isActive: z.boolean(),
});
export type KeyStatus = z.infer<typeof KeyStatusSchema>;

// GET /api/settings/keys: one entry per provider, also for those without a key
export const ListKeysResponseSchema = z.object({ keys: z.array(KeyStatusSchema) });
export type ListKeysResponse = z.infer<typeof ListKeysResponseSchema>;

export const recommendedModel = (provider: AiProviderId): string =>
  CURATED_MODELS[provider].find((model) => model.recommended)!.id;

export const KEY_AS_MODEL = 'This is a key, not a model ID. Paste it into the field for the key.';
/** How keys of the three begin, or a long run of letters and digits, which no model ID has. */
const LIKE_A_KEY = /^(sk-|AIza|AQ\.)|[a-z0-9]{24}/i;

/** The ID becomes part of an address, so nothing that means something there: no slash, colon, question mark or percent. */
export const AiModelIdSchema = z
  .string()
  .trim()
  .min(1, 'Enter a model ID')
  .max(100, 'This model ID is too long')
  .regex(/^[a-z0-9][a-z0-9._-]*$/i, 'A model ID has only letters, digits, dots, dashes and underscores')
  // It is stored and shown as it is.
  .refine((id) => !LIKE_A_KEY.test(id), KEY_AS_MODEL);

// PUT /api/settings/keys/:provider. DELETE of the same path answers DeletedResponse.
export const SaveKeyRequestSchema = z
  .object({
    // The minimum keeps the last four characters from being most of the key.
    key: z
      .string()
      .trim()
      .min(16, 'This key is too short')
      .max(1000, 'This key is too long')
      .regex(/^[\x21-\x7e]*$/, 'A key has no spaces or special characters'),
    /** Only for an AI provider. Without it the model stays as it was. */
    model: AiModelIdSchema.optional(),
  })
  .refine(({ key, model }) => key !== model, KEY_AS_MODEL);
export type SaveKeyRequest = z.infer<typeof SaveKeyRequestSchema>;

// PATCH /api/settings/keys/:provider, only for an AI provider with a stored key
export const UpdateAiKeyRequestSchema = z
  .strictObject({ model: AiModelIdSchema.optional(), isActive: z.literal(true).optional() })
  .refine((change) => (change.model === undefined) !== (change.isActive === undefined), 'Change the model or the default');
export type UpdateAiKeyRequest = z.infer<typeof UpdateAiKeyRequestSchema>;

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
