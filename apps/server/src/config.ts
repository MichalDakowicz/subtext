import { fileURLToPath } from 'node:url';
import { RegistrationModeSchema } from '@subtext/shared';
import { z } from 'zod';

// Registration attempts are limited per address, but an attacker can have many addresses. The length is what stops guessing.
const MIN_INVITE_CODE = 16;

const optionalUrl = z.url({ protocol: /^https?$/ }).default('');

const EnvSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65_535).default(8080),
  DEPLOY_COMMIT: z.string().default('dev'),
  PUBLIC_HOST: z.hostname().or(z.literal('')).default(''),
  SUPABASE_URL: optionalUrl,
  SUPABASE_PUBLIC_URL: optionalUrl,
  SUPABASE_ANON_KEY: z.string().default(''),
  SUPABASE_SERVICE_ROLE_KEY: z.string().default(''),
  VAULT_MASTER_KEY: z.string().regex(/^[0-9a-f]{64}$/i),
  REGISTRATION_MODE: RegistrationModeSchema.default('invite'),
  INVITE_CODE: z.string().default(''),
  // The same path from src/ and from dist/.
  WEB_DIST_DIR: z.string().default(fileURLToPath(new URL('../../web/dist', import.meta.url))),
});

export interface ServerConfig {
  readonly port: number;
  readonly deployCommit: string;
  /** Name under which clients reach `/mcp`. Without it only localhost does. */
  readonly publicHost: string;
  /** Address the server itself uses. */
  readonly supabaseUrl: string;
  /** Address the browser uses. */
  readonly supabasePublicUrl: string;
  readonly supabaseAnonKey: string;
  readonly supabaseServiceRoleKey: string;
  /** 32 bytes. Encrypts the keys users store. */
  readonly vaultMasterKey: Buffer;
  readonly registrationMode: z.infer<typeof RegistrationModeSchema>;
  readonly inviteCode: string;
  readonly webDistDir: string;
}

/** Throws on a malformed value, a missing master key or a guessable invite code, so that the deploy stops and the version before stays live. */
export function loadConfig(env: Readonly<Record<string, string | undefined>> = process.env): ServerConfig {
  const filled = Object.fromEntries(
    Object.keys(EnvSchema.shape).map((name) => [name, env[name]?.trim() || undefined]),
  );
  const parsed = EnvSchema.safeParse(filled);
  if (!parsed.success) {
    // Names only: the values can be secrets.
    const names = parsed.error.issues.map((issue) => issue.path.join('.'));
    throw new Error(`Invalid environment: ${names.join(', ')}`);
  }
  const values = parsed.data;
  if (values.REGISTRATION_MODE === 'invite' && values.INVITE_CODE.length < MIN_INVITE_CODE) {
    throw new Error(
      `Invalid environment: INVITE_CODE needs at least ${MIN_INVITE_CODE} characters while REGISTRATION_MODE is invite. Set a longer code, or REGISTRATION_MODE=closed.`,
    );
  }
  return {
    port: values.PORT,
    deployCommit: values.DEPLOY_COMMIT,
    publicHost: values.PUBLIC_HOST,
    supabaseUrl: values.SUPABASE_URL,
    supabasePublicUrl: values.SUPABASE_PUBLIC_URL || values.SUPABASE_URL,
    supabaseAnonKey: values.SUPABASE_ANON_KEY,
    supabaseServiceRoleKey: values.SUPABASE_SERVICE_ROLE_KEY,
    vaultMasterKey: Buffer.from(values.VAULT_MASTER_KEY, 'hex'),
    registrationMode: values.REGISTRATION_MODE,
    inviteCode: values.INVITE_CODE,
    webDistDir: values.WEB_DIST_DIR,
  };
}

export function isSupabaseConfigured(config: ServerConfig): boolean {
  return Boolean(config.supabaseUrl && config.supabaseAnonKey && config.supabaseServiceRoleKey);
}
