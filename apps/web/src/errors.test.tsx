import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import { SculptedFrame } from './components/SculptedFrame';
import { AuthContext, type AuthContextValue } from './lib/auth-context';
import { loadPart, PartNotLoaded } from './lib/load-part';
import { useTitleSearch } from './views/library/title-search';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let setSignedIn: (signedIn: boolean) => void;
vi.mock('./lib/auth', () => ({
  AuthProvider: function TestAuth({ children }: { children: React.ReactNode }) {
    const [signedIn, set] = useState(true);
    setSignedIn = set;
    const value = {
      session: signedIn ? { access_token: 't', user: { id: 'u1' } } : null,
      loading: false,
      signOut: async () => set(false),
    } as unknown as AuthContextValue;
    return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
  },
}));
vi.mock('./views/LoginView', () => ({ LoginView: () => <p>Sign in here</p> }));
vi.mock('./views/SettingsView', () => ({
  SettingsView: () => {
    throw new Error('broken view');
  },
}));

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  sessionStorage.clear();
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const button = (name: string) =>
  [...container.querySelectorAll('button')].find(
    (item) => item.textContent?.trim() === name || item.getAttribute('aria-label') === name,
  )!;

describe('a part that cannot be loaded', () => {
  const gone = () => Promise.reject(new TypeError('Failed to fetch dynamically imported module'));
  const online = () => vi.stubGlobal('fetch', async () => Response.json({ commit: 'new' }));

  it('reloads once, and shows the error instead of reloading again', async () => {
    online();
    const reload = vi.fn();
    void loadPart('space', gone, reload);
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce());

    // Another part that loads after the reload, as sign-in does on every start.
    await loadPart('sign-in', async () => 'part', reload);
    await expect(loadPart('space', gone, reload)).rejects.toBeInstanceOf(PartNotLoaded);
    expect(reload).toHaveBeenCalledOnce();

    // Loaded again, so the next deploy gets its reload.
    await loadPart('space', async () => 'part', reload);
    void loadPart('space', gone, reload);
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(2));
  });

  it.each([
    ['somebody has typed into a form', online, '<form><input value="half a title"></form>'],
    ['the server does not answer', () => vi.stubGlobal('fetch', () => Promise.reject(new TypeError())), ''],
  ])('does not reload while %s', async (_case, network, page) => {
    network();
    container.innerHTML = page;
    const reload = vi.fn();

    await expect(loadPart('space', gone, reload)).rejects.toBeInstanceOf(PartNotLoaded);

    expect(reload).not.toHaveBeenCalled();
    container.innerHTML = '';
  });
});

describe('a view that throws', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal('fetch', async (path: string) =>
      Response.json(path === '/api/spaces' ? { spaces: [] } : { keys: [] }),
    );
  });

  it('keeps the rail, and the rail leads out of the error', async () => {
    window.history.replaceState(null, '', '/settings');
    await act(async () => root.render(<App />));
    expect(container.textContent).toContain('This page could not be shown.');

    await act(async () => button('Spaces').click());

    expect(container.textContent).toContain('No spaces yet');
    expect(container.textContent).not.toContain('Something went wrong');
  });

  it('inside the frame, leaves the tabs and what is around it', async () => {
    const Broken = () => {
      throw new Error('broken content');
    };
    await act(async () =>
      root.render(
        <SculptedFrame subHeader={<button>Timeline</button>} leftRail={<button>Spaces</button>}>
          <Broken />
        </SculptedFrame>,
      ),
    );

    expect(button('Timeline')).toBeDefined();
    expect(button('Spaces')).toBeDefined();
    expect(container.querySelector('a[href="/"]')?.textContent).toBe('Back to Spaces');
  });

  it('keeps what was typed in a dialog of the Library over a session that ends, without the old message', async () => {
    let creates = 0;
    vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        creates += 1;
        return Response.json({ error: 'Sign in to continue' }, { status: 401 });
      }
      return Response.json(path === '/api/spaces' ? { spaces: [] } : { keys: [] });
    });
    window.history.replaceState(null, '', '/');
    await act(async () => root.render(<App />));
    await act(async () => button('New Space').click());
    const [name, film] = [0, 1].map(
      (index) => () => container.querySelectorAll<HTMLInputElement>('dialog input.auth-input')[index]!,
    );
    for (const field of [name!, film!]) {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field(), 'Half typed');
        field().dispatchEvent(new Event('input', { bubbles: true }));
      });
    }

    await act(async () => button('Create space').click());
    expect(container.textContent).toContain('Sign in here');
    expect(container.querySelector('dialog')?.open).toBe(false);
    await act(async () => setSignedIn(true));

    expect(container.querySelector('dialog')?.open).toBe(true);
    expect(name!().value).toBe('Half typed');
    expect(container.querySelector('dialog [role="alert"]')).toBeNull();
    // Nothing sends it again by itself.
    expect(creates).toBe(1);
  });
});

describe('title search', () => {
  it('asks again by itself after the key status failed to load', async () => {
    vi.useFakeTimers();
    const listKeys = vi
      .fn()
      .mockRejectedValueOnce(new Error('away'))
      .mockResolvedValue({ keys: [{ provider: 'tmdb', configured: true }] });
    const api = { listKeys } as never;
    function Probe() {
      const search = useTitleSearch(api);
      return <p>{typeof search === 'string' ? search : search.off}</p>;
    }
    await act(async () => root.render(<Probe />));
    expect(container.textContent).toContain('not available');

    await act(async () => vi.advanceTimersByTimeAsync(10_000));

    expect(container.textContent).toBe('ready');
  });
});
