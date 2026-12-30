import { z } from 'zod';
import { AiProviderIdSchema, SpaceModeSchema } from './contracts.js';

// "Research up to here": the user's own AI reads episode texts up to the marker and writes the notes.

/** (0, 0) is before watching, a film is (1, 1). */
const PointSchema = z.strictObject({ season: z.number().int().min(0), episode: z.number().int().min(0) });
export type ResearchPoint = z.infer<typeof PointSchema>;

/** What one click pays for. Sent back as it was shown, so that nothing else can be started than what the user saw. */
export const StartResearchRequestSchema = z.strictObject({
  titleId: z.uuid(),
  mode: SpaceModeSchema,
  episodes: z.array(PointSchema).min(1).max(100),
  provider: AiProviderIdSchema,
  model: z.string().min(1).max(200),
});
export type StartResearchRequest = z.infer<typeof StartResearchRequestSchema>;

// GET /api/spaces/:id/research/plan?titleId=
export const ResearchPlanSchema = z.object({
  titleId: z.string(),
  mode: SpaceModeSchema,
  /** What the next run reads. Empty: nothing is left up to the marker. */
  episodes: z.array(PointSchema),
  /** How many are left after that. */
  left: z.number().int().min(0),
  /** How many up to the marker were read before, in this mode. */
  read: z.number().int().min(0),
  /** Seasons up to the marker of which nobody said how many episodes they have. They cannot be read. */
  uncounted: z.array(z.number().int()),
  /** Never read, because the sources number them differently. Not in `episodes` and `left`. */
  leftOut: z.array(PointSchema),
  /** The title to watch first: what one knows before this title can give that one away. */
  waitsFor: z.string().nullable(),
  /** Who would be asked. Null: no key that can be used, and `aiProblem` says why. */
  ai: z.object({ provider: AiProviderIdSchema, model: z.string() }).nullable(),
  aiProblem: z.string().nullable(),
});
export type ResearchPlan = z.infer<typeof ResearchPlanSchema>;
export const ResearchPlanResponseSchema = z.object({ plan: ResearchPlanSchema });
export type ResearchPlanResponse = z.infer<typeof ResearchPlanResponseSchema>;

export const ResearchRunSchema = z.object({
  id: z.string(),
  titleId: z.string(),
  mode: SpaceModeSchema,
  provider: AiProviderIdSchema,
  model: z.string(),
  /** `interrupted`: the server stopped in the middle of it. */
  status: z.enum(['running', 'completed', 'stopped', 'failed', 'interrupted']),
  /** It ends after the question that is on its way. */
  stopping: z.boolean(),
  episodes: z.array(PointSchema),
  /** How many of `episodes` are finished. */
  done: z.number().int().min(0),
  /** What the AI is asked about now. Empty while the texts are fetched. */
  reading: z.array(PointSchema),
  /** How many were left after `episodes` when it started. */
  left: z.number().int().min(0),
  /** Episodes for which there was no text, so nobody was asked about them. */
  withoutText: z.array(PointSchema),
  /** Episodes that the sources number differently, so a text could be about a later one. Trying again does not help. */
  leftOut: z.array(PointSchema),
  /** Sources that did not answer, so there were fewer texts. The next run tries `withoutText` again then. */
  unavailable: z.array(z.string()),
  notes: z.number().int().min(0),
  /** Of the answers that arrived. */
  inputTokens: z.number().int().min(0),
  outputTokens: z.number().int().min(0),
  /** Why it failed, and where the user can do something about it. */
  error: z.string().nullable(),
  fix: z.enum(['settings', 'titles']).nullable(),
});
export type ResearchRun = z.infer<typeof ResearchRunSchema>;

// GET /api/spaces/:id/research: the last run, or null. POST starts one and answers 202, with the run that is on when there
// is one. POST /api/spaces/:id/research/stop ends it.
export const ResearchResponseSchema = z.object({ run: ResearchRunSchema.nullable() });
export type ResearchResponse = z.infer<typeof ResearchResponseSchema>;
