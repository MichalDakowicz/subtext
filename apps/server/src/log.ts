import { randomUUID } from 'node:crypto';
import type { MiddlewareHandler } from 'hono';
import { matchedRoutes } from 'hono/route';

declare module 'hono' {
  interface ContextVariableMap {
    requestId: string;
  }
}

/**
 * The parts of an error that are safe to log. `detail` is only set by our own code, from statuses and codes. Never the message: a database or a parser quotes what the user wrote in it.
 * `at` is the file and line where it was thrown, read from the stack after the message.
 */
export function errorFacts(error: unknown) {
  const { name, code, detail, dbStatus, message = '', stack = '' } = (error ?? {}) as Partial<
    Error & { code: string; detail: string; dbStatus: number }
  >;
  const at = /^\s+at .*?([\w.-]+:\d+):\d+\)?$/m.exec(stack.slice(stack.indexOf(message) + message.length))?.[1];
  return { name, code, detail, dbStatus, at };
}

/** One line for each request that failed on our side, or that was refused for a cause worth knowing. */
export const logFailures: MiddlewareHandler = async (c, next) => {
  const started = Date.now();
  const id = randomUUID().slice(0, 8);
  c.set('requestId', id);
  await next();
  const cause = c.error?.cause;
  if (c.res.status < 500 && !cause) return;
  if (c.res.status >= 500) c.header('X-Request-Id', id);
  console.error(
    JSON.stringify({
      level: 'error',
      id,
      method: c.req.method,
      // The pattern, never the address: an address holds ids and what was searched for.
      route: [...matchedRoutes(c)].reverse().find((route) => !route.path.endsWith('*'))?.path ?? '*',
      status: c.res.status,
      ms: Date.now() - started,
      ...(c.error ? errorFacts(cause ?? c.error) : {}),
    }),
  );
};
