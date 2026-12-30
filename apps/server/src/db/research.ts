import { AiProviderIdSchema, ResearchRunSchema, SpaceModeSchema, type ResearchPoint, type ResearchRun } from '@subtext/shared';
import { z } from 'zod';
import { databaseError } from './clients.js';
import { NotOwnedError, type ScopedClient } from './scoped-client.js';

// `research_runs`. What a run found out about itself is in `target_progress`, which is JSON.

const CoveredSchema = z.object({
  season: z.number().int(),
  episode: z.number().int(),
  /** No source has a text for it, so nobody was asked. */
  noText: z.literal(true).optional(),
  /** The sources number it differently, so it is not read. */
  doubtful: z.literal(true).optional(),
});
export type Covered = z.infer<typeof CoveredSchema>;

const TargetSchema = ResearchRunSchema.pick({
  titleId: true, episodes: true, left: true, notes: true, inputTokens: true, outputTokens: true, fix: true,
  withoutText: true, leftOut: true, unavailable: true,
}).extend({
  /** How the title was looked up. Without texts it is worth another try once that changed. */
  lookup: z.string(),
  ended: z.enum(['stopped', 'interrupted']).nullable(),
});

const RowSchema = z.object({
  id: z.string(),
  mode: SpaceModeSchema,
  provider: AiProviderIdSchema,
  model: z.string(),
  status: z.enum(['queued', 'running', 'completed', 'failed']),
  target_progress: TargetSchema,
  covered_episodes: z.array(CoveredSchema),
  error_message: z.string().nullable(),
});

export interface StoredRun {
  readonly run: ResearchRun;
  readonly covered: readonly Covered[];
  readonly lookup: string;
}

type NewRun = Pick<ResearchRun, 'titleId' | 'mode' | 'provider' | 'model' | 'episodes' | 'left'>;

const INTERRUPTED = 'The research was interrupted by a restart of the server. What was saved until then stays.';

/** Done with, whether it was read or there is nothing to read. */
export const countDone = (covered: readonly Covered[], withoutText: readonly ResearchPoint[]) =>
  covered.filter(({ noText }) => !noText).length + withoutText.length;

function toStored(row: unknown): StoredRun | null {
  // Row-level security lets the user write these rows past the server, so one can hold anything.
  const parsed = RowSchema.safeParse(row);
  if (!parsed.success) {
    return null;
  }
  const { id, mode, provider, model, status, target_progress, covered_episodes: covered, error_message: error } = parsed.data;
  const { lookup, ended, ...target } = target_progress;
  return {
    run: {
      id, mode, provider, model, ...target, error,
      status: ended ?? (status === 'queued' ? 'running' : status),
      stopping: false,
      done: countDone(covered, target.withoutText),
      reading: [],
    },
    covered,
    lookup,
  };
}

function toRow({ run, covered, lookup }: StoredRun) {
  const { titleId, episodes, left, notes, inputTokens, outputTokens, fix, withoutText, leftOut, unavailable, status, error } = run;
  const ended = status === 'stopped' || status === 'interrupted' ? status : null;
  return {
    status: status === 'stopped' ? 'completed' : status === 'interrupted' ? 'failed' : status,
    target_progress: {
      titleId, episodes, left, notes, inputTokens, outputTokens, fix, withoutText, leftOut, unavailable, lookup, ended,
    } satisfies z.infer<typeof TargetSchema>,
    covered_episodes: covered,
    error_message: error,
    ...(status === 'running' ? {} : { finished_at: new Date().toISOString() }),
  };
}

function rowsOf(result: { data: unknown; error: unknown; status: number }): unknown[] {
  if (result.error) {
    throw databaseError(result);
  }
  return result.data as unknown[];
}

/** Newest first. */
export async function listRuns(db: ScopedClient, spaceId: string): Promise<StoredRun[]> {
  const rows = rowsOf(await db.select('research_runs').eq('space_id', spaceId).order('created_at', { ascending: false }));
  return rows.flatMap((row) => toStored(row) ?? []);
}

export async function insertRun(db: ScopedClient, spaceId: string, start: NewRun, lookup: string): Promise<StoredRun> {
  const empty = { status: 'running', notes: 0, inputTokens: 0, outputTokens: 0, error: null, fix: null } as const;
  const { mode, provider, model } = start;
  const run = { ...start, ...empty, id: '', stopping: false, done: 0, reading: [], withoutText: [], leftOut: [], unavailable: [] };
  const [row] = rowsOf(
    await db.insert('research_runs', { space_id: spaceId, mode, provider, model, ...toRow({ run, covered: [], lookup }) }),
  );
  return toStored(row)!;
}

/** False when the run is gone, with its space or its user. */
export async function saveRun(db: ScopedClient, stored: StoredRun): Promise<boolean> {
  try {
    await db.update('research_runs', stored.run.id, toRow(stored));
    return true;
  } catch (error) {
    if (error instanceof NotOwnedError) return false;
    throw error;
  }
}

/** For a run that nobody works on any more. One that got to its end in the meantime stays as it is. */
export async function markInterrupted(db: ScopedClient, stored: StoredRun): Promise<StoredRun> {
  const next: StoredRun = { ...stored, run: { ...stored.run, status: 'interrupted', error: INTERRUPTED } };
  const [row] = rowsOf(
    await db.updateAll('research_runs', toRow(next)).eq('id', stored.run.id).eq('status', 'running').select(),
  );
  return row ? (toStored(row) ?? next) : next;
}
