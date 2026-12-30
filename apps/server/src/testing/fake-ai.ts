import type { AiProviderId } from '@subtext/shared';
import { vi } from 'vitest';

// Answers of the three AI providers, in the form of their reference pages (2026-12-29).

export interface AiHttpCall {
  readonly method: string;
  readonly url: URL;
  readonly headers: Headers;
  readonly redirect: Request['redirect'];
  /** Aborted when our side hung up. */
  readonly signal: AbortSignal;
  readonly text: string;
  // Each provider has its own form, the tests look at single fields.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  readonly body: any;
}

export type AiHttpAnswer = Response | Error | (() => Promise<Response>);

const AI_HOSTS = ['api.anthropic.com', 'api.openai.com', 'generativelanguage.googleapis.com'];

/** Plays `answers` back in this order, below the SDKs. Other addresses go to the `fetch` that was there before. */
export function serveAi(answers: readonly AiHttpAnswer[]): AiHttpCall[] {
  const calls: AiHttpCall[] = [];
  const others = globalThis.fetch;
  vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
    if (!AI_HOSTS.includes(new URL(input instanceof Request ? input.url : input).host)) {
      return others(input, init);
    }
    const request = new Request(input, init);
    request.signal.throwIfAborted();
    const { method, headers, redirect, signal } = request;
    const text = await request.text();
    calls.push({ method, url: new URL(request.url), headers, redirect, signal, text, body: text ? JSON.parse(text) : undefined });
    const answer = answers[calls.length - 1] ?? new Error(`no answer prepared for ${method} ${request.url}`);
    if (answer instanceof Error) {
      throw answer;
    }
    if (typeof answer !== 'function') {
      return answer;
    }
    const hungUp = new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
    return Promise.race([answer(), hungUp]);
  });
  return calls;
}

export interface Cited {
  readonly text: string;
  readonly sources?: readonly { url: string; title: string }[];
}

const INPUT_TOKENS = 100;
const OUTPUT_TOKENS = 20;

function anthropicAnswer(parts: readonly Cited[], stop = 'end_turn') {
  return Response.json({
    id: 'msg_1',
    type: 'message',
    role: 'assistant',
    model: 'claude-sonnet-5-6',
    content: parts.map(({ text, sources }) => ({
      type: 'text',
      text,
      citations: sources?.map((source) => ({ type: 'web_search_result_location', cited_text: '', encrypted_index: '', ...source })) ?? null,
    })),
    stop_reason: stop,
    stop_sequence: null,
    usage: { input_tokens: INPUT_TOKENS, output_tokens: OUTPUT_TOKENS },
  });
}

/** One text for all parts, with the place where each cited part ends. */
function joined(parts: readonly Cited[], length: (text: string) => number) {
  let text = '';
  const annotations = parts.flatMap((part) => {
    const start_index = length(text);
    text += part.text;
    return (part.sources ?? []).map((source) => ({ type: 'url_citation', start_index, end_index: length(text), ...source }));
  });
  return { text, annotations };
}

function openaiAnswer(parts: readonly Cited[], over: object = {}) {
  return Response.json({
    id: 'resp_1',
    object: 'response',
    status: 'completed',
    output: [
      { type: 'reasoning', id: 'rs_1', summary: [] },
      {
        type: 'message',
        id: 'msg_1',
        role: 'assistant',
        status: 'completed',
        content: [{ type: 'output_text', ...joined(parts, (text) => text.length) }],
      },
    ],
    usage: { input_tokens: INPUT_TOKENS, output_tokens: OUTPUT_TOKENS, total_tokens: INPUT_TOKENS + OUTPUT_TOKENS },
    ...over,
  });
}

function googleAnswer(parts: readonly Cited[], over: object = {}) {
  return Response.json({
    id: 'int_1',
    status: 'completed',
    steps: [{ type: 'model_output', content: [{ type: 'text', ...joined(parts, (text) => Buffer.byteLength(text)) }] }],
    // Thinking is counted apart here.
    usage: { total_input_tokens: INPUT_TOKENS, total_output_tokens: OUTPUT_TOKENS - 5, total_thought_tokens: 5 },
    ...over,
  });
}

/** The same four things in the words of each provider. */
export const AI_ANSWERS: Record<
  AiProviderId,
  { says(parts: readonly Cited[]): Response; cutOff(text: string): Response; refuses(): Response; wrongKey(key: string): Response }
> = {
  anthropic: {
    says: (parts) => anthropicAnswer(parts),
    cutOff: (text) => anthropicAnswer([{ text }], 'max_tokens'),
    refuses: () => anthropicAnswer([], 'refusal'),
    wrongKey: (key) =>
      Response.json({ type: 'error', error: { type: 'authentication_error', message: `invalid key ${key}` } }, { status: 401 }),
  },
  openai: {
    says: (parts) => openaiAnswer(parts),
    cutOff: (text) => openaiAnswer([{ text }], { status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' } }),
    refuses: () =>
      openaiAnswer([], {
        output: [{ type: 'message', id: 'msg_1', role: 'assistant', status: 'completed', content: [{ type: 'refusal', refusal: 'No.' }] }],
      }),
    wrongKey: (key) =>
      Response.json({ error: { message: `Incorrect API key provided: ${key}`, type: 'invalid_request_error', code: 'invalid_api_key' } }, { status: 401 }),
  },
  google: {
    says: (parts) => googleAnswer(parts),
    cutOff: (text) => googleAnswer([{ text }], { status: 'incomplete' }),
    refuses: () => googleAnswer([], { status: 'failed', steps: [], errors: [{ code: 'safety', message: 'blocked' }] }),
    // 400, although the page on errors says 401.
    wrongKey: (key) =>
      Response.json(
        { error: { code: 400, message: `API key not valid: ${key}`, status: 'INVALID_ARGUMENT', details: [{ reason: 'API_KEY_INVALID' }] } },
        { status: 400 },
      ),
  },
};
