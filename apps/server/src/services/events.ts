import { EventEmitter } from 'node:events';
import type { SpaceEvent } from '@subtext/shared';
import type { MiddlewareHandler } from 'hono';

// Cloudflare ends a connection that is silent for 100 seconds.
const HEARTBEAT_MS = 25_000;
// Longer than a token lives. setTimeout fires at once when the time is over 24 days.
const MAX_STREAM_MS = 24 * 60 * 60_000;

// shortcut: reaches only streams of this process, move it to Postgres NOTIFY when there is a second server.
const changes = new EventEmitter().setMaxListeners(0);

/** Tells the open streams of a space to look for a new version. Call it after the change is committed. */
export function announceChange(spaceId: string): void {
  changes.emit(spaceId);
}

/** Tells them that the research of the space got further, or ended. */
export function announceResearch(spaceId: string): void {
  changes.emit(`research ${spaceId}`);
}

/**
 * For all routes of a space: every write is announced, except one that was refused.
 * Also one that ended in a 5xx, because the database may have done it. A stream sends nothing when the version is the same.
 */
export const announceWrites: MiddlewareHandler = async (c, next) => {
  await next();
  const refused = c.res.status >= 400 && c.res.status < 500;
  const spaceId = c.req.param('id');
  if (spaceId && c.req.method !== 'GET' && !refused) {
    announceChange(spaceId);
  }
};

const toMessage = (event: SpaceEvent) => `data: ${JSON.stringify(event)}\n\n`;

interface SpaceEventOptions {
  readonly spaceId: string;
  /** Null, or an error: the stream ends, and the client connects again or polls. */
  readonly readVersion: () => Promise<string | null>;
  readonly expiresAt: number;
  readonly heartbeatMs?: number;
}

/**
 * Sends the version of a space now and after every change. The client pulls: nothing is read or kept for it until it has
 * taken the message before, and many changes in between become one event.
 */
export function spaceEvents(options: SpaceEventOptions): ReadableStream<Uint8Array> {
  const { spaceId, readVersion, expiresAt, heartbeatMs = HEARTBEAT_MS } = options;
  const encoder = new TextEncoder();
  let changed = true;
  let researched = false;
  let ended = false;
  let sent: string | null = null;
  let wake = () => {};

  const onChange = () => {
    changed = true;
    wake();
  };
  const onResearch = () => {
    researched = true;
    wake();
  };
  const end = () => {
    ended = true;
    clearTimeout(expiry);
    changes.off(spaceId, onChange);
    changes.off(`research ${spaceId}`, onResearch);
    wake();
  };
  const expiry = setTimeout(end, Math.min(Math.max(expiresAt - Date.now(), 0), MAX_STREAM_MS));
  changes.on(spaceId, onChange);
  changes.on(`research ${spaceId}`, onResearch);

  const isIdle = () =>
    new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(true), heartbeatMs);
      wake = () => {
        clearTimeout(timer);
        resolve(false);
      };
    });

  async function nextMessage(): Promise<string | null> {
    while (!ended) {
      if (changed) {
        changed = false;
        const updatedAt = await readVersion().catch(() => null);
        if (updatedAt === null) {
          end();
        } else if (updatedAt !== sent && !ended) {
          sent = updatedAt;
          return toMessage({ type: 'space_updated', updatedAt });
        }
      } else if (researched) {
        researched = false;
        return toMessage({ type: 'research_progress' });
      } else if ((await isIdle()) && !ended) {
        return ': still here\n\n';
      }
    }
    return null;
  }

  return new ReadableStream(
    {
      async pull(controller) {
        const message = await nextMessage();
        if (message === null) {
          controller.close();
        } else {
          controller.enqueue(encoder.encode(message));
        }
      },
      cancel: end,
    },
    { highWaterMark: 0 },
  );
}
