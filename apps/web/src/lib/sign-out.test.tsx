import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider } from './auth';
import { createSupabaseAuthClient } from './auth-config';
import { useAuth, type AuthContextValue } from './auth-context';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const config = { registrationMode: 'closed' as const, supabaseUrl: 'http://supa.test', supabaseAnonKey: 'anon' };
const KEY = 'sb-supa-auth-token';
const inAnHour = () => Math.floor(Date.now() / 1000) + 3600;
const fetchConfig = async () => new Response(JSON.stringify(config));

/** One page load with the real supabase-js client on the real storage. */
async function load() {
  let auth!: AuthContextValue;
  function Probe() {
    auth = useAuth();
    return null;
  }
  const root = createRoot(document.createElement('div'));
  await act(async () => {
    root.render(
      <AuthProvider fetchImpl={fetchConfig} createClientImpl={createSupabaseAuthClient}>
        <Probe />
      </AuthProvider>,
    );
  });
  await vi.waitFor(() => expect(auth.loading).toBe(false));
  return { auth: () => auth, close: () => act(async () => root.unmount()) };
}

const store = (expiresAt: number) =>
  localStorage.setItem(
    KEY,
    JSON.stringify({ access_token: 'a.b.c', refresh_token: 'r', expires_at: expiresAt, user: { id: 'u1' } }),
  );

describe('sign-out', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  it.each([
    ['a valid token', inAnHour()],
    ['an expired token', 1],
  ])('without a network stays signed out after a reload, with %s', async (_name, expiresAt) => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    store(inAnHour());
    const page = await load();
    expect(page.auth().session).not.toBeNull();
    store(expiresAt); // the token may run out while the page is open

    await act(() => page.auth().signOut());
    await page.close();

    expect(localStorage.getItem(KEY)).toBeNull();
    const reloaded = await load();
    expect(reloaded.auth().session).toBeNull();
    await reloaded.close();
  });

  it('ends this device only, and takes a session the server already ended', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(JSON.stringify({ code: 'session_not_found' }), { status: 403 }));
    vi.stubGlobal('fetch', fetchMock);
    store(inAnHour());
    const page = await load();

    await act(() => page.auth().signOut());

    expect(String(fetchMock.mock.calls.at(-1)?.[0])).toBe('http://supa.test/auth/v1/logout?scope=local');
    expect(page.auth().session).toBeNull();
    await page.close();
  });
});
