import { SpaceEventSchema } from '@subtext/shared';

const FIRST_RETRY_MS = 1_000;
const MAX_RETRY_MS = 30_000;
const POLL_MS = 5_000;
// The server sends something every 25 seconds: a connection this quiet is dead.
const SILENT_MS = 60_000;

export interface WatchOptions {
  open: (signal: AbortSignal) => Promise<Response>;
  /** The version of the space, asked while the stream is away. */
  poll: () => Promise<string>;
  onVersion: (updatedAt: string) => void;
  /** The research may have got further: heard of it, or nothing was heard for a while. */
  onResearch: () => void;
}

/** Follows the version of a space: the event stream, and polling while it is away. Nothing runs in a hidden tab. */
export function watchSpace({ open, poll, onVersion, onResearch }: WatchOptions): () => void {
  let connection: AbortController | null = null;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let polling: ReturnType<typeof setInterval> | undefined;
  let delay = FIRST_RETRY_MS;

  function stopPolling() {
    clearInterval(polling);
    polling = undefined;
  }

  function pause() {
    connection?.abort();
    connection = null;
    clearTimeout(retry);
    stopPolling();
  }

  async function read(signal: AbortSignal) {
    const response = await open(signal);
    if (!response.ok || !response.body) return;
    onResearch();
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let silent: ReturnType<typeof setTimeout> | undefined;
    try {
      for (;;) {
        clearTimeout(silent);
        silent = setTimeout(() => void reader.cancel(), SILENT_MS);
        const { done, value } = await reader.read();
        if (done || signal.aborted) return;
        buffer += decoder.decode(value, { stream: true });
        const messages = buffer.split('\n\n');
        buffer = messages.pop()!;
        for (const message of messages) {
          if (!message.startsWith('data: ')) continue;
          const event = SpaceEventSchema.safeParse(JSON.parse(message.slice(6)));
          if (!event.success) continue;
          delay = FIRST_RETRY_MS;
          stopPolling();
          if (event.data.type === 'space_updated') onVersion(event.data.updatedAt);
          else onResearch();
        }
      }
    } finally {
      clearTimeout(silent);
    }
  }

  async function connect() {
    connection = new AbortController();
    const { signal } = connection;
    await read(signal).catch(() => {});
    if (signal.aborted) return;
    polling ??= setInterval(() => {
      onResearch();
      poll().then(
        (updatedAt) => {
          if (connection) onVersion(updatedAt);
        },
        () => {},
      );
    }, POLL_MS);
    retry = setTimeout(() => void connect(), delay);
    delay = Math.min(delay * 2, MAX_RETRY_MS);
  }

  function onVisibility() {
    pause();
    if (document.hidden) return;
    delay = FIRST_RETRY_MS;
    void connect();
  }

  document.addEventListener('visibilitychange', onVisibility);
  onVisibility();
  return () => {
    document.removeEventListener('visibilitychange', onVisibility);
    pause();
  };
}
