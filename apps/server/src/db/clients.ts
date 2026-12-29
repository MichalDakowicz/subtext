import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { isSupabaseConfigured, type ServerConfig } from '../config.js';
import { fail } from '../http.js';

const TIMEOUT_MS = 10_000;

function connect(config: ServerConfig, key: string, headers: Record<string, string> = {}): SupabaseClient {
  if (!isSupabaseConfigured(config)) {
    return fail(503, 'The server is not connected to its database yet');
  }
  return createClient(config.supabaseUrl, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    // The page has its own retry. Retrying here too would only make it wait longer for the error.
    db: { retry: false },
    global: {
      headers,
      fetch: (input, init) =>
        fetch(input, { ...init, signal: init?.signal ?? AbortSignal.timeout(TIMEOUT_MS) }),
    },
  });
}

/** Without a user: only for asking Supabase Auth who a token belongs to. */
export function createAnonClient(config: ServerConfig): SupabaseClient {
  return connect(config, config.supabaseAnonKey);
}

/** Acts as the signed-in user, so row-level security decides what it can reach. */
export function createUserClient(config: ServerConfig, accessToken: string): SupabaseClient {
  if (!accessToken) {
    throw new Error('createUserClient needs an access token');
  }
  return connect(config, config.supabaseAnonKey, { Authorization: `Bearer ${accessToken}` });
}

/** Bypasses row-level security. For work on a user's data take `createScopedServiceClient` instead. */
export function createServiceClient(config: ServerConfig): SupabaseClient {
  return connect(config, config.supabaseServiceRoleKey);
}
