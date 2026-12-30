import type { SupabaseClient } from '@supabase/supabase-js';
import { AuthConfigSchema, RegistrationModeSchema, type AuthConfig } from '@subtext/shared';
import { loadPart } from './load-part';

export const UNREACHABLE = 'Could not reach Subtext. Check your connection and try again.';

/** Supabase's own words only where they are meant for the person typing; never a network or server internal. */
export function authErrorMessage(error: { name: string; message: string; status?: number }): string {
  if (error.name === 'AuthRetryableFetchError') {
    return UNREACHABLE;
  }
  const isForPeople =
    error.name === 'AuthWeakPasswordError' || (error.name === 'AuthApiError' && (error.status ?? 500) < 500);
  return isForPeople ? error.message : 'Something went wrong. Try again.';
}

export interface AuthEnvFallback {
  supabaseUrl?: string;
  supabaseAnonKey?: string;
  registrationMode?: string;
}

export interface LoadAuthConfigResult {
  config: AuthConfig | null;
  error: string | null;
}

export interface RegisterRequest {
  email: string;
  password: string;
  inviteCode?: string;
}

export interface RegisterApiResult {
  ok: boolean;
  error?: string;
}

function getDefaultEnvFallback(): AuthEnvFallback {
  return {
    supabaseUrl: import.meta.env.VITE_SUPABASE_URL,
    supabaseAnonKey: import.meta.env.VITE_SUPABASE_ANON_KEY,
    registrationMode: import.meta.env.VITE_REGISTRATION_MODE,
  };
}

function buildFallbackConfig(env: AuthEnvFallback): AuthConfig | null {
  const url = env.supabaseUrl?.trim() ?? '';
  const anonKey = env.supabaseAnonKey?.trim() ?? '';
  if (!url || !anonKey) {
    return null;
  }
  const parsedMode = RegistrationModeSchema.safeParse(env.registrationMode);
  return {
    registrationMode: parsedMode.success ? parsedMode.data : 'invite',
    supabaseUrl: url,
    supabaseAnonKey: anonKey,
  };
}

export async function loadAuthConfig(
  fetchImpl: typeof fetch = fetch,
  envFallback: AuthEnvFallback = getDefaultEnvFallback(),
): Promise<LoadAuthConfigResult> {
  try {
    const response = await fetchImpl('/api/auth/config', {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });

    if (response.ok) {
      const payload: unknown = await response.json();
      const parsed = AuthConfigSchema.safeParse(payload);
      if (!parsed.success) {
        return {
          config: null,
          error: 'Received an invalid authentication configuration from the server.',
        };
      }

      const supabaseUrl = parsed.data.supabaseUrl.trim() || envFallback.supabaseUrl?.trim() || '';
      const supabaseAnonKey =
        parsed.data.supabaseAnonKey.trim() || envFallback.supabaseAnonKey?.trim() || '';

      if (!supabaseUrl || !supabaseAnonKey) {
        return {
          config: null,
          error:
            'Authentication is not configured on this server yet. Check Supabase environment variables and retry.',
        };
      }

      return {
        config: {
          registrationMode: parsed.data.registrationMode,
          supabaseUrl,
          supabaseAnonKey,
        },
        error: null,
      };
    }

    const fallback = buildFallbackConfig(envFallback);
    if (fallback) {
      return { config: fallback, error: null };
    }

    return {
      config: null,
      error: `Authentication service returned HTTP ${response.status}. Retry when the server is reachable.`,
    };
  } catch {
    const fallback = buildFallbackConfig(envFallback);
    if (fallback) {
      return { config: fallback, error: null };
    }

    return {
      config: null,
      error: 'Could not reach the Subtext server to load authentication settings. Check your connection and retry.',
    };
  }
}

export async function createSupabaseAuthClient(config: AuthConfig): Promise<SupabaseClient> {
  const { createClient } = await loadPart('sign-in', () => import('@supabase/supabase-js'));
  return createClient(config.supabaseUrl, config.supabaseAnonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
  });
}

export async function postRegisterAccount(
  input: RegisterRequest,
  fetchImpl: typeof fetch = fetch,
): Promise<RegisterApiResult> {
  try {
    const body: Record<string, string> = {
      email: input.email.trim(),
      password: input.password,
    };
    if (input.inviteCode !== undefined && input.inviteCode.trim().length > 0) {
      body.inviteCode = input.inviteCode.trim();
    }

    const response = await fetchImpl('/api/auth/register', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(body),
    });

    if (response.ok) {
      return { ok: true };
    }

    let message = `Could not create account (HTTP ${response.status}).`;
    try {
      const payload = (await response.json()) as { error?: unknown; message?: unknown };
      if (typeof payload.error === 'string' && payload.error.trim().length > 0) {
        message = payload.error;
      } else if (typeof payload.message === 'string' && payload.message.trim().length > 0) {
        message = payload.message;
      }
    } catch {
      // Keep default status message when body is not JSON
    }

    return { ok: false, error: message };
  } catch {
    return { ok: false, error: UNREACHABLE };
  }
}

export function isSmtpUnavailableError(message: string): boolean {
  const lower = message.toLowerCase();
  return (
    lower.includes('smtp') ||
    lower.includes('error sending') ||
    lower.includes('mail') ||
    lower.includes('email provider') ||
    lower.includes('not enabled')
  );
}
