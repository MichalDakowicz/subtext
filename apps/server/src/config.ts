import { fileURLToPath } from 'node:url';
import { RegistrationModeSchema } from '@subtext/shared';
import { z } from 'zod';

const optionalUrl = z.url({ protocol: /^https?$/ }).default('');

const EnvSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65_535).default(8080),
  DEPLOY_COMMIT: z.string().default('dev'),
  SUPABASE_URL: optionalUrl,
  SUPABASE_PUBLIC_URL: optionalUrl,
  SUPABASE_ANON_KEY: z.string().default(''),
  SUPABASE_SERVICE_ROLE_KEY: z.string().default(''),
  REGISTRATION_MODE: RegistrationModeSchema.default('invite'),
  INVITE_CODE: z.string().default(''),
  // The same path from src/ and from dist/.
  WEB_DIST_DIR: z.string().default(fileURLToPath(new URL('../../web/dist', import.meta.url))),
});

export interface ServerConfig {
  readonly port: number;
  readonly deployCommit: string;
  /** Address the server itself uses. */
  readonly supabaseUrl: string;
  /** Address the browser uses. */
  readonly supabasePublicUrl: string;
  readonly supabaseAnonKey: string;
  readonly supabaseServiceRoleKey: string;
  readonly registrationMode: z.infer<typeof RegistrationModeSchema>;
  readonly inviteCode: string;
  readonly webDistDir: string;
}

/** Throws on a malformed value, so that a typo in REGISTRATION_MODE stops the deploy instead of opening registration. */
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
  return {
    port: values.PORT,
    deployCommit: values.DEPLOY_COMMIT,
    supabaseUrl: values.SUPABASE_URL,
    supabasePublicUrl: values.SUPABASE_PUBLIC_URL || values.SUPABASE_URL,
    supabaseAnonKey: values.SUPABASE_ANON_KEY,
    supabaseServiceRoleKey: values.SUPABASE_SERVICE_ROLE_KEY,
    registrationMode: values.REGISTRATION_MODE,
    inviteCode: values.INVITE_CODE,
    webDistDir: values.WEB_DIST_DIR,
  };
}

export function isSupabaseConfigured(config: ServerConfig): boolean {
  return Boolean(config.supabaseUrl && config.supabaseAnonKey && config.supabaseServiceRoleKey);
}
