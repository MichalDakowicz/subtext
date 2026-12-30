import type { AskAnswer, AskRequest } from '@subtext/shared';
import { HTTPException } from 'hono/http-exception';
import type { ServerConfig } from '../../config.js';
import { loadSpaceForTools, type SpaceRef } from '../../db/content.js';
import { createScopedServiceClient } from '../../db/scoped-client.js';
import { readAiAccess } from '../../db/secrets.js';
import { fail, SettingsError } from '../../http.js';
import { AiError, askAi, IN_SETTINGS } from '../ai/index.js';
import { allOf, chooseNotes, readNotes, sourcesOf } from './context.js';
import { toAnswer, toQuestion } from './question.js';

/** The proxy in front of the server gives up on an answer after 100 seconds. */
const LIMIT_MS = 90_000;

interface Asking {
  readonly spaceId: string;
  readonly stop: AbortController;
  readonly ended: Promise<void>;
}

// shortcut: only this process knows who is asking. Two servers at once would need a lock in Postgres.
const asking = new Map<string, Asking>();

/** With the way to Settings where that helps. */
function explain(error: unknown): never {
  if (error instanceof AiError && IN_SETTINGS.includes(error.problem)) {
    throw new SettingsError(error.status, { message: error.message, cause: error.cause });
  }
  throw error;
}

function withoutKey(error: unknown): never {
  if (error instanceof HTTPException && error.status === 409) {
    throw new SettingsError(409, { message: `${error.message} Or connect your own AI app there with MCP: that needs no key.` });
  }
  throw error;
}

type Seen = Awaited<ReturnType<typeof loadSpaceForTools>>;

/** The markers are where they were, and everything that was sent could be sent again now. */
function isUnchanged(before: Seen, after: Seen, sent: readonly object[]): boolean {
  // With every briefing: a new one, or the other mode, takes nothing away.
  const now = new Set(allOf(readNotes(after, after.visible.briefings)).map((note) => JSON.stringify(note)));
  return (
    sent.every((note) => now.has(JSON.stringify(note))) &&
    before.space.progress.every((marker) => {
      const other = after.space.progress.find(({ titleId }) => titleId === marker.titleId);
      return other?.season === marker.season && other.episode === marker.episode;
    })
  );
}

/** Asks once, whatever goes wrong: an answer that got lost may have to be paid for. `gone`: nobody waits any more. */
export async function askGraph(
  config: ServerConfig,
  ref: SpaceRef,
  seen: Seen,
  { question, entityId }: AskRequest,
  gone: AbortSignal,
): Promise<AskAnswer> {
  if (entityId && !seen.visible.entities.some(({ id }) => id === entityId)) {
    return fail(404, 'Not found');
  }
  const about = entityId && seen.keys.get(entityId);
  const notes = chooseNotes(readNotes(seen), question, about);
  if (allOf(notes).length === 0) {
    return { statements: [], complete: false };
  }
  if (asking.has(ref.userId)) {
    return fail(409, 'Your last question is still being answered. One at a time: wait for it or stop it, then ask again.');
  }

  const stop = new AbortController();
  const onGone = () => stop.abort(new HTTPException(409, { message: 'The question was stopped.' }));
  let end = () => {};
  asking.set(ref.userId, { spaceId: ref.spaceId, stop, ended: new Promise((resolve) => (end = resolve)) });
  gone.addEventListener('abort', onGone, { once: true });
  if (gone.aborted) onGone();
  try {
    const access = await readAiAccess(config, ref.userId).catch(withoutKey);
    const request = { ...toQuestion(question, { ...notes }, about), limitMs: LIMIT_MS, signal: stop.signal };
    const { data } = await askAi(access, request).catch(explain);
    // Not as the signed-in user: the session can have ended meanwhile, and the answer is paid for.
    const after = await loadSpaceForTools(createScopedServiceClient(config, ref.userId), ref);
    if (!isUnchanged(seen, after, allOf(notes))) {
      return fail(409, 'Your progress or your notes changed while the answer was written, so it is not shown. Ask again.');
    }
    return toAnswer(data, sourcesOf(seen, notes));
  } finally {
    gone.removeEventListener('abort', onGone);
    asking.delete(ref.userId);
    end();
  }
}

/** Ends the question at the provider too. When this is done, the next one can be asked. */
export async function stopAsking({ userId, spaceId }: SpaceRef): Promise<void> {
  const running = asking.get(userId);
  if (running?.spaceId === spaceId) {
    running.stop.abort(new HTTPException(409, { message: 'The question was stopped.' }));
    await running.ended;
  }
}
