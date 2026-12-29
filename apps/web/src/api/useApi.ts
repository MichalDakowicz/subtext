import { useMemo } from 'react';
import { useAuth } from '../lib/auth-context';
import { createApi } from './client';

/** A refreshed token makes a new client, and the screens load again in place. */
export function useApi() {
  const { session, signOut } = useAuth();
  const token = session?.access_token;
  return useMemo(
    () => createApi({ getToken: () => token, onUnauthorized: () => void signOut() }),
    [token, signOut],
  );
}
