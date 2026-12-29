import Anthropic from '@anthropic-ai/sdk';
import { AiError, MAX_SEARCHES, originOf, type AiProvider, type Passage } from './provider.js';

// The API may pause a long search, and goes on when it gets its own answer back.
const MAX_PAUSES = 5;

const connect = (apiKey: string, fetchImpl: typeof fetch) =>
  // The time limit is in `fetch`. Without one here the SDK refuses large token limits.
  new Anthropic({ apiKey, baseURL: originOf('anthropic'), fetch: fetchImpl, maxRetries: 0, timeout: 600_000, logLevel: 'off' });

export const anthropic: AiProvider = {
  async checkModel({ key, model }, call) {
    const { lifecycle } = await call((fetchImpl) => connect(key, fetchImpl).models.retrieve(model));
    if (lifecycle === 'retired') {
      throw new AiError('anthropic', 'model_unknown', 'retired');
    }
  },

  async send({ key, model }, { system, input, schema, search, maxOutputTokens }, call) {
    const messages: Anthropic.MessageParam[] = [{ role: 'user', content: input }];
    const passages: Passage[] = [];
    let inputTokens = 0;
    let outputTokens = 0;

    for (let pauses = 0; pauses <= MAX_PAUSES; pauses++) {
      const answer = await call((fetchImpl) =>
        connect(key, fetchImpl).messages.create({
          model,
          max_tokens: maxOutputTokens,
          system,
          messages,
          ...(schema ? { output_config: { format: { type: 'json_schema', schema } } } : {}),
          ...(search ? { tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: MAX_SEARCHES }] } : {}),
        }),
      );
      inputTokens += answer.usage.input_tokens;
      outputTokens += answer.usage.output_tokens;
      for (const block of answer.content) {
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

      switch (answer.stop_reason) {
        case 'end_turn':
          return { passages, inputTokens, outputTokens };
        case 'pause_turn':
          messages.push({ role: 'assistant', content: answer.content });
          break;
        case 'refusal':
          throw new AiError('anthropic', 'refused', 'refusal');
        case 'max_tokens':
        case 'model_context_window_exceeded':
          throw new AiError('anthropic', 'cut_off', answer.stop_reason);
        default:
          throw new AiError('anthropic', 'unfitting', String(answer.stop_reason));
      }
    }
    throw new AiError('anthropic', 'cut_off', 'paused too often');
  },
};
