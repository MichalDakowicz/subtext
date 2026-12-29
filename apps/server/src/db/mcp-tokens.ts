import { createHash, randomBytes } from 'node:crypto';
import { MAX_MCP_TOKENS, type CreateMcpTokenResponse, type McpToken } from '@subtext/shared';
import type { ServerConfig } from '../config.js';
import { fail } from '../http.js';
import { createServiceClient, databaseError } from './clients.js';
import { createScopedServiceClient, NotOwnedError } from './scoped-client.js';

// `mcp_tokens` is closed to signed-in users, only the service role reaches it. It holds the hash of a token, never the token.

const PREFIX_LENGTH = 8;
const LAST_USED_EVERY_MS = 60_000;

interface TokenRow {
  id: string;
  user_id: string;
  label: string;
  prefix: string;
  last_used_at: string | null;
  created_at: string;
}

/** Never a 401: when the database refuses the service key, that is a fault of the server and not of whoever asks. */
function rowsOf({ data, error, status }: { data: unknown; error: unknown; status: number }): TokenRow[] {
  if (!error) {
    return data as TokenRow[];
  }
  if (status === 0 || status >= 502) {
    return fail(503, 'The database does not answer. Try again in a moment.', databaseError({ error, status }));
  }
  throw databaseError({ error, status });
}

const toToken = (row: TokenRow): McpToken => ({
  id: row.id,
  label: row.label,
  prefix: row.prefix,
  createdAt: row.created_at,
  lastUsedAt: row.last_used_at,
});

// Without salt or stretching: the token is 32 random bytes, so there is nothing to guess.
const hashOf = (secret: string) => createHash('sha256').update(secret).digest('hex');

/** Without the revoked ones, newest first. */
export async function listTokens(config: ServerConfig, userId: string): Promise<McpToken[]> {
  const active = createScopedServiceClient(config, userId).select('mcp_tokens').is('revoked_at', null);
  return rowsOf(await active.order('created_at', { ascending: false })).map(toToken);
}

export async function createToken(config: ServerConfig, userId: string, label: string): Promise<CreateMcpTokenResponse> {
  const db = createScopedServiceClient(config, userId);
  const secret = `stx_${randomBytes(32).toString('base64url')}`;
  const [row] = rowsOf(
    await db.insert('mcp_tokens', { label, token_hash: hashOf(secret), prefix: secret.slice(0, PREFIX_LENGTH) }),
  );
  // Counted after the insert: two at once could both find the last place free before it.
  if ((await listTokens(config, userId)).length > MAX_MCP_TOKENS) {
    await db.delete('mcp_tokens', row!.id);
    return fail(409, `You have ${MAX_MCP_TOKENS} tokens, which is the most there can be. Revoke one you no longer use.`);
  }
  return { token: toToken(row!), secret };
}

export async function revokeToken(config: ServerConfig, userId: string, id: string): Promise<void> {
  try {
    await createScopedServiceClient(config, userId).update('mcp_tokens', id, { revoked_at: new Date().toISOString() });
  } catch (error) {
    if (error instanceof NotOwnedError) {
      return fail(404, 'Token not found');
    }
    throw error;
  }
}

export interface TokenOwner {
  readonly tokenId: string;
  readonly userId: string;
}

/** Whose token it is. Null when it is wrong or revoked. Looked up on every request, so that revoking works at once. */
export async function findTokenOwner(config: ServerConfig, secret: string): Promise<TokenOwner | null> {
  if (!/^stx_[\w-]{43}$/.test(secret)) {
    return null;
  }
  // The one query without a user: it finds out who the user is.
  const [row] = rowsOf(
    await createServiceClient(config)
      .from('mcp_tokens')
      .select('*')
      .eq('token_hash', hashOf(secret))
      .is('revoked_at', null),
  );
  if (!row) {
    return null;
  }
  if (Date.now() - Date.parse(row.last_used_at ?? '1970-01-01') >= LAST_USED_EVERY_MS) {
    try {
      await createScopedServiceClient(config, row.user_id).update('mcp_tokens', row.id, {
        last_used_at: new Date().toISOString(),
      });
    } catch (error) {
      // Only shown in Settings. Not worth refusing the request.
      const { name, code } = error as { name?: string; code?: string };
      console.error(JSON.stringify({ level: 'error', message: 'last use of a token not saved', name, code }));
    }
  }
  return { tokenId: row.id, userId: row.user_id };
}
