import { setTimeout as sleep } from 'node:timers/promises';
import type { AiProviderId } from '@subtext/shared';
import { HTTPException } from 'hono/http-exception';
import { PROVIDER_NAMES } from '../../db/secrets.js';

// What the three providers share: how one is called, and what went wrong in words the user can act on.

export interface AiAccess {
  readonly provider: AiProviderId;
  readonly key: string;
  readonly model: string;
}

export interface Question {
  readonly system: string;
  readonly input: string;
  /** Strict JSON Schema of the answer. Never together with `search`. */
  readonly schema?: Record<string, unknown>;
  readonly search?: boolean;
  readonly maxOutputTokens: number;
}

/** A piece of the written answer. `at` is where in `text` the cited passage ends. */
export interface Passage {
  readonly text: string;
  readonly citations: readonly { at: number; url: string; title: string }[];
}

export interface AiUsage {
  readonly inputTokens: number;
  /** With what the model thought. */
  readonly outputTokens: number;
}

export interface Written extends AiUsage {
  readonly passages: readonly Passage[];
}

export interface AiProvider {
  /** Fails when the key or the model does not work. Reads the model, which costs nothing. */
  checkModel(access: AiAccess, call: Call): Promise<void>;
  send(access: AiAccess, question: Question, call: Call): Promise<Written>;
}

/** What the user pays for each time, so one question cannot run up a bill. Google has no such setting. */
export const MAX_SEARCHES = 8;

const ORIGINS: Record<AiProviderId, string> = {
  anthropic: 'https://api.anthropic.com',
  openai: 'https://api.openai.com',
  google: 'https://generativelanguage.googleapis.com',
};
export const originOf = (provider: AiProviderId) => ORIGINS[provider];

const PROBLEMS = {
  key_refused: [409, (name) => `${name} does not accept this key. Check it, or make a new one there.`],
  not_allowed: [409, (name) => `${name} does not allow this with your key. Check there what the key may do.`],
  model_unknown: [409, (name) => `${name} does not have this model for your key. Choose another model in Settings.`],
  no_credit: [409, (name) => `Your ${name} account has no credit left or has reached a limit. Add credit or raise the limit there.`],
  rate_limited: [429, (name) => `${name} takes no more requests right now. Wait a minute and try again.`],
  away: [503, (name) => `${name} does not answer right now. Try again in a moment.`],
  timeout: [503, (name) => `${name} took too long to answer. Try again.`],
  rejected: [409, (name) => `${name} did not accept the request. Try another model, or look at your account there.`],
  cut_off: [503, (name) => `The answer of ${name} got too long and was cut off. Ask for less at once.`],
  refused: [409, (name) => `${name} refused to answer this.`],
  unfitting: [503, (name) => `${name} sent an answer that cannot be used. Try again.`],
} satisfies Record<string, [409 | 429 | 503, (name: string) => string]>;

export type AiProblem = keyof typeof PROBLEMS;

/**
 * Everything that fails here, except a stop by the caller. `message` is for the user, and a route can let it through.
 * `cause` is for the log: status and code of the provider, never its own text, which can quote the key or the question.
 */
export class AiError extends HTTPException {
  constructor(
    provider: AiProviderId,
    readonly problem: AiProblem,
    detail: string,
    /** Set when the same request can succeed after this wait. */
    readonly retryAfterMs?: number,
  ) {
    const [status, message] = PROBLEMS[problem];
    super(status, {
      message: message(PROVIDER_NAMES[provider]),
      cause: new Error(`${PROVIDER_NAMES[provider]}: ${problem}, ${detail}`),
    });
  }
}

// Codes and set phrases from the providers' error pages. A spent account answers with 400, 402 or 429, depending on who it is.
const NO_CREDIT =
  /credit_balance_exhausted|insufficient_quota|(spend|usage)_limit_(exceeded|reached)|quota_exceeded|payment_required|billing_error|credit balance is too low|reached your specified (workspace )?API usage limits/;
