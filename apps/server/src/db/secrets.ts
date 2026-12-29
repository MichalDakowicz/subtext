import { ProviderIdSchema, type KeyStatus, type ProviderId } from '@subtext/shared';
import type { ServerConfig } from '../config.js';
import { fail } from '../http.js';
import { openSecret, sealSecret, type SealedSecret } from '../services/vault.js';
import { databaseError } from './clients.js';
import { createScopedServiceClient, NotOwnedError } from './scoped-client.js';

// `user_secrets` is closed to signed-in users, only the service role reaches it. Decrypted keys leave this file through readKey alone.

const PROVIDER_NAMES: Record<ProviderId, string> = {
  anthropic: 'Anthropic',
  openai: 'OpenAI',
  google: 'Google',
  tmdb: 'TMDB',
};

interface SecretRow extends SealedSecret {
  id: string;
  provider: ProviderId;
  key_hint: string;
  default_model: string | null;
  is_active: boolean;
}

/** Never a 401 for the user: a refused service key is a fault of the server, not of their sign-in. */
function rowsOf(result: { data: unknown; error: unknown; status: number }): SecretRow[] {
  if (!result.error) {
    return result.data as SecretRow[];
  }
  if (result.status === 0 || result.status >= 502) {
    return fail(503, 'The database does not answer. Try again in a moment.', databaseError(result));
  }
  throw databaseError(result);
}

const findRow = async (config: ServerConfig, userId: string, provider: ProviderId) =>
  rowsOf(await createScopedServiceClient(config, userId).select('user_secrets').eq('provider', provider))[0];

function toStatus(config: ServerConfig, userId: string, provider: ProviderId, row: SecretRow | undefined): KeyStatus {
  const configured = Boolean(row && openSecret(config.vaultMasterKey, { userId, provider }, row) !== null);
  return {
    provider,
    configured,
    unreadable: Boolean(row) && !configured,
    keyHint: row?.key_hint ?? null,
    defaultModel: row?.default_model ?? null,
    isActive: row?.is_active ?? false,
  };
}

export async function listKeys(config: ServerConfig, userId: string): Promise<KeyStatus[]> {
  const rows = rowsOf(await createScopedServiceClient(config, userId).select('user_secrets'));
  return ProviderIdSchema.options.map((provider) =>
    toStatus(config, userId, provider, rows.find((row) => row.provider === provider)),
  );
}

/** Replaces the key that was there. Model and active stay as they were. */
export async function saveKey(config: ServerConfig, userId: string, provider: ProviderId, key: string): Promise<KeyStatus> {
  const sealed = sealSecret(config.vaultMasterKey, { userId, provider }, key);
  const [row] = rowsOf(
    await createScopedServiceClient(config, userId).upsert(
      'user_secrets',
      { provider, ...sealed, key_hint: key.slice(-4) },
      'provider',
    ),
  );
  return toStatus(config, userId, provider, row);
}

/** Fine when it is gone already. */
export async function removeKey(config: ServerConfig, userId: string, provider: ProviderId): Promise<void> {
  const row = await findRow(config, userId, provider);
  try {
    if (row) await createScopedServiceClient(config, userId).delete('user_secrets', row.id);
  } catch (error) {
    if (!(error instanceof NotOwnedError)) throw error;
  }
}

/** The key itself, for a request to the provider. Never into an answer, an error or a log. */
export async function readKey(config: ServerConfig, userId: string, provider: ProviderId): Promise<string> {
  const row = await findRow(config, userId, provider);
  if (!row) {
    return fail(409, `There is no ${PROVIDER_NAMES[provider]} key yet. Save one in Settings.`);
  }
  return (
    openSecret(config.vaultMasterKey, { userId, provider }, row) ??
    fail(409, `The stored ${PROVIDER_NAMES[provider]} key cannot be opened any more. Enter it again in Settings.`)
  );
}
