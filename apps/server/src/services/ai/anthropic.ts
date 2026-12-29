import Anthropic from '@anthropic-ai/sdk';
import { AiError, MAX_SEARCHES, originOf, type AiProvider, type Passage } from './provider.js';

// The API may pause a long search, and goes on when it gets its own answer back.
const MAX_PAUSES = 5;

// The other models up to 5.5 take 16 (page "Structured outputs on Claude 5.5 and earlier"). An own model ID can be one of them.
const WITHOUT_UNION_LIMIT = ['claude-sonnet-5-6'];

const connect = (apiKey: string, fetchImpl: typeof fetch) =>
  // The time limit is in `fetch`. Without one here the SDK refuses large token limits.
  new Anthropic({ apiKey, baseURL: originOf('anthropic'), fetch: fetchImpl, maxRetries: 0, timeout: 600_000, logLevel: 'off' });

export const anthropic: AiProvider = {
  maxUnions: (model) => (WITHOUT_UNION_LIMIT.includes(model) ? Infinity : 16),

  checkModel({ key, model }, call) {
    return call(
      (fetchImpl) => connect(key, fetchImpl).models.retrieve(model),
      ({ lifecycle }) => {
        if (lifecycle === 'retired') {
          throw new AiError('anthropic', 'model_unknown', 'retired');
        }
      },
    );
  },

  async send({ key, model }, { system, input, schema, search, maxOutputTokens }, call) {
    const messages: Anthropic.MessageParam[] = [{ role: 'user', content: input }];
    const passages: Passage[] = [];
    let inputTokens = 0;
    let outputTokens = 0;

    for (let pauses = 0; pauses <= MAX_PAUSES && outputTokens < maxOutputTokens; pauses++) {
      const max_tokens = maxOutputTokens - outputTokens;
      const paused = await call(
        (fetchImpl) =>
          connect(key, fetchImpl).messages.create({
            model,
            max_tokens,
            system,
            messages,
            ...(schema ? { output_config: { format: { type: 'json_schema', schema } } } : {}),
            // Searches before a pause count too.
            ...(search ? { tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: MAX_SEARCHES }] } : {}),
          }),
        ({ content, stop_reason, usage }) => {
          for (const block of content) {
            if (block.type === 'text') {
              passages.push({
                text: block.text,
                citations: (block.citations ?? []).flatMap((citation) =>
                  citation.type === 'web_search_result_location'
                    ? { at: block.text.length, url: citation.url, title: citation.title ?? '' }
                    : [],
                ),
              });
            }
          }
          inputTokens += usage?.input_tokens ?? 0;
          outputTokens += usage?.output_tokens ?? max_tokens;

          switch (stop_reason) {
            case 'end_turn':
              return undefined;
            case 'pause_turn':
              return content;
            case 'refusal':
              throw new AiError('anthropic', 'refused', 'refusal');
            case 'max_tokens':
            case 'model_context_window_exceeded':
              throw new AiError('anthropic', 'cut_off', stop_reason);
            default:
              throw new AiError('anthropic', 'unfitting', 'unknown stop reason');
          }
        },
      );
      if (!paused) {
        return { passages, inputTokens, outputTokens };
      }
      messages.push({ role: 'assistant', content: paused });
    }
    throw new AiError('anthropic', 'cut_off', 'paused too often');
  },
};
