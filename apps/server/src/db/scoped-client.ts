import { z } from 'zod';
import type { ServerConfig } from '../config.js';
import { createServiceClient, databaseError } from './clients.js';

export type UserTable =
  | 'spaces'
  | 'space_titles'
  | 'viewing_progress'
  | 'entities'
  | 'entity_facts'
  | 'edges'
  | 'timeline_beats'
  | 'space_briefings'
  | 'user_secrets'
  | 'mcp_tokens'
  | 'research_runs';

type Row = Record<string, unknown>;

export class NotOwnedError extends Error {
  override readonly name = 'NotOwnedError';
}

/**
 * The only way to work on a user's data with the service role, which row-level security does not stop.
 * Every query carries the user's id. `client` is deliberately not exposed.
 */
export function createScopedServiceClient(config: ServerConfig, userId: string) {
  if (!z.uuid().safeParse(userId).success) {
    throw new Error('A scoped service client needs the UUID of a user');
  }
  const client = createServiceClient(config);

  // Owner and id are checked in the statement itself: a separate look before it could be outdated by the time it runs.
  function owned<T>(result: { data: T[] | null; error: unknown; status: number }, table: UserTable): T {
    if (result.error) {
      throw databaseError(result);
    }
    const row = result.data?.[0];
    if (!row) {
      throw new NotOwnedError(`No such row of this user in ${table}`);
    }
    return row;
  }

  return {
    userId,

    /** More filters can be chained, they only narrow it further. */
    select(table: UserTable, columns = '*') {
      return client.from(table).select(columns).eq('user_id', userId);
    },

    /** Only for functions that take `p_user_id`. */
    rpc(name: string, args: Row) {
      return client.rpc(name, { ...args, p_user_id: userId });
    },

    insert(table: UserTable, rows: Row | Row[]) {
      const own = [rows].flat().map((row) => ({ ...row, user_id: userId }));
      return client.from(table).insert(own).select();
    },

    /** Inserts, or changes the user's own row with the same `column`. Needs a unique key on (user_id, column). */
    upsert(table: UserTable, row: Row, column: string) {
      const own = { ...row, user_id: userId };
      return client.from(table).upsert(own, { onConflict: `user_id,${column}` }).select();
    },

    async update(table: UserTable, id: string, changes: Row): Promise<Row> {
      const own = { ...changes, user_id: userId };
      return owned(await client.from(table).update(own).eq('user_id', userId).eq('id', id).select(), table);
    },

    /** All rows of the user in this table, until filters are chained. */
    updateAll(table: UserTable, changes: Row) {
      return client.from(table).update({ ...changes, user_id: userId }).eq('user_id', userId);
    },

    async delete(table: UserTable, id: string): Promise<void> {
      owned(await client.from(table).delete().eq('user_id', userId).eq('id', id).select('id'), table);
    },

    /** Removes the user. All tables follow through ON DELETE CASCADE. Fine when it is gone already. */
    async deleteAccount(): Promise<void> {
      const { error } = await client.auth.admin.deleteUser(userId);
      if (error && error.code !== 'user_not_found') {
        throw error;
      }
    },
  };
}

export type ScopedClient = ReturnType<typeof createScopedServiceClient>;
