import OpenAI from 'openai';
import { AiError, isBlocked, MAX_SEARCHES, originOf, type AiProvider } from './provider.js';

const connect = (apiKey: string, fetchImpl: typeof fetch) =>
  new OpenAI({ apiKey, baseURL: `${originOf('openai')}/v1`, fetch: fetchImpl, maxRetries: 0, logLevel: 'off' });

/** Only what is surely a code: this goes into the log. */
const codeOf = (value: unknown) => (typeof value === 'string' && /^[a-z_]{1,60}$/.test(value) ? value : 'unknown code');

/** Why an answer with status 200 is none. */
function problemOf({ status, error, incomplete_details }: OpenAI.Responses.Response): AiError {
  if (status === 'failed') {
    const code = codeOf(error?.code);
    if (isBlocked(JSON.stringify({ code }))) return new AiError('openai', 'refused', code);
    return new AiError('openai', code === 'rate_limit_exceeded' ? 'rate_limited' : 'away', code);
  }
  if (status === 'incomplete') {
    const reason = codeOf(incomplete_details?.reason);
    return new AiError('openai', reason === 'content_filter' ? 'refused' : 'cut_off', reason);
  }
  return new AiError('openai', 'unfitting', 'unknown status');
}

export const openai: AiProvider = {
  checkModel({ key, model }, call) {
    return call(
      (fetchImpl) => connect(key, fetchImpl).models.retrieve(model),
      () => {},
    );
  },

  send({ key, model }, { system, input, schema, search, maxOutputTokens }, call) {
    return call(
      (fetchImpl) =>
        connect(key, fetchImpl).responses.create({
          model,
          instructions: system,
          input,
          max_output_tokens: maxOutputTokens,
          store: false,
          ...(schema ? { text: { format: { type: 'json_schema', name: 'answer', strict: true, schema } } } : {}),
          ...(search ? { tools: [{ type: 'web_search' }], max_tool_calls: MAX_SEARCHES } : {}),
        }),
      (answer) => {
        if (answer.status !== 'completed') {
          throw problemOf(answer);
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
                      ? { at: annotation.end_index, url: annotation.url, title: annotation.title ?? '' }
                      : [],
                  ),
                }
              : [],
          ),
          inputTokens: answer.usage?.input_tokens ?? 0,
          outputTokens: answer.usage?.output_tokens ?? maxOutputTokens,
        };
      },
    );
  },
};
