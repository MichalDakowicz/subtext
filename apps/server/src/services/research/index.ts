import { setTimeout as sleep } from 'node:timers/promises';
import type { AiProviderId, ResearchPlan, ResearchPoint, ResearchRun, SpaceDetail, StartResearchRequest } from '@subtext/shared';
import { HTTPException } from 'hono/http-exception';
import type { ServerConfig } from '../../config.js';
import { changeSpace, loadSpaceForTools } from '../../db/content.js';
import { countDone, insertRun, listRuns, markInterrupted, saveRun, type Covered, type StoredRun } from '../../db/research.js';
import { createScopedServiceClient, type ScopedClient } from '../../db/scoped-client.js';
import { PROVIDER_NAMES, readAiAccess } from '../../db/secrets.js';
import { fail } from '../../http.js';
import { errorFacts } from '../../log.js';
import { fromPlace } from '../../mcp/places.js';
import { AiError, askAi, type AiProblem, type AiUsage } from '../ai/index.js';
import { findTitle } from '../episodes.js';
import { announceChange, announceResearch } from '../events.js';
import type { createSources, SourceText } from '../sources/index.js';
import { planNotes, type Planned } from './notes.js';
import { isReached, lookupOf, markerAt, planEpisodes, seenAt, waitsFor } from './plan.js';
import { toAnswer, toQuestion } from './question.js';

// One run: texts of a few episodes, then question after question to the user's own AI. It is their money, so:
// - A question is asked once. Whatever goes wrong ends the run, and only the user starts another one.
// - What an answer brought is saved at once, and those episodes are not asked about again.
// - Before each question the run looks again whether the user has still seen those episodes and still has the key.

/** Episodes in one question. More means more to lose with one answer. */
const BATCH = 2;
/** Before another try to save what is paid for. */
const SAVE_AGAIN_MS = [1_000, 5_000, 20_000];
/** A source that did not answer is left alone for a minute. What it did answer is kept, so another try gets further. After
 *  that the run goes on with the texts there are. */
const LOAD_AGAIN_MS = 61_000;

interface Running extends StoredRun {
  readonly run: ResearchRun;
  readonly covered: Covered[];
  readonly stop: AbortController;
}

// shortcut: only this process knows what runs. Two servers at once would need a lock in Postgres.
const active = new Map<string, Promise<Running>>();

/** Ends a run with a sentence for the user. */
class RunEnd extends Error {
  constructor(
    message: string,
    readonly fix: ResearchRun['fix'] = null,
  ) {
    super(message);
  }
}

const IN_SETTINGS: readonly AiProblem[] = ['key_refused', 'not_allowed', 'model_unknown', 'no_credit', 'rejected', 'cut_off'];

/** What the user reads. The sentences of the adapter are for one question, these say what it means for a run. */
function explain(error: unknown, provider: AiProviderId): Pick<ResearchRun, 'error' | 'fix'> {
  const name = PROVIDER_NAMES[provider];
  if (error instanceof RunEnd) {
    return { error: error.message, fix: error.fix };
  }
  if (error instanceof AiError) {
    const own: Partial<Record<AiProblem, string>> = {
      answer_lost: `The answer of ${name} did not arrive, or not in time. ${name} may bill you for it all the same, so it was not asked again.`,
      cut_off: `The answer of ${name} got too long and was cut off. Continue to try again, or choose another model in Settings.`,
      unfitting: `${name} sent an answer that cannot be used. Continue to try again, or choose another model in Settings.`,
    };
    return { error: own[error.problem] ?? error.message, fix: IN_SETTINGS.includes(error.problem) ? 'settings' : null };
  }
  return { error: 'Something went wrong on the server. What was saved until then stays.', fix: null };
}

const isGone = (error: unknown) => error instanceof HTTPException && error.status === 404;

/** For what must not get lost once it is paid for. */
async function insist<T>(work: () => Promise<T>): Promise<T> {
  for (const wait of SAVE_AGAIN_MS) {
    try {
      return await work();
    } catch (error) {
      if (isGone(error) || error instanceof RunEnd) throw error;
      await sleep(wait);
    }
  }
  return work();
}

