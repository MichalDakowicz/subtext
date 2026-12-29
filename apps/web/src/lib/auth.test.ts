import { describe, expect, it, vi } from 'vitest';
import { authErrorMessage, loadAuthConfig, postRegisterAccount, UNREACHABLE } from './auth-config';
import { buildLoginRedirect, getNextParam, matchSpaceRoute, sanitizeNextPath } from './router-context';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('loadAuthConfig', () => {
  it('parses runtime /api/auth/config cleanly for invite, open, and closed modes', async () => {
    for (const registrationMode of ['closed', 'invite', 'open'] as const) {
      const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
        jsonResponse({
          registrationMode,
          supabaseUrl: 'https://subtext-api.example.com',
          supabaseAnonKey: 'anon-key-123',
        }),
      );

      const result = await loadAuthConfig(fetchMock, {});
      expect(result.error).toBeNull();
      expect(result.config).toEqual({
        registrationMode,
        supabaseUrl: 'https://subtext-api.example.com',
        supabaseAnonKey: 'anon-key-123',
      });
    }
  });

  it('returns a retryable error instead of crashing when /api/auth/config is unreachable', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockRejectedValue(new TypeError('Failed to fetch'));

    const result = await loadAuthConfig(fetchMock, {});
    expect(result.config).toBeNull();
    expect(result.error).toContain('Could not reach the Subtext server');
  });

  it('falls back to optional VITE env values when server is unreachable in local dev', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockRejectedValue(new TypeError('Failed to fetch'));

    const result = await loadAuthConfig(fetchMock, {
      supabaseUrl: 'http://localhost:54321',
      supabaseAnonKey: 'local-anon-key',
      registrationMode: 'open',
    });

    expect(result.error).toBeNull();
    expect(result.config).toEqual({
      registrationMode: 'open',
      supabaseUrl: 'http://localhost:54321',
      supabaseAnonKey: 'local-anon-key',
    });
  });

  it('returns an actionable error when runtime config has empty Supabase values', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse({
        registrationMode: 'invite',
        supabaseUrl: '',
        supabaseAnonKey: '',
      }),
    );

    const result = await loadAuthConfig(fetchMock, {});
    expect(result.config).toBeNull();
    expect(result.error).toContain('not configured');
  });
});

describe('postRegisterAccount', () => {
  it('sends email, password, and inviteCode to POST /api/auth/register', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({ ok: true }, 201));

    const result = await postRegisterAccount(
      { email: ' viewer@example.com ', password: 'secret-password', inviteCode: ' LUMON-01 ' },
      fetchMock,
    );

    expect(result).toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/auth/register',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          email: 'viewer@example.com',
          password: 'secret-password',
          inviteCode: 'LUMON-01',
        }),
      }),
    );
  });

  it('returns server error message when invite code is rejected', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(jsonResponse({ error: 'Invalid invite code' }, 403));

    const result = await postRegisterAccount(
      { email: 'viewer@example.com', password: 'secret-password', inviteCode: 'BAD' },
      fetchMock,
    );

    expect(result).toEqual({ ok: false, error: 'Invalid invite code' });
  });
});

describe('authErrorMessage', () => {
  it('shows no network or server internals, and keeps what is meant for the person typing', () => {
    const of = (name: string, message: string, status?: number) => authErrorMessage({ name, message, status });

    expect(of('AuthRetryableFetchError', 'Failed to fetch', 0)).toBe(UNREACHABLE);
    expect(of('AuthApiError', 'Database error querying schema', 500)).toBe('Something went wrong. Try again.');
    expect(of('AuthUnknownError', 'Unexpected token < in JSON')).toBe('Something went wrong. Try again.');
    expect(of('AuthApiError', 'Invalid login credentials', 400)).toBe('Invalid login credentials');
  });
});

describe('router helpers', () => {
  it('sanitizes next redirect paths and blocks external URLs', () => {
    expect(sanitizeNextPath('/spaces/abc?tab=cast')).toBe('/spaces/abc?tab=cast');
    expect(sanitizeNextPath('https://evil.example/phish')).toBe('/');
    expect(sanitizeNextPath('//evil.example')).toBe('/');
    expect(sanitizeNextPath('/login')).toBe('/');
    expect(getNextParam('?next=%2Fsettings')).toBe('/settings');
    expect(buildLoginRedirect('/spaces/abc', '?mode=debrief')).toBe(
      '/login?next=%2Fspaces%2Fabc%3Fmode%3Ddebrief',
    );
    expect(matchSpaceRoute('/spaces/s1/cast')).toEqual({ spaceId: 's1', subview: 'cast' });
  });
});