const BLOCKED =
  /"(safety|recitation|language|prohibited_content|spii|blocklist|content_blocked|invalid_prompt|bio_policy|misalignment_policy_violation)"/;

export const isBlocked = (body: string) => BLOCKED.test(body);

function retryAfter(headers: Headers, otherwise: number): number | undefined {
  if (headers.get('x-should-retry') === 'false') {
    return undefined;
  }
  const ms = Number(headers.get('retry-after-ms') ?? NaN);
  if (ms >= 0) {
    return ms;
  }
  const header = headers.get('retry-after');
  const wait = header === null ? NaN : /^\d/.test(header) ? Number(header) * 1000 : Date.parse(header) - Date.now();
  return Number.isNaN(wait) ? otherwise : Math.max(0, wait);
}

async function explain(provider: AiProviderId, response: Response): Promise<AiError> {
  const { status, headers } = response;
  const body = await response.text().catch(() => '');
  const code = /"(?:error_code|reason|code|type)":\s*"([a-zA-Z_]{1,60})"/.exec(body)?.[1];
  const error = (problem: AiProblem, retryMs?: number) =>
    new AiError(provider, problem, [`status ${status}`, code].filter(Boolean).join(' '), retryMs);

  if (status === 401 || body.includes('API_KEY_INVALID')) return error('key_refused');
  if (status === 402 || NO_CREDIT.test(body)) return error('no_credit');
  if (isBlocked(body)) return error('refused');
  if (status === 403) return error('not_allowed');
  if (status === 404) return error('model_unknown');
  if (status === 429) return error('rate_limited', retryAfter(headers, 5_000));
  if (status === 408 || status >= 500) return error('away', retryAfter(headers, 2_000));
  return error(status >= 400 ? 'rejected' : 'away');
}

/** Runs one request of an SDK. `request` makes its client with the `fetch` it gets and does not catch anything. */
export type Call = <T>(request: (fetchImpl: typeof fetch) => Promise<T>) => Promise<T>;

const MAX_WAIT_MS = 60_000;

/**
 * Below the SDKs, so that all three behave the same: only the provider's own address is called, a redirect is not
 * followed (the key would go along), and time limit, retry and errors are ours. The SDKs' own retries are off.
 */
export function createCall(provider: AiProviderId, signal: AbortSignal, limitMs: number, retries: number): Call {
  return async (request) => {
    for (let left = retries; ; left--) {
      signal.throwIfAborted();
      const limit = AbortSignal.timeout(limitMs);
      // The SDKs wrap what `fetch` throws, each in its own way.
      let failure: AiError | undefined;
      const guardedFetch: typeof fetch = async (input, init) => {
        const { origin } = new URL(input instanceof Request ? input.url : input);
        if (origin !== ORIGINS[provider]) {
          throw new Error('Not the address of the provider');
        }
        const signals = [signal, limit, ...(init?.signal ? [init.signal] : [])];
        const response = await fetch(input, { ...init, redirect: 'manual', signal: AbortSignal.any(signals) }).catch(
          (error: { name?: string; cause?: { code?: string } }) => {
            const detail = [error.name, error.cause?.code].filter(Boolean).join(' ');
            throw (failure = new AiError(provider, 'away', detail, 2_000));
          },
        );
        if (!response.ok) {
          throw (failure = await explain(provider, response));
        }
        return response;
      };

      let problem: AiError;
      try {
        return await request(guardedFetch);
      } catch (error) {
        signal.throwIfAborted();
        problem = limit.aborted
          ? new AiError(provider, 'timeout', `after ${limitMs} ms`)
          : (failure ??
            // Without a failure the answer broke off on the way, or is no JSON.
            (error instanceof AiError ? error : new AiError(provider, 'away', (error as Error).name, 2_000)));
      }
      const wait = problem.retryAfterMs;
      if (left === 0 || wait === undefined || wait > MAX_WAIT_MS) {
        throw problem;
      }
      await sleep(wait, undefined, { signal }).catch(() => signal.throwIfAborted());
    }
  };
}
