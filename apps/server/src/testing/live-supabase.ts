import type { PGlite } from '@electric-sql/pglite';
import { vi } from 'vitest';
import { createApp } from '../app.js';
import { jsonRequest, testConfig } from './fake-supabase.js';
import { asUser } from './test-db.js';

export function signIn(userId: string, secondsLeft = 3600): { Authorization: string } {
  const claims = { sub: userId, exp: Math.floor(Date.now() / 1000) + secondsLeft };
  return { Authorization: `Bearer head.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.signature` };
}

function userOf(headers: Headers): string {
  return JSON.parse(Buffer.from(headers.get('Authorization')!.split('.')[1]!, 'base64url').toString()).sub;
}

/**
 * Puts the real database of `createTestDb` behind the Supabase client, with row-level security as the user of the token.
 * Knows only what the space routes ask for: the functions of the migrations, and `spaces`.
 * `beforeCall` runs before each function call, to do what another request could do in that moment.
 */
export function serveSupabase(db: PGlite, beforeCall: (name: string) => Promise<unknown> = async () => {}): void {
  vi.stubGlobal('fetch', async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(input instanceof Request ? input.url : input);
    const userId = userOf(new Headers(init.headers));
    if (url.pathname === '/auth/v1/user') {
      return Response.json({ id: userId, email: 'me@example.com' });
    }

    const name = /^\/rest\/v1\/rpc\/(\w+)$/.exec(url.pathname)?.[1];
    try {
      if (name) {
        await beforeCall(name);
        const args = Object.entries(init.body ? (JSON.parse(String(init.body)) as object) : {});
        const list = args.map(([arg], index) => `${arg} => $${index + 1}`).join(', ');
        const values = args.map(([, value]) => (value && typeof value === 'object' ? JSON.stringify(value) : value));
        const sql =
          name === 'visible_space_counts'
            ? `select coalesce(jsonb_agg(to_jsonb(r)), '[]') as value from public.${name}(${list}) r`
            : `select public.${name}(${list}) as value`;
        const { rows } = await asUser(db, userId, (tx) => tx.query<{ value: unknown }>(sql, values));
        return Response.json(rows[0]!.value);
      }
      if (url.pathname === '/rest/v1/spaces') {
        const id = url.searchParams.get('id')?.replace('eq.', '') ?? null;
        const changes = init.method === 'PATCH' ? (JSON.parse(String(init.body)) as Record<string, string>) : {};
        const rows = await asUser(db, userId, async (tx) => {
          for (const [column, value] of Object.entries(changes)) {
            await tx.query(`update public.spaces set ${column} = $2 where id = $1`, [id, value]);
          }
          const found = await tx.query<{ value: unknown }>(
            `select to_jsonb(s) || jsonb_build_object(
               'space_titles', (select jsonb_agg(to_jsonb(t)) from public.space_titles t where t.space_id = s.id),
               'viewing_progress', (select jsonb_agg(to_jsonb(p)) from public.viewing_progress p where p.space_id = s.id)
             ) as value
             from public.spaces s where $1::uuid is null or s.id = $1`,
            [id],
          );
          if (init.method === 'DELETE') {
            await tx.query('delete from public.spaces where id = $1', [id]);
          }
          return found.rows;
        });
        return Response.json(rows.map((row) => row.value));
      }
    } catch (error) {
      const { code, message } = error as { code?: string; message: string };
      return Response.json({ code, message, details: null, hint: null }, { status: 400 });
    }
    throw new Error(`no answer for ${init.method ?? 'GET'} ${url.pathname}`);
  });
}

/** `METHOD /path` of everything the app answers for one space. */
export function spaceRoutes(): string[] {
  const routes = createApp(testConfig()).routes.filter(
    (route) => route.path.startsWith('/api/spaces/:id') && route.method !== 'ALL',
  );
  return [...new Set(routes.map((route) => `${route.method} ${route.path}`))].sort();
}

/** One request of a signed-in user to the whole app. Of an event stream it takes the first event. */
export async function send(userId: string, method: string, path: string, body?: unknown) {
  const headers = signIn(userId);
  const init = body === undefined ? { method, headers } : jsonRequest(method, body, headers);
  const res = await createApp(testConfig()).request(path, init);
  let text: string;
  if (res.headers.get('Content-Type') === 'text/event-stream') {
    const reader = res.body!.getReader();
    text = new TextDecoder().decode((await reader.read()).value);
    await reader.cancel();
  } else {
    text = await res.text();
  }
  // Parsed on demand, the text is what the leak tests look through.
  return { status: res.status, text, json: () => JSON.parse(text) };
}

/** Rows go in past the server, the way research and MCP write: with other people's keys, hidden or not. */
export async function insertRows(db: PGlite, table: string, rows: readonly object[]): Promise<void> {
  if (rows.length > 0) {
    const columns = Object.keys(rows[0]!).join(', ');
    await db.query(
      `insert into public.${table} (${columns}) select ${columns} from jsonb_populate_recordset(null::public.${table}, $1)`,
      [JSON.stringify(rows)],
    );
  }
}
