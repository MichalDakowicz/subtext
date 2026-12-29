import OpenAI from 'openai';
import { AiError, isBlocked, MAX_SEARCHES, originOf, type AiProvider } from './provider.js';

const connect = (apiKey: string, fetchImpl: typeof fetch) =>
  new OpenAI({ apiKey, baseURL: `${originOf('openai')}/v1`, fetch: fetchImpl, maxRetries: 0, logLevel: 'off' });

/** Generation can also fail inside an answer with status 200. */
function failed(error: OpenAI.Responses.ResponseError | null): AiError {
  const code = error?.code ?? 'no code';
  if (isBlocked(JSON.stringify({ code }))) return new AiError('openai', 'refused', code);
  if (code === 'rate_limit_exceeded') return new AiError('openai', 'rate_limited', code, 5_000);
  return new AiError('openai', 'away', code, 2_000);
}

export const openai: AiProvider = {
  async checkModel({ key, model }, call) {
    await call((fetchImpl) => connect(key, fetchImpl).models.retrieve(model));
  },

  async send({ key, model }, { system, input, schema, search, maxOutputTokens }, call) {
    const answer = await call(async (fetchImpl) => {
      const response = await connect(key, fetchImpl).responses.create({
        model,
        instructions: system,
        input,
        max_output_tokens: maxOutputTokens,
        store: false,
        ...(schema ? { text: { format: { type: 'json_schema', name: 'answer', strict: true, schema } } } : {}),
        ...(search ? { tools: [{ type: 'web_search' }], max_tool_calls: MAX_SEARCHES } : {}),
      });
      if (response.status === 'failed') {
        throw failed(response.error);
      }
      return response;
    });

    if (answer.status !== 'completed') {
      const reason = answer.incomplete_details?.reason ?? String(answer.status);
      throw new AiError('openai', reason === 'content_filter' ? 'refused' : 'cut_off', reason);
    }
    const content = answer.output.flatMap((item) =>
      item.type === 'message' && item.phase !== 'commentary' ? item.content : [],
    );
    if (content.some((part) => part.type === 'refusal')) {
      throw new AiError('openai', 'refused', 'refusal');
    }
    return {
      passages: content.flatMap((part) =>
        part.type === 'output_text'
          ? {
              text: part.text,
              citations: part.annotations.flatMap((annotation) =>
                annotation.type === 'url_citation'
                  ? { at: annotation.end_index, url: annotation.url, title: annotation.title }
                  : [],
              ),
            }
          : [],
      ),
      inputTokens: answer.usage?.input_tokens ?? 0,
      outputTokens: answer.usage?.output_tokens ?? 0,
    };
  },
};
