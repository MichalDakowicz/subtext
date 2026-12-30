import { useCallback, useEffect, useRef, useState } from 'react';
import type { AskAnswer } from '@subtext/shared';
import { ApiRequestError, type Api } from '../../api/client';
import { errorMessage } from '../../lib/useAction';

/** The last question. Without an answer and an error it is on its way. */
export interface Asked {
  readonly question: string;
  readonly entityId?: string;
  /** Where the user was. An answer from there can tell what is hidden somewhere else. */
  readonly marker: string;
  readonly answer?: AskAnswer;
  readonly error?: { readonly message: string; readonly fix?: 'settings' };
}

/** One question to the user's AI at a time. `marker` is null while a new one is being saved: nothing can be asked then. */
export function useAsk(api: Api, spaceId: string, marker: string | null) {
  const [asked, setAsked] = useState<Asked | null>(null);
  /** What stands in the field. */
  const [draft, setDraft] = useState('');
  const waiting = useRef<AbortController | null>(null);
  const stopping = useRef<Promise<unknown>>(Promise.resolve());

  // Set during the render, so that no frame shows it at another point of the story.
  if (asked && asked.marker !== marker) setAsked(null);

  /** At the server too: a proxy in between may not tell it that nobody waits any more. */
  const cancel = useCallback(() => {
    if (!waiting.current) return;
    waiting.current.abort();
    waiting.current = null;
    stopping.current = api.stopAsk(spaceId).catch(() => {});
  }, [api, spaceId]);

  useEffect(() => {
    if (!asked) cancel();
  }, [asked, cancel]);
  useEffect(() => cancel, [cancel]);

  async function ask(question: string, entityId?: string) {
    if (waiting.current || marker === null) return;
    const mine = new AbortController();
    waiting.current = mine;
    setAsked({ question, entityId, marker });
    if (!entityId) setDraft('');
    const end = (result: Pick<Asked, 'answer' | 'error'>) => {
      if (waiting.current !== mine) return;
      waiting.current = null;
      setAsked((current) => current && { ...current, ...result });
      if (!result.answer?.statements.length) giveBack(question, entityId);
    };
    // Or the server still has the one before.
    await stopping.current;
    if (mine.signal.aborted) return;
    try {
      end({ answer: (await api.ask(spaceId, { question, entityId }, mine.signal)).answer });
    } catch (cause) {
      end({ error: { message: errorMessage(cause), fix: cause instanceof ApiRequestError ? cause.fix : undefined } });
    }
  }

  /** So that it does not have to be typed again. */
  function giveBack(question: string, entityId?: string) {
    if (!entityId) setDraft((current) => current || question);
  }

  function stop() {
    if (asked) giveBack(asked.question, asked.entityId);
    setAsked(null);
  }

  return { asked, isWaiting: asked !== null && !asked.answer && !asked.error, draft, setDraft, ask, stop, close: () => setAsked(null) };
}
