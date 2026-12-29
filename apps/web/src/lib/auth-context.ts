import { createContext, useContext } from 'react';
import type { Session, User } from '@supabase/supabase-js';
import type { AuthConfig } from '@subtext/shared';

export interface AuthActionResult {
  ok: boolean;
  error?: string;
}

export interface PasswordResetResult {
  ok: boolean;
  message?: string;
  smtpFallback?: boolean;
  error?: string;
}

export interface AuthContextValue {
  session: Session | null;
  user: User | null;
  config: AuthConfig | null;
  loading: boolean;
  error: string | null;
  retryConfig: () => Promise<void>;
  signIn: (email: string, password: string) => Promise<AuthActionResult>;
  register: (email: string, password: string, inviteCode?: string) => Promise<AuthActionResult>;
  requestPasswordReset: (email: string) => Promise<PasswordResetResult>;
  signOut: () => Promise<void>;
  changePassword: (password: string) => Promise<AuthActionResult>;
}

export const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return value;
}
