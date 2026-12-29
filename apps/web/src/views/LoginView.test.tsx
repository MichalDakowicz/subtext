import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { Session, SupabaseClient, User } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthConfig } from '@subtext/shared';
import { AuthProvider } from '../lib/auth';
import { LoginView } from './LoginView';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

interface MockSupabaseControls {
  client: SupabaseClient;
  signInWithPassword: ReturnType<typeof vi.fn>;
  resetPasswordForEmail: ReturnType<typeof vi.fn>;
}

function createMockSupabase(): MockSupabaseControls {
  const signInWithPassword = vi.fn().mockResolvedValue({
    data: {
      session: { access_token: 'tok', user: { id: 'u1', email: 'viewer@example.com' } as User } as Session,
      user: { id: 'u1', email: 'viewer@example.com' } as User,
    },
    error: null,
  });

  const resetPasswordForEmail = vi.fn().mockResolvedValue({ data: {}, error: null });

  const client = {
    auth: {
      getSession: vi.fn().mockResolvedValue({ data: { session: null }, error: null }),
      onAuthStateChange: vi.fn().mockReturnValue({
        data: { subscription: { unsubscribe: vi.fn() } },
      }),
      signInWithPassword,
      resetPasswordForEmail,
      signOut: vi.fn().mockResolvedValue({ error: null }),
    },
  } as unknown as SupabaseClient;

  return { client, signInWithPassword, resetPasswordForEmail };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function setInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

describe('LoginView (S1)', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  async function renderLogin(
    fetchImpl: typeof fetch,
    mockSupabase: MockSupabaseControls = createMockSupabase(),
  ) {
    await act(async () => {
      root.render(
        <AuthProvider
          fetchImpl={fetchImpl}
          envFallback={{}}
          createClientImpl={(_cfg: AuthConfig) => mockSupabase.client}
        >
          <LoginView />
        </AuthProvider>,
      );
    });
    return mockSupabase;
  }

  it('hides the Create account tab when registrationMode is closed', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse({
        registrationMode: 'closed',
        supabaseUrl: 'https://subtext-api.example.com',
        supabaseAnonKey: 'anon-123',
      }),
    );

    await renderLogin(fetchMock);

    expect(container.textContent).not.toContain('Create account');
    expect(container.querySelector('input[name="email"]')).not.toBeNull();
    expect(container.querySelector('input[name="password"]')).not.toBeNull();
    expect(container.querySelector('input[name="inviteCode"]')).toBeNull();
  });

  it('shows Invite code in Create account mode when registrationMode is invite and auto signs in after 201', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/auth/config') {
        return jsonResponse({
          registrationMode: 'invite',
          supabaseUrl: 'https://subtext-api.example.com',
          supabaseAnonKey: 'anon-123',
        });
      }
      return jsonResponse({ ok: true }, 201);
    });

    const mockSupabase = await renderLogin(fetchMock);
    const tabs = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
    const signUpTab = tabs.find((btn) => btn.textContent?.includes('Create account'));
    expect(signUpTab).toBeDefined();

    await act(async () => {
      signUpTab?.click();
    });

    const emailInput = container.querySelector<HTMLInputElement>('input[name="email"]');
    const passwordInput = container.querySelector<HTMLInputElement>('input[name="password"]');
    const inviteInput = container.querySelector<HTMLInputElement>('input[name="inviteCode"]');
    expect(inviteInput).not.toBeNull();

    await act(async () => {
      setInputValue(emailInput!, 'viewer@example.com');
      setInputValue(passwordInput!, 'strong-pass-123');
      setInputValue(inviteInput!, 'INVITE-42');
    });

    const form = container.querySelector<HTMLFormElement>('form');
    await act(async () => {
      form?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/auth/register',
      expect.objectContaining({ method: 'POST' }),
    );
    expect(mockSupabase.signInWithPassword).toHaveBeenCalledWith({
      email: 'viewer@example.com',
      password: 'strong-pass-123',
    });
  });

  it('shows Create account without Invite code when registrationMode is open', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse({
        registrationMode: 'open',
        supabaseUrl: 'https://subtext-api.example.com',
        supabaseAnonKey: 'anon-123',
      }),
    );

    await renderLogin(fetchMock);
    const tabs = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
    const signUpTab = tabs.find((btn) => btn.textContent?.includes('Create account'));

    await act(async () => {
      signUpTab?.click();
    });

    expect(container.querySelector('input[name="inviteCode"]')).toBeNull();
  });

  it('renders a retryable error when /api/auth/config is unreachable and recovers on retry', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(
        jsonResponse({
          registrationMode: 'invite',
          supabaseUrl: 'https://subtext-api.example.com',
          supabaseAnonKey: 'anon-123',
        }),
      );

    await renderLogin(fetchMock);

    const alert = container.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain('Could not reach the Subtext server');

    const retryBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find(
      (btn) => btn.textContent?.includes('Retry connection'),
    );
    expect(retryBtn).toBeDefined();

    await act(async () => {
      retryBtn?.click();
    });

    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(container.querySelector('input[name="email"]')).not.toBeNull();
  });

  it('keeps the email value intact when sign-in fails with invalid credentials', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse({
        registrationMode: 'closed',
        supabaseUrl: 'https://subtext-api.example.com',
        supabaseAnonKey: 'anon-123',
      }),
    );
    const mockSupabase = createMockSupabase();
    mockSupabase.signInWithPassword.mockResolvedValueOnce({
      data: { session: null, user: null },
      error: { name: 'AuthApiError', status: 400, message: 'Invalid login credentials' },
    });

    await renderLogin(fetchMock, mockSupabase);

    const emailInput = container.querySelector<HTMLInputElement>('input[name="email"]')!;
    const passwordInput = container.querySelector<HTMLInputElement>('input[name="password"]')!;

    await act(async () => {
      setInputValue(emailInput, 'keep-me@example.com');
      setInputValue(passwordInput, 'wrong-pass');
    });

    const form = container.querySelector<HTMLFormElement>('form')!;
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });

    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      'Invalid login credentials',
    );
    expect(emailInput.value).toBe('keep-me@example.com');
  });

  it('opens Forgot password inline form and shows SMTP fallback note when email delivery is disabled', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse({
        registrationMode: 'closed',
        supabaseUrl: 'https://subtext-api.example.com',
        supabaseAnonKey: 'anon-123',
      }),
    );
    const mockSupabase = createMockSupabase();
    mockSupabase.resetPasswordForEmail.mockResolvedValueOnce({
      data: {},
      error: { message: 'Error sending recovery email via SMTP' },
    });

    await renderLogin(fetchMock, mockSupabase);

    const forgotBtn = Array.from(container.querySelectorAll<HTMLButtonElement>('button')).find(
      (btn) => btn.textContent?.includes('Forgot password?'),
    );
    expect(forgotBtn).toBeDefined();

    await act(async () => {
      forgotBtn?.click();
    });

    const emailInput = container.querySelector<HTMLInputElement>('input[name="email"]')!;
    await act(async () => {
      setInputValue(emailInput, 'viewer@example.com');
    });

    const form = container.querySelector<HTMLFormElement>('form')!;
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });

    expect(container.querySelector('[role="status"]')?.textContent).toContain(
      'Ask your instance admin to reset your password',
    );
  });
});
