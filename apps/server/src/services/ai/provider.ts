import { setTimeout as sleep } from 'node:timers/promises';
import type { AiProviderId } from '@subtext/shared';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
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
const PassageSchema = z.object({
  text: z.string(),
  citations: z.array(z.object({ at: z.number(), url: z.string(), title: z.string() })),
});
export type Passage = z.infer<typeof PassageSchema>;

/** The types of the SDKs are only a promise of the provider, so this is checked. */
export const WrittenSchema = z.object({
  passages: z.array(PassageSchema),
  inputTokens: z.number(),
  /** With what the model thought. */
  outputTokens: z.number(),
});
export type Written = z.infer<typeof WrittenSchema>;
export type AiUsage = Omit<Written, 'passages'>;

export interface AiProvider {
  /** Fails when the key or the model does not work. Reads the model, which costs nothing. */
  checkModel(access: AiAccess, call: Call): Promise<void>;
  /** Writes at most `maxOutputTokens`, also when it takes several requests. */
  send(access: AiAccess, question: Question, call: Call): Promise<Written>;
  /** How many optional, nullable and union fields a schema can have for this model. Only where the provider names a limit. */
  maxUnions?(model: string): number;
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
  answer_lost: [
    503,
    (name) => `The answer of ${name} did not arrive, or not in time. ${name} may bill you for it all the same. Try again, or ask for less at once.`,
  ],
  rejected: [409, (name) => `${name} did not accept the request. Try another model, or look at your account there.`],
  cut_off: [503, (name) => `The answer of ${name} got too long and was cut off. Ask for less at once.`],
  refused: [409, (name) => `${name} refused to answer this.`],
  unfitting: [503, (name) => `${name} sent an answer that cannot be used. Try again.`],
} satisfies Record<string, [409 | 429 | 503, (name: string) => string]>;

export type AiProblem = keyof typeof PROBLEMS;

/** Another key or another model can help. */
export const IN_SETTINGS: readonly AiProblem[] = ['key_refused', 'not_allowed', 'model_unknown', 'no_credit', 'rejected', 'cut_off'];

/**
 * Everything that fails here, except a stop by the caller. `message` is for the user, and a route can let it through.
 * `cause` is for the log: status and code of the provider, never its own text, which can quote the key or the question.
 * With `answer_lost` the user may have to pay for nothing, so whoever tries again by itself spends their money twice.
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
      cause: Object.assign(new Error(`${PROVIDER_NAMES[provider]}: ${detail}`), { name: 'AiError', code: problem, detail }),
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

async function explain(provider: AiProviderId, response: Response, lost: (detail: string) => AiError): Promise<AiError> {
  const { status, headers } = response;
  const body = await response.text().catch(() => '');
  const code = /"(?:error_code|reason|code|type)":\s*"([a-zA-Z_]{1,60})"/.exec(body)?.[1];
  const detail = [`status ${status}`, code].filter(Boolean).join(' ');
  const error = (problem: AiProblem, retryMs?: number) => new AiError(provider, problem, detail, retryMs);

  if (status === 401 || body.includes('API_KEY_INVALID')) return error('key_refused');
  if (status === 402 || NO_CREDIT.test(body)) return error('no_credit');
  if (isBlocked(body)) return error('refused');
  if (status === 403) return error('not_allowed');
  if (status === 404) return error('model_unknown');
  if (status === 429) return error('rate_limited', retryAfter(headers, 5_000));
  // Something on the way stopped waiting, while the model may have written on.
  if (status === 504 || status === 524) return lost(detail);
  if (status === 408 || status >= 500) return error('away', retryAfter(headers, 2_000));
  return error(status >= 400 ? 'rejected' : 'away');
}

/**
 * Runs one request of an SDK. `request` makes its client with the `fetch` it gets and does not catch anything.
 * `read` takes the answer apart: an `AiError` from there goes through, everything else means that it has not the form it should.
 */
export type Call = <A, T>(request: (fetchImpl: typeof fetch) => Promise<A>, read: (answer: A) => T) => Promise<T>;

const MAX_WAIT_MS = 60_000;
/** The connection was never made, so nobody can have written and billed anything. */
const NOT_SENT = /^(ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ENETUNREACH|EHOSTUNREACH|UND_ERR_CONNECT_TIMEOUT)$/;

/**
 * Below the SDKs, so that all three behave the same: only the provider's own address is called, a redirect is not
 * followed (the key would go along), and time limit, retry and errors are ours. The SDKs' own retries are off.
 * The time limit is for all requests of this `Call` together, and so is the one retry. `billed`: the user pays for the
 * answers. Then only what surely gave none is tried again.
 */
export function createCall(provider: AiProviderId, signal: AbortSignal, limitMs: number, billed: boolean): Call {
  const limit = AbortSignal.timeout(limitMs);
  let retries = billed ? 1 : 0;
  const lost = (detail: string) =>
    new AiError(provider, billed ? 'answer_lost' : limit.aborted ? 'timeout' : 'away', detail);

  return async (request, read) => {
    for (;;) {
      signal.throwIfAborted();
      // The SDKs wrap what `fetch` throws, each in its own way.
      let failure: AiError | undefined;
      const guardedFetch: typeof fetch = async (input, init) => {
        const { origin } = new URL(input instanceof Request ? input.url : input);
        if (origin !== ORIGINS[provider]) {
          throw (failure = new AiError(provider, 'away', 'not the address of the provider'));
        }
        const signals = [signal, limit, ...(init?.signal ? [init.signal] : [])];
        const response = await fetch(input, { ...init, redirect: 'manual', signal: AbortSignal.any(signals) }).catch(
          (error: { name?: string; cause?: { code?: string } }) => {
            const code = error.cause?.code ?? '';
            const detail = [error.name, code].filter(Boolean).join(' ');
            throw (failure = NOT_SENT.test(code) ? new AiError(provider, 'away', detail, 2_000) : lost(detail));
          },
        );
        if (!response.ok) {
          throw (failure = await explain(provider, response, lost));
        }
        return response;
      };

      let answer;
      try {
        answer = await request(guardedFetch);
      } catch (error) {
        signal.throwIfAborted();
        // Without a failure the answer broke off on the way, or is no JSON.
        const problem = failure ?? lost((error as Error).name);
        const wait = problem.retryAfterMs;
        if (retries === 0 || wait === undefined || wait > MAX_WAIT_MS) {
          throw problem;
        }
        retries--;
        await sleep(wait, undefined, { signal: AbortSignal.any([signal, limit]) }).catch(() => {
          signal.throwIfAborted();
          throw problem;
        });
        continue;
      }
      try {
        return read(answer);
      } catch (error) {
        throw error instanceof AiError ? error : new AiError(provider, 'unfitting', 'not the form of an answer');
      }
    }
  };
}
