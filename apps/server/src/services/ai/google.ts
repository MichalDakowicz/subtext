import { GoogleGenAI } from '@google/genai';
import { AiError, isBlocked, originOf, type AiProvider } from './provider.js';

const connect = (apiKey: string, fetchImpl: typeof fetch) =>
  new GoogleGenAI({
    apiKey,
    vertexai: false,
    apiVersion: 'v1',
    httpOptions: { baseUrl: originOf('google'), fetch: fetchImpl },
  });

export const google: AiProvider = {
  checkModel({ key, model }, call) {
    return call(
      (fetchImpl) => connect(key, fetchImpl).models.get({ model }),
      () => {},
    );
  },

  send({ key, model }, { system, input, schema, search, maxOutputTokens }, call) {
    return call(
      (fetchImpl) =>
        connect(key, fetchImpl).interactions.create({
          model,
          system_instruction: system,
          input,
          generation_config: { max_output_tokens: maxOutputTokens },
          store: false,
          ...(schema ? { response_format: { type: 'text', mime_type: 'application/json', schema } } : {}),
          ...(search ? { tools: [{ type: 'google_search' }] } : {}),
        }),
      ({ status, steps = [], errors = [], usage }) => {
        const all = JSON.stringify([errors, steps.map((step) => (step.type === 'model_output' ? step.error : undefined))]);
        if (isBlocked(all)) throw new AiError('google', 'refused', 'blocked');
        if (status === 'failed') throw new AiError('google', 'away', 'failed');
        if (status === 'incomplete') throw new AiError('google', 'cut_off', 'incomplete');
        if (status !== 'completed') throw new AiError('google', 'unfitting', 'unknown status');

        const content = steps.flatMap((step) => (step.type === 'model_output' ? (step.content ?? []) : []));
        const written = usage?.total_output_tokens;
        return {
          passages: content.flatMap((part) => {
            if (part.type !== 'text') {
              return [];
            }
            const bytes = Buffer.from(part.text);
            return {
              text: part.text,
              citations: (part.annotations ?? []).flatMap((annotation) =>
                annotation.type === 'url_citation' && annotation.url
                  ? {
                      // Google counts in bytes, and "ł" has two.
                      at: bytes.subarray(0, annotation.end_index ?? bytes.length).toString().length,
                      url: annotation.url,
                      title: annotation.title ?? '',
                    }
                  : [],
              ),
            };
          }),
          inputTokens: (usage?.total_input_tokens ?? 0) + (usage?.total_tool_use_tokens ?? 0),
          outputTokens: written === undefined ? maxOutputTokens : written + (usage?.total_thought_tokens ?? 0),
        };
      },
    );
  },
};
