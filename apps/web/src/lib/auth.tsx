import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Session, SupabaseClient, User } from '@supabase/supabase-js';
import type { AuthConfig } from '@subtext/shared';
import {
  authErrorMessage,
  createSupabaseAuthClient,
  isSmtpUnavailableError,
  loadAuthConfig,
  postRegisterAccount,
  type AuthEnvFallback,
} from './auth-config';
import {
  AuthContext,
  type AuthActionResult,
  type AuthContextValue,
  type PasswordResetResult,
} from './auth-context';

/**
 * With an expired token supabase-js refreshes before it signs out, which offline takes half a minute and keeps
 * the account on the device meanwhile. Removing the session first skips that.
 */
function forgetExpiringSession(client: SupabaseClient) {
  const { storageKey } = client.auth as unknown as { storageKey?: string };
  const stored = storageKey ? window.localStorage.getItem(storageKey) : null;
  // 90s: the margin in which supabase-js already counts a token as expired.
  if (stored && (JSON.parse(stored) as { expires_at?: number }).expires_at! * 1000 < Date.now() + 90_000) {
    window.localStorage.removeItem(storageKey!);
  }
}

export interface AuthProviderProps {
  children: ReactNode;
  fetchImpl?: typeof fetch;
  envFallback?: AuthEnvFallback;
  createClientImpl?: (config: AuthConfig) => SupabaseClient | Promise<SupabaseClient>;
}

export function AuthProvider({
  children,
  fetchImpl,
  envFallback,
  createClientImpl = createSupabaseAuthClient,
}: AuthProviderProps) {
  const [config, setConfig] = useState<AuthConfig | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);

  const clientRef = useRef<SupabaseClient | null>(null);

  useEffect(() => {
    let cancelled = false;
    let unsubscribe: (() => void) | null = null;
    clientRef.current = null;

    async function bootstrap() {
      const result = await loadAuthConfig(fetchImpl, envFallback);
      if (cancelled) {
        return;
      }

      if (!result.config) {
        setConfig(null);
        setSession(null);
        setUser(null);
        setError(result.error ?? 'Could not load authentication settings.');
        setLoading(false);
        return;
      }

      setConfig(result.config);

      try {
        const client = await createClientImpl(result.config);
        if (cancelled) {
          return;
        }
        clientRef.current = client;

        const {
          data: { session: initialSession },
          error: sessionError,
        } = await client.auth.getSession();

        if (cancelled) {
          return;
        }

        if (sessionError) {
          setSession(null);
          setUser(null);
        } else {
          setSession(initialSession);
          setUser(initialSession?.user ?? null);
        }

        const { data: listener } = client.auth.onAuthStateChange((_event, nextSession) => {
          setSession(nextSession);
          setUser(nextSession?.user ?? null);
        });

        unsubscribe = () => {
          listener.subscription.unsubscribe();
        };
      } catch {
        if (!cancelled) {
          setError(
            'Could not initialize authentication client. Verify Supabase configuration and retry.',
          );
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    void bootstrap();

    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [createClientImpl, envFallback, fetchImpl, retryNonce]);

  const retryConfig = useCallback(async () => {
    setLoading(true);
    setError(null);
    setRetryNonce((current) => current + 1);
  }, []);

  const signIn = useCallback(async (email: string, password: string): Promise<AuthActionResult> => {
    const client = clientRef.current;
    if (!client) {
      return {
        ok: false,
        error: 'Authentication is unavailable right now. Retry loading server settings.',
      };
    }

    const { data, error: authError } = await client.auth.signInWithPassword({
      email: email.trim(),
      password,
    });

    if (authError) {
      return { ok: false, error: authErrorMessage(authError) };
    }

    setSession(data.session);
    setUser(data.user ?? data.session?.user ?? null);
    return { ok: true };
  }, []);

  const register = useCallback(
    async (email: string, password: string, inviteCode?: string): Promise<AuthActionResult> => {
      const created = await postRegisterAccount({ email, password, inviteCode }, fetchImpl);
      if (!created.ok) {
        return { ok: false, error: created.error ?? 'Could not create account.' };
      }

      return signIn(email, password);
    },
    [fetchImpl, signIn],
  );

  const requestPasswordReset = useCallback(async (email: string): Promise<PasswordResetResult> => {
    const client = clientRef.current;
    if (!client) {
      return {
        ok: false,
        error: 'Authentication is unavailable right now. Retry loading server settings.',
      };
    }

    const redirectTo = `${window.location.origin}/login`;
    const { error: resetError } = await client.auth.resetPasswordForEmail(email.trim(), {
      redirectTo,
    });

    if (resetError) {
      if (isSmtpUnavailableError(resetError.message)) {
        return {
          ok: true,
          smtpFallback: true,
          message:
            'Email delivery is disabled on this self-hosted instance. Ask your instance admin to reset your password in Supabase Auth.',
        };
      }
      return { ok: false, error: authErrorMessage(resetError) };
    }

    return {
      ok: true,
      smtpFallback: false,
      message: 'If an account matches that address, a password reset link is on its way.',
    };
  }, []);

  const signOut = useCallback(async () => {
    const client = clientRef.current;
    if (client) {
      forgetExpiringSession(client);
      // `local`: this device only, and the stored session goes before the server is asked.
      await client.auth.signOut({ scope: 'local' });
    }
    setSession(null);
    setUser(null);
  }, []);

  const changePassword = useCallback(async (password: string): Promise<AuthActionResult> => {
    const client = clientRef.current;
    if (!client) {
      return {
        ok: false,
        error: 'Authentication is unavailable right now. Retry loading server settings.',
      };
    }

    const { error: updateError } = await client.auth.updateUser({ password });
    if (!updateError) {
      return { ok: true };
    }
    return { ok: false, error: authErrorMessage(updateError) };
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      session,
      user,
      config,
      loading,
      error,
      retryConfig,
      signIn,
      register,
      requestPasswordReset,
      signOut,
      changePassword,
    }),
    [
      changePassword,
      config,
      error,
      loading,
      register,
      requestPasswordReset,
      retryConfig,
      session,
      signIn,
      signOut,
      user,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
