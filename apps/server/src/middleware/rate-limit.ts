import { isIPv6 } from 'node:net';
import type { Context, MiddlewareHandler } from 'hono';
import { fail } from '../http.js';

/**
 * `CF-Connecting-IP` is set by Cloudflare, whose tunnel is the only way in from outside: the port is bound to
 * 127.0.0.1 (compose.yml). Cloudflare replaces a value the client sends. `X-Forwarded-For` would keep it, so it is not used.
 * Without the header (local development) everybody shares one bucket.
 */
function clientAddress(c: Context): string {
  const address = c.req.header('CF-Connecting-IP')?.trim() ?? '';
  if (!isIPv6(address)) {
    return address;
  }
  // One connection has a whole /64 of addresses, so they count as one client.
  const [head = '', tail] = address.toLowerCase().split('::');
  const groups = head.split(':').filter(Boolean);
  const last = tail?.split(':').filter(Boolean) ?? [];
  const zeros = tail === undefined ? 0 : 8 - groups.length - last.length;
  return [...groups, ...Array<string>(Math.max(0, zeros)).fill('0'), ...last]
    .slice(0, 4)
    .map((group) => parseInt(group, 16).toString(16))
    .join(':');
}

/**
 * At most `limit` requests per client in each window of `windowMs`.
 * shortcut: counts live in this process and start over with it, move them to Postgres when there is a second server.
 */
export function rateLimit(limit: number, windowMs: number): MiddlewareHandler {
  const counts = new Map<string, number>();
  let windowEnds = 0;
  return async (c, next) => {
    const now = Date.now();
    if (now >= windowEnds) {
      counts.clear();
      windowEnds = now + windowMs;
    }
    const address = clientAddress(c);
    const count = (counts.get(address) ?? 0) + 1;
    counts.set(address, count);
    if (count > limit) {
      c.header('Retry-After', String(Math.ceil((windowEnds - now) / 1000)));
      return fail(429, 'Too many attempts. Wait a few minutes and try again.');
    }
    await next();
  };
}