export function createResearch(config: ServerConfig, sources: ReturnType<typeof createSources>) {
  const keyOf = (userId: string, spaceId: string) => `${userId} ${spaceId}`;
  /** Not one that could not even start: that is only the answer to whoever tried. */
  const activeRun = async (userId: string, spaceId: string) => active.get(keyOf(userId, spaceId))?.catch(() => undefined);

  async function plan(db: ScopedClient, space: SpaceDetail, titleId: string): Promise<ResearchPlan> {
    const title = findTitle(space, titleId);
    const episodes = planEpisodes(space, title, await listRuns(db, space.id));
    const access = await readAiAccess(config, db.userId).catch((error: unknown) => {
      if (error instanceof HTTPException && error.status === 409) return error.message;
      throw error;
    });
    const ai = typeof access === 'string' ? null : { provider: access.provider, model: access.model };
    return { titleId, mode: space.mode, ...episodes, ai, aiProblem: typeof access === 'string' ? access : null };
  }

  async function begin(userId: string, space: SpaceDetail, request: StartResearchRequest): Promise<Running> {
    const db = createScopedServiceClient(config, userId);
    const { ai, aiProblem, left, ...now } = await plan(db, space, request.titleId);
    if (!ai) {
      return fail(409, aiProblem!);
    }
    const isAsShown =
      request.mode === now.mode &&
      request.provider === ai.provider &&
      request.model === ai.model &&
      request.episodes.length === now.episodes.length &&
      request.episodes.every(({ season, episode }, index) => season === now.episodes[index]!.season && episode === now.episodes[index]!.episode);
    if (!isAsShown) {
      return fail(409, 'Your progress, the mode or your AI has changed. Look again at what will be read.');
    }
    const { titleId, mode, episodes } = now;
    const stored = await insertRun(db, space.id, { titleId, mode, ...ai, episodes, left }, lookupOf(findTitle(space, titleId)));
    const running: Running = { ...stored, covered: [], stop: new AbortController() };
    announceResearch(space.id);
    void work(db, space, running).finally(() => {
      active.delete(keyOf(userId, space.id));
      announceResearch(space.id);
    });
    return running;
  }

  /** Never fails: how it ended is in the run. */
  async function work(db: ScopedClient, space: SpaceDetail, running: Running): Promise<void> {
    const { run, stop } = running;
    try {
      await readAll(db, space, running);
      run.status = stop.signal.aborted && run.done < run.episodes.length ? 'stopped' : 'completed';
    } catch (error) {
      if (isGone(error)) {
        return;
      }
      if (!(error instanceof RunEnd)) {
        const cause = error instanceof HTTPException ? error.cause : undefined;
        console.error(JSON.stringify({ level: 'error', message: 'research', ...errorFacts(cause ?? error) }));
      }
      Object.assign(run, { status: 'failed', ...explain(error, run.provider) });
    }
    Object.assign(run, { reading: [], stopping: false });
    await insist(() => saveRun(db, running)).catch((error: unknown) => {
      // It is found as interrupted then.
      console.error(JSON.stringify({ level: 'error', message: 'research end', ...errorFacts(error) }));
    });
  }

  async function readAll(db: ScopedClient, space: SpaceDetail, running: Running): Promise<void> {
    const { run, covered, stop } = running;
    const title = findTitle(space, run.titleId);
    const last = run.episodes.at(-1)!;
    const isStopped = new Promise<null>((resolve) => stop.signal.addEventListener('abort', () => resolve(null), { once: true }));

    const cover = async (points: readonly Covered[]) => {
      covered.push(...points);
      run.done = countDone(covered, run.withoutText);
      if (!(await insist(() => saveRun(db, running)))) fail(404, 'Space not found');
      announceResearch(space.id);
    };

    // Up to the last episode of this run, also when the user is further: nothing later is even fetched.
    const load = () =>
      Promise.race([sources.loadSources(title, markerAt(title, last)), isStopped]).catch((error: unknown) => {
        console.error(JSON.stringify({ level: 'error', message: 'research sources', ...errorFacts(error) }));
        throw new RunEnd('The sources of the texts do not answer right now, so your AI was not asked. Try again in a few minutes.');
      });
    let loaded = await load();
    if (loaded && loaded.unavailable.length > 0) {
      await Promise.race([sleep(LOAD_AGAIN_MS), isStopped]);
      loaded = stop.signal.aborted ? null : await load();
    }
    if (!loaded || stop.signal.aborted) {
      return;
    }
    run.unavailable = loaded.unavailable;
    const textsOf = ({ season, episode }: ResearchPoint) =>
      loaded.texts.filter((text) => text.season === season && text.episode === episode);
    const readable = run.episodes.filter((point) => textsOf(point).length > 0);
    // While a source is away nobody knows whether there is a text, and "doubtful" is also what could only not be checked.
    // The next run looks again.
    const isFinal = run.unavailable.length === 0;
    const isDoubtful = ({ season, episode }: ResearchPoint) =>
      isFinal && loaded.doubtful.some((other) => other.season === season && other.episode === episode);
    const others = run.episodes.filter((point) => !readable.includes(point));
    run.leftOut = others.filter(isDoubtful);
    run.withoutText = others.filter((point) => !isDoubtful(point));
    if (others.length > 0) {
      await cover([
        ...run.leftOut.map((point) => ({ ...point, doubtful: true as const })),
        ...(isFinal ? run.withoutText.map((point) => ({ ...point, noText: true as const })) : []),
      ]);
    }
    if (readable.length === 0) {
      if (run.withoutText.length === 0) {
        return;
      }
      if (run.unavailable.length > 0) {
        throw new RunEnd(`${run.unavailable.join(' and ')} ${run.unavailable.length > 1 ? 'do' : 'does'} not answer right now, so your AI was not asked. Try again in a few minutes.`);
      }
      throw title.mediaType === 'tv' && last.season > 0 && !title.releaseYear && !title.tvmazeId
        ? new RunEnd(`The episodes of ${title.title} cannot be looked up, because this space does not know the year it began. A title added with the TMDB search has one. Your AI was not asked.`)
        : new RunEnd(`No text was found for ${title.title} up to here, so your AI was not asked. The name of its Wikipedia page in Manage titles can help.`, 'titles');
    }

    for (let from = 0; from < readable.length && !stop.signal.aborted; from += BATCH) {
      const points = readable.slice(from, from + BATCH);
      run.reading = [...points];
      announceResearch(space.id);
      await readBatch(db, space.id, running, points, points.flatMap(textsOf));
      await cover(points);
    }
  }

  async function readBatch(db: ScopedClient, spaceId: string, { run }: Running, points: ResearchPoint[], texts: SourceText[]) {
    const ref = { userId: db.userId, spaceId };
    const last = points.at(-1)!;
    const titleIn = (space: SpaceDetail) => {
      const title = space.titles.find(({ id }) => id === run.titleId);
      if (!title) throw new RunEnd('This title is not in the space any more.');
      return title;
    };

    const { space, visible, keys } = await loadSpaceForTools(db, ref, (now) => seenAt(now, titleIn(now), last));
    const title = titleIn(space);
    if (!points.every((point) => isReached(space, title.id, point)) || (last.season === 0 && waitsFor(space, title))) {
      throw new RunEnd('You went back in your progress, so the research ended there.');
    }
    // The model the user agreed to, and the key as it is now.
    const access = await readAiAccess(config, db.userId, run.provider).catch((error: unknown) => {
      throw error instanceof HTTPException && error.status === 409 ? new RunEnd(error.message, 'settings') : error;
    });
    const count = ({ inputTokens, outputTokens }: AiUsage) => {
      run.inputTokens += inputTokens;
      run.outputTokens += outputTokens;
    };
    const wordOf = (point: ResearchPoint) => fromPlace(space, { titleId: title.id, ...point }).known_from;

    const { data, sources: pages, usage } = await askAi(
      { ...access, model: run.model },
      {
        ...toQuestion({
          mode: run.mode, space, title, visible, keys,
          points: points.map(wordOf),
          texts: texts.map((text) => ({ ...text, point: wordOf({ season: text.season, episode: text.episode }) })),
        }),
        // Not the one of "Stop": an answer that is on its way is paid for.
        signal: new AbortController().signal,
      },
    ).catch((error: unknown) => {
      if (error instanceof AiError && error.usage) count(error.usage);
      throw error;
    });
    count(usage);

    let planned: Planned | undefined;
    try {
      await insist(async () => {
        await changeSpace(db, ref, (before) => {
          titleIn(before.content.space);
          const next = planNotes(before, toAnswer(data), pages, { title, mode: run.mode, points, texts });
          // On a second try after a lost answer of the database they are there already.
          planned = planned && planned.added > next.added ? planned : next;
          return next.changes;
        });
      });
    } finally {
      announceChange(spaceId);
    }
    if (planned!.added + planned!.known === 0) {
      throw new AiError(run.provider, 'unfitting', `all ${planned!.refused} notes refused`);
    }
    run.notes += planned!.added;
  }

  return {
    plan: (userId: string, space: SpaceDetail, titleId: string) => plan(createScopedServiceClient(config, userId), space, titleId),

    /** The run that is on when there is one: two clicks or two tabs pay once. */
    async start(userId: string, space: SpaceDetail, request: StartResearchRequest): Promise<ResearchRun> {
      const key = keyOf(userId, space.id);
      let running = active.get(key);
      if (!running) {
        running = begin(userId, space, request);
        // Before anything is waited for, so that a second request finds it.
        active.set(key, running);
        running.catch(() => active.delete(key));
      }
      return (await running).run;
    },

    async stop(userId: string, spaceId: string): Promise<ResearchRun | null> {
      const running = await activeRun(userId, spaceId);
      if (running) {
        running.run.stopping = true;
        running.stop.abort();
        announceResearch(spaceId);
      }
      return this.last(userId, spaceId);
    },

    async last(userId: string, spaceId: string): Promise<ResearchRun | null> {
      const running = await activeRun(userId, spaceId);
      if (running) {
        return running.run;
      }
      const db = createScopedServiceClient(config, userId);
      const [stored] = await listRuns(db, spaceId);
      if (stored?.run.status !== 'running') {
        return stored?.run ?? null;
      }
      // Nobody works on it: the server was restarted in the middle.
      return (await markInterrupted(db, stored)).run;
    },
  };
}
