import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PGlite, type Transaction } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';

const MIGRATIONS = fileURLToPath(new URL('../../../../supabase/migrations/', import.meta.url));

// The part of Supabase the migrations build on. The default grants are Supabase's own: a new function is open to anon.
const SUPABASE = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  create schema auth;
  create table auth.users (id uuid primary key);
  create function auth.uid() returns uuid language sql stable
    as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema public, auth to anon, authenticated, service_role;
  alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
`;

/** A real Postgres in this process with every migration applied. It has one connection, so nothing in it runs at once. */
export async function createTestDb(userIds: readonly string[]): Promise<PGlite> {
  const db = await PGlite.create({ extensions: { pgcrypto } });
  await db.exec(SUPABASE);
  for (const file of readdirSync(MIGRATIONS).sort()) {
    await db.exec(readFileSync(MIGRATIONS + file, 'utf8'));
  }
  for (const id of userIds) {
    await db.query('insert into auth.users (id) values ($1)', [id]);
  }
  return db;
}

/** Runs `work` in one transaction the way PostgREST does for a signed-in user: row-level security applies. */
export function asUser<T>(db: PGlite, userId: string, work: (tx: Transaction) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [userId]);
    await tx.exec('set local role authenticated');
    return work(tx);
  });
}

/** The same for the service role, which row-level security does not stop. */
export function asService<T>(db: PGlite, work: (tx: Transaction) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.exec('set local role service_role');
    return work(tx);
  });
}
