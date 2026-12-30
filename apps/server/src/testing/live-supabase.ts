import type { PGlite, Transaction } from '@electric-sql/pglite';
import { vi } from 'vitest';
import { createApp } from '../app.js';
import { sealSecret } from '../services/vault.js';
import { jsonRequest, testConfig } from './fake-supabase.js';
import { asService, asUser } from './test-db.js';

export function signIn(userId: string, secondsLeft = 3600): { Authorization: string } {
  const claims = { sub: userId, exp: Math.floor(Date.now() / 1000) + secondsLeft };
  return { Authorization: `Bearer head.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.signature` };
}

function userOf(headers: Headers): string {
  return JSON.parse(Buffer.from(headers.get('Authorization')!.split('.')[1]!, 'base64url').toString()).sub;
}

const OPERATORS: Record<string, string> = { eq: '=', neq: '<>', lt: '<' };

/** One table the way PostgREST answers for it: `eq`, `neq`, `lt` and `is.null` filters, and one row per insert or upsert. */
async function queryTable(
  tx: Transaction,
  table: string,
  { method = 'GET', body }: RequestInit,
  params: URLSearchParams,
): Promise<object[]> {
  const values: unknown[] = [];
  const bind = (value: unknown) => `$${values.push(value)}`;
  const fields = Object.entries(body ? ([JSON.parse(String(body))].flat()[0] as object) : {});
  const conflict = params.get('on_conflict');
  const merge = fields.map(([column]) => `${column} = excluded.${column}`).join(', ');
  const statements: Record<string, () => string> = {
    GET: () => `select * from public.${table}`,
    PATCH: () => `update public.${table} set ${fields.map(([column, value]) => `${column} = ${bind(value)}`).join(', ')}`,
    DELETE: () => `delete from public.${table}`,
    POST: () =>
      `insert into public.${table} (${fields.map(([column]) => column).join(', ')}) values (${fields.map(([, value]) => bind(value)).join(', ')})
       ${conflict ? `on conflict (${conflict}) do update set ${merge}` : ''}`,
  };
  const statement = statements[method]!();
  const where = [...params]
    .filter(([name]) => !['select', 'order', 'columns', 'on_conflict'].includes(name))
    .map(([column, filter]) => {
      const [, operator, value] = /^(\w+)\.(.*)$/.exec(filter)!;
      return filter === 'is.null' ? `${column} is null` : `${column} ${OPERATORS[operator!]} ${bind(value)}`;
    });
  const end = method === 'GET' ? `order by ${params.get('order')?.replace('.', ' ') ?? 'id'}` : 'returning *';
  const sql = `${statement} ${where.length > 0 ? `where ${where.join(' and ')}` : ''} ${end}`;
  // As JSON, the way PostgREST does it: a Date would lose the microseconds.
  const { rows } = await tx.query<{ value: object }>(
    method === 'GET' ? `select to_jsonb(r) as value from (${sql}) r` : `with r as (${sql}) select to_jsonb(r) as value from r`,
    values,
  );
  return rows.map((row) => row.value);
}

/**
 * Puts the real database of `createTestDb` behind the Supabase client, with row-level security as the user of the token,
 * or without it for the service role. Knows only what the routes ask for: the functions of the migrations, `spaces`,
 * `space_titles`, `research_runs`, `mcp_tokens` and `user_secrets`.
 * `beforeCall` runs before each function call, to do what another request could do in that moment.
 * `tmdb` is what TMDB answers by path, a number for a status. With it everybody has a key for TMDB and one for Claude.
 */
export function serveSupabase(
  db: PGlite,
  beforeCall: (name: string) => Promise<unknown> = async () => {},
  tmdb?: Readonly<Record<string, object | number>>,
): void {
  vi.stubGlobal('fetch', async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.host === 'api.themoviedb.org') {
      const answer = tmdb?.[url.pathname.replace('/3/', '/')] ?? 404;
      return typeof answer === 'number' ? Response.json({}, { status: answer }) : Response.json(answer);
    }
    if (tmdb && url.pathname === '/rest/v1/user_secrets') {
      const userId = url.searchParams.get('user_id')!.replace('eq.', '');
      const asked = url.searchParams.get('provider')?.replace('eq.', '');
      const owners = (['tmdb', 'anthropic'] as const).map((provider) => ({ userId, provider }));
      return Response.json(
        owners
          .filter(({ provider }) => !asked || provider === asked)
          .map((owner) => ({ ...owner, ...sealSecret(testConfig().vaultMasterKey, owner, 'c'.repeat(32)) })),
      );
    }
    const headers = new Headers(init.headers);
    const isService = headers.get('Authorization') === 'Bearer service-key';
    const userId = isService ? '' : userOf(headers);
    if (url.pathname === '/auth/v1/user') {
      return Response.json({ id: userId, email: 'me@example.com' });
    }
    const inRole = <T>(work: (tx: Transaction) => Promise<T>) => (isService ? asService(db, work) : asUser(db, userId, work));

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
        const { rows } = await inRole((tx) => tx.query<{ value: unknown }>(sql, values));
        return Response.json(rows[0]!.value);
      }
      if (url.pathname === '/rest/v1/spaces') {
        const id = url.searchParams.get('id')?.replace('eq.', '') ?? null;
        const changes = init.method === 'PATCH' ? (JSON.parse(String(init.body)) as Record<string, string>) : {};
        const owner = url.searchParams.get('user_id')?.replace('eq.', '') ?? null;
        const rows = await inRole(async (tx) => {
          for (const [column, value] of Object.entries(changes)) {
            await tx.query(`update public.spaces set ${column} = $2 where id = $1`, [id, value]);
          }
          const found = await tx.query<{ value: unknown }>(
            `select to_jsonb(s) || jsonb_build_object(
               'space_titles', (select jsonb_agg(to_jsonb(t)) from public.space_titles t where t.space_id = s.id),
               'viewing_progress', (select jsonb_agg(to_jsonb(p)) from public.viewing_progress p where p.space_id = s.id),
               'entities', (select coalesce(jsonb_agg(e.id), '[]') from public.entities e where e.space_id = s.id and e.dedup_key like 'tmdb:%')
             ) as value
             from public.spaces s
             where ($1::uuid is null or s.id = $1) and ($2::uuid is null or s.user_id = $2)
             order by s.updated_at desc`,
            [id, owner],
          );
          if (init.method === 'DELETE') {
            await tx.query('delete from public.spaces where id = $1', [id]);
          }
          return found.rows;
        });
        return Response.json(rows.map((row) => row.value));
      }
      const table = /^\/rest\/v1\/(mcp_tokens|user_secrets|space_titles|research_runs)$/.exec(url.pathname)?.[1];
      if (table) {
        return Response.json(await inRole((tx) => queryTable(tx, table, init, url.searchParams)));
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

/** One call of a tool, the way a client sends it. `text` is what the model gets to read. */
export async function callTool(token: string, name: string, args: object = {}) {
  const res = await createApp(testConfig()).request('/mcp', {
    method: 'POST',
    headers: {
      Host: 'localhost',
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
  });
  const body = await res.text();
  const { result } = JSON.parse(/^data: (.*)$/m.exec(body)?.[1] ?? body);
  const text: string = result?.content?.[0]?.text ?? body;
  return { status: res.status, isError: result?.isError === true, text, json: () => JSON.parse(text) };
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
