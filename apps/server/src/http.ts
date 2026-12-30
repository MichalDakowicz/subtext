import type { ApiError } from '@subtext/shared';
import type { Context, ErrorHandler } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';

export interface AuthUser {
  readonly userId: string;
  readonly email: string;
  readonly accessToken: string;
}

/** Context of the routes behind `requireAuth`. */
export interface AuthEnv {
  Variables: { user: AuthUser };
}

export function fail(status: 400 | 401 | 403 | 404 | 409 | 413 | 429 | 503, message: string, cause?: unknown): never {
  throw new HTTPException(status, { message, cause });
}

/** The answer to a change that would also take something past the progress marker. It says that there is something, not what. */
export class ConfirmHiddenError extends HTTPException {
  constructor() {
    super(409, { message: 'This also affects hidden items past your progress. Confirm to go on.' });
  }
}

/** What only the user can put right, in Settings: the page shows the way there. */
export class SettingsError extends HTTPException {}

/** Something that is no UUID cannot exist, and Postgres would answer it with an error. */
export function idParam(c: Context, name: string): string {
  const id = c.req.param(name);
  return z.uuid().safeParse(id).success ? id! : fail(404, 'Not found');
}

/** The validated JSON body, or a 400 that names the first problem. */
export async function readBody<T extends z.ZodType>(c: Context, schema: T): Promise<z.infer<T>> {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    // The parser's own message quotes the body, which can hold a password.
    return fail(400, 'The request body is not valid JSON');
  }
  const parsed = schema.safeParse(body);
  if (parsed.success) {
    return parsed.data;
  }
  const issue = parsed.error.issues[0];
  const field = issue?.path.join('.');
  return fail(400, field ? `${field}: ${issue?.message}` : (issue?.message ?? 'Invalid request'));
}

/** With the id of the log line, so that the user can name it. */
const named = (c: Context, message: string) => `${message} (error ${c.var.requestId})`;

// Who gives `fail` a cause wants it in the log, like a request that an AI provider rejects with a 400: log.ts does both.
export const handleError: ErrorHandler = (error, c) => {
  if (error instanceof HTTPException) {
    const message = error.message || 'Request failed';
    const body: ApiError = { error: error.status >= 500 ? named(c, message) : message };
    if (error instanceof ConfirmHiddenError) {
      body.confirmHidden = true;
    }
    if (error instanceof SettingsError) {
      body.fix = 'settings';
    }
    return c.json(body, error.status);
  }
  return c.json({ error: named(c, 'Something went wrong on the server. Try again.') }, 500);
};
