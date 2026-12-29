import {
  AiProviderIdSchema,
  KEY_AS_MODEL,
  ProviderIdSchema,
  recommendedModel,
  type AiProviderId,
  type KeyStatus,
  type ProviderId,
  type UpdateAiKeyRequest,
} from '@subtext/shared';
import type { ServerConfig } from '../config.js';
import { fail } from '../http.js';
import type { AiAccess } from '../services/ai/provider.js';
import { openSecret, sealSecret, type SealedSecret } from '../services/vault.js';
import { databaseError } from './clients.js';
import { createScopedServiceClient, NotOwnedError } from './scoped-client.js';

// `user_secrets` is closed to signed-in users, only the service role reaches it.
// Decrypted keys leave this file through readKey and readAiAccess alone.

export const PROVIDER_NAMES: Record<ProviderId, string> = {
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
  updated_at: string;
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

const allRows = async (config: ServerConfig, userId: string) =>
  rowsOf(await createScopedServiceClient(config, userId).select('user_secrets'));

const findRow = async (config: ServerConfig, userId: string, provider: ProviderId) =>
  rowsOf(await createScopedServiceClient(config, userId).select('user_secrets').eq('provider', provider))[0];

const noKey = (provider: ProviderId) =>
  fail(409, `There is no ${PROVIDER_NAMES[provider]} key yet. Save one in Settings.`);

/**
 * The AI key that is used. The database does not keep `is_active` to one row, so everybody who asks goes through here
 * and gets the same one: the newest flag, or the first provider when a half-done change left no flag.
 */
function defaultRow(rows: readonly SecretRow[]): SecretRow | undefined {
  const ai = AiProviderIdSchema.options.flatMap((provider) => rows.find((row) => row.provider === provider) ?? []);
  const flagged = ai.filter((row) => row.is_active);
  return flagged.length > 0 ? flagged.reduce((a, b) => (b.updated_at > a.updated_at ? b : a)) : ai[0];
}

function toStatuses(config: ServerConfig, userId: string, rows: readonly SecretRow[]): KeyStatus[] {
  const active = defaultRow(rows);
  return ProviderIdSchema.options.map((provider) => {
    const row = rows.find((candidate) => candidate.provider === provider);
    const configured = Boolean(row && openSecret(config.vaultMasterKey, { userId, provider }, row) !== null);
    return {
      provider,
      configured,
      unreadable: Boolean(row) && !configured,
      keyHint: row?.key_hint ?? null,
      defaultModel: row?.default_model ?? null,
      isActive: row !== undefined && row === active,
    };
  });
}

export async function listKeys(config: ServerConfig, userId: string): Promise<KeyStatus[]> {
  return toStatuses(config, userId, await allRows(config, userId));
}

/**
 * Flag first, then clear only the flags that are older. Two at once end with the later one, and at no moment is there none.
 * Fails with NotOwnedError when the row is gone.
 */
async function makeDefault(config: ServerConfig, userId: string, id: string): Promise<void> {
  const client = createScopedServiceClient(config, userId);
  const { updated_at: since } = await client.update('user_secrets', id, { is_active: true });
  rowsOf(
    await client
      .updateAll('user_secrets', { is_active: false })
      .eq('is_active', true)
      .neq('id', id)
      .lt('updated_at', since)
      .select(),
  );
}

/** Takes the flag of these rows, except of one that was changed since it was read: that can be the user's new choice. */
async function clearFlags(config: ServerConfig, userId: string, rows: readonly SecretRow[]): Promise<void> {
  const client = createScopedServiceClient(config, userId);
  for (const { id, updated_at } of rows.filter((row) => row.is_active)) {
    rowsOf(await client.updateAll('user_secrets', { is_active: false }).eq('id', id).eq('updated_at', updated_at).select());
  }
}

/**
 * For every write that is no choice of a default. Each write makes its row the newest, and with two flags the newest
 * counts, so the default is worked out before and kept after. Only a choice made meanwhile wins over it.
 * `write` gets the rows as they were.
 */
async function keepDefault(
  config: ServerConfig,
  userId: string,
  write: (rows: readonly SecretRow[]) => Promise<unknown>,
): Promise<KeyStatus[]> {
  const before = await allRows(config, userId);
  const kept = defaultRow(before);
  // Left over from a choice that did not get to its end.
  await clearFlags(config, userId, before.filter((row) => row !== kept));
  await write(before);

  const after = await allRows(config, userId);
  const chosen = defaultRow(after.filter((row) => row.is_active && row.id !== kept?.id));
  // The first key becomes the default, and another one takes over from a removed one.
  const next = chosen ?? after.find((row) => row.id === kept?.id) ?? defaultRow(after);
  await clearFlags(config, userId, after.filter((row) => row !== next));
  if (next && !next.is_active) {
    try {
      await makeDefault(config, userId, next.id);
    } catch (error) {
      // Removed by another request meanwhile, which settles it too.
      if (!(error instanceof NotOwnedError)) throw error;
    }
  }
  return listKeys(config, userId);
}

const statusOf = (statuses: readonly KeyStatus[], provider: ProviderId) =>
  statuses.find((status) => status.provider === provider)!;

/** Replaces the key that was there. Without `model` that one stays as it was. */
export async function saveKey(
  config: ServerConfig,
  userId: string,
  provider: ProviderId,
  key: string,
  model?: string,
): Promise<KeyStatus> {
  const sealed = sealSecret(config.vaultMasterKey, { userId, provider }, key);
  const row = { provider, ...sealed, key_hint: key.slice(-4), ...(model ? { default_model: model } : {}) };
  const statuses = await keepDefault(config, userId, async () =>
    rowsOf(await createScopedServiceClient(config, userId).upsert('user_secrets', row, 'provider')),
  );
  return statusOf(statuses, provider);
}

/** Changes the model, or makes this the provider that is asked. */
export async function updateAiKey(
  config: ServerConfig,
  userId: string,
  provider: AiProviderId,
  { model }: UpdateAiKeyRequest,
): Promise<KeyStatus> {
  try {
    if (!model) {
      await makeDefault(config, userId, ((await findRow(config, userId, provider)) ?? noKey(provider)).id);
      return statusOf(await listKeys(config, userId), provider);
    }
    const statuses = await keepDefault(config, userId, async (rows) => {
      const row = rows.find((candidate) => candidate.provider === provider) ?? noKey(provider);
      if (model === openSecret(config.vaultMasterKey, { userId, provider }, row)) {
        return fail(400, KEY_AS_MODEL);
      }
      return createScopedServiceClient(config, userId).update('user_secrets', row.id, { default_model: model });
    });
    return statusOf(statuses, provider);
  } catch (error) {
    if (error instanceof NotOwnedError) return noKey(provider);
    throw error;
  }
}

/** Fine when it is gone already. */
export async function removeKey(config: ServerConfig, userId: string, provider: ProviderId): Promise<void> {
  await keepDefault(config, userId, async (rows) => {
    const row = rows.find((candidate) => candidate.provider === provider);
    try {
      if (row) await createScopedServiceClient(config, userId).delete('user_secrets', row.id);
    } catch (error) {
      if (!(error instanceof NotOwnedError)) throw error;
    }
  });
}

const open = (config: ServerConfig, userId: string, row: SecretRow): string =>
  openSecret(config.vaultMasterKey, { userId, provider: row.provider }, row) ??
  fail(409, `The stored ${PROVIDER_NAMES[row.provider]} key cannot be opened any more. Enter it again in Settings.`);

/** The key itself, for a request to the provider. Never into an answer, an error or a log. */
export async function readKey(config: ServerConfig, userId: string, provider: ProviderId): Promise<string> {
  return open(config, userId, (await findRow(config, userId, provider)) ?? noKey(provider));
}

/** Who to ask, with which key and model: this user's default provider, or the given one. Holds the key like readKey. */
export async function readAiAccess(config: ServerConfig, userId: string, provider?: AiProviderId): Promise<AiAccess> {
  const rows = await allRows(config, userId);
  const row = provider ? rows.find((candidate) => candidate.provider === provider) : defaultRow(rows);
  if (!row) {
    return provider ? noKey(provider) : fail(409, 'There is no AI key yet. Save one in Settings.');
  }
  const asked = row.provider as AiProviderId;
  return { provider: asked, key: open(config, userId, row), model: row.default_model ?? recommendedModel(asked) };
}
