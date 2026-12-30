import type { HealthResponse } from '@subtext/shared';
import { isSupabaseConfigured, type ServerConfig } from './config.js';

const TIMEOUT_MS = 2_000;
/** Health is public: however often it is asked, Supabase is asked once in this long. */
const KEEP_MS = 10_000;

/** Whether the database and sign-in answer. */
async function probe(config: ServerConfig): Promise<HealthResponse['supabase']> {
  const answers = async (path: string, key: string) => {
    const res = await fetch(new URL(path, config.supabaseUrl), {
      headers: { apikey: key, Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    await res.body?.cancel();
    if (!res.ok) throw new Error();
  };
  try {
    await Promise.all([
      // The API alone answers without its database. A query does not. No rows, so nothing is read.
      answers('/rest/v1/spaces?select=id&limit=0', config.supabaseServiceRoleKey),
      answers('/auth/v1/health', config.supabaseAnonKey),
    ]);
    return 'ok';
  } catch {
    return 'down';
  }
}

export function supabaseHealth(config: ServerConfig): () => Promise<HealthResponse['supabase']> {
  let last: { at: number; state: Promise<HealthResponse['supabase']> } | undefined;
  return async () => {
    if (!isSupabaseConfigured(config)) return 'unconfigured';
    if (!last || Date.now() - last.at >= KEEP_MS) {
      last = { at: Date.now(), state: probe(config) };
    }
    return last.state;
  };
}
