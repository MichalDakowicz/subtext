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
  async checkModel({ key, model }, call) {
    await call((fetchImpl) => connect(key, fetchImpl).models.get({ model }));
  },

  async send({ key, model }, { system, input, schema, search, maxOutputTokens }, call) {
    const answer = await call(async (fetchImpl) => {
      const interaction = await connect(key, fetchImpl).interactions.create({
        model,
        system_instruction: system,
        input,
        generation_config: { max_output_tokens: maxOutputTokens },
        store: false,
        ...(schema ? { response_format: { type: 'text', mime_type: 'application/json', schema } } : {}),
        ...(search ? { tools: [{ type: 'google_search' }] } : {}),
      });
      const errors = JSON.stringify([
        interaction.errors ?? [],
        (interaction.steps ?? []).map((step) => (step.type === 'model_output' ? step.error : undefined)),
      ]);
      if (isBlocked(errors)) {
        throw new AiError('google', 'refused', 'blocked');
      }
      if (interaction.status === 'failed') {
        throw new AiError('google', 'away', 'failed', 2_000);
      }
      return interaction;
    });

    if (answer.status !== 'completed') {
      throw new AiError('google', answer.status === 'incomplete' ? 'cut_off' : 'unfitting', answer.status);
    }
    const content = (answer.steps ?? []).flatMap((step) => (step.type === 'model_output' ? (step.content ?? []) : []));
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
      inputTokens: (answer.usage?.total_input_tokens ?? 0) + (answer.usage?.total_tool_use_tokens ?? 0),
      outputTokens: (answer.usage?.total_output_tokens ?? 0) + (answer.usage?.total_thought_tokens ?? 0),
    };
  },
};
