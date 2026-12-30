import { useCallback, useRef, useState } from 'react';
import { ApiRequestError } from '../api/client';

export const errorMessage = (error: unknown) =>
  error instanceof Error ? error.message : 'Something went wrong. Try again.';

/** One save at a time: a second click while the first is on its way does nothing. */
export function useAction() {
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = useCallback(async (action: () => Promise<void>) => {
    if (running.current) {
      return;
    }
    running.current = true;
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (cause) {
      // A 401 signs out, which says it all. A dialog that is kept over the sign-in must not say it again after it.
      if (!(cause instanceof ApiRequestError && cause.status === 401)) {
        setError(errorMessage(cause));
      }
    } finally {
      running.current = false;
      setBusy(false);
    }
  }, []);

  return { busy, error, setError, run };
}
