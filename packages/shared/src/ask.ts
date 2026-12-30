import { z } from 'zod';

// "Ask the graph": the user's own AI answers from the notes that are visible now. Nothing of it is stored.

export const MAX_QUESTION = 500;

// POST /api/spaces/:id/ask. One question at a time for each user: 409 while another one is on its way.
export const AskRequestSchema = z.strictObject({
  question: z
    .string()
    .trim()
    .min(1, 'Type a question first')
    .max(MAX_QUESTION, `A question can have at most ${MAX_QUESTION} characters`),
  /** The card it is about. */
  entityId: z.uuid().optional(),
});
export type AskRequest = z.infer<typeof AskRequestSchema>;

/** A note that a statement rests on. */
export const AskSourceSchema = z.object({
  id: z.string(),
  kind: z.enum(['card', 'fact', 'edge', 'beat', 'briefing']),
  label: z.string(),
  /** The cards on the graph it is about. None for the glossary, a briefing, and a beat without cards. */
  cardIds: z.array(z.string()),
  titleId: z.string(),
  season: z.number().int(),
  episode: z.number().int(),
});
export type AskSource = z.infer<typeof AskSourceSchema>;

export const AskAnswerSchema = z.object({
  /** Empty when the notes do not hold the answer. Each one has at least one source. */
  statements: z.array(z.object({ text: z.string(), sources: z.array(AskSourceSchema) })),
  /** False when a part of the question is not answered. Never why. */
  complete: z.boolean(),
});
export type AskAnswer = z.infer<typeof AskAnswerSchema>;

export const AskResponseSchema = z.object({ answer: AskAnswerSchema });
export type AskResponse = z.infer<typeof AskResponseSchema>;

// POST /api/spaces/:id/ask/stop. Also fine when nothing was on its way.
export const AskStoppedResponseSchema = z.object({ stopped: z.literal(true) });
export type AskStoppedResponse = z.infer<typeof AskStoppedResponseSchema>;
