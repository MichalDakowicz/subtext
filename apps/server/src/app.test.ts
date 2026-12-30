import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from './app.js';
import { fakeSupabase, SIGNED_IN, testConfig } from './testing/fake-supabase.js';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('health and version', () => {
  it('reports the commit, and whether Supabase is set up', async () => {
    const commit = 'a'.repeat(40);
    fakeSupabase({ 'GET /rest/v1/spaces': { body: [] }, 'GET /auth/v1/health': { body: {} } });
    const configured = createApp(testConfig({ DEPLOY_COMMIT: commit }));
    const unconfigured = createApp(testConfig({ SUPABASE_SERVICE_ROLE_KEY: '' }));

    const health = await configured.request('/api/health');
    expect(health.status).toBe(200);
    expect(await health.json()).toEqual({ ok: true, commit, supabase: 'ok' });
    expect(await (await unconfigured.request('/api/health')).json()).toEqual({
      ok: true,
      commit: 'dev',
      supabase: 'unconfigured',
    });

    const version = await configured.request('/version.json');
    expect(await version.text()).toBe(`{"commit":"${commit}"}`);
    expect(version.headers.get('Cache-Control')).toBe('no-store');
  });

  it.each([
    ['the database is away', { status: 503, body: { code: 'PGRST000' } }, { body: {} }],
    ['sign-in is away', { body: [] }, { status: 502, body: {} }],
  ])('stays 200 and says down when %s, and asks Supabase once for many requests', async (_case, database, signIn) => {
    const calls = fakeSupabase({ 'GET /rest/v1/spaces': database, 'GET /auth/v1/health': signIn });
    const app = createApp(testConfig());

    for (const res of await Promise.all([1, 2, 3].map(() => app.request('/api/health')))) {
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: true, commit: 'dev', supabase: 'down' });
    }
    await app.request('/api/health');
    expect(calls).toHaveLength(2);
  });

  it('gives up on a Supabase that does not answer, long before a monitor would', async () => {
    vi.stubGlobal('fetch', (_input: unknown, init: RequestInit) =>
      new Promise((_resolve, reject) => init.signal!.addEventListener('abort', () => reject(init.signal!.reason))),
    );
    const started = Date.now();

    const res = await createApp(testConfig()).request('/api/health');

    expect(await res.json()).toMatchObject({ supabase: 'down' });
    expect(Date.now() - started).toBeLessThan(3_000);
  });
});

describe('web app', () => {
  let dist: string;
  beforeAll(() => {
    dist = mkdtempSync(join(tmpdir(), 'subtext-web-'));
    mkdirSync(join(dist, 'assets'));
    writeFileSync(join(dist, 'index.html'), '<title>Subtext</title>');
    writeFileSync(join(dist, 'assets', 'app-1a2b.js'), 'run()');
  });
  afterAll(() => rmSync(dist, { recursive: true }));

  it('serves files, and the page for every address of the web app', async () => {
    const app = createApp(testConfig({ WEB_DIST_DIR: dist }));

    const asset = await app.request('/assets/app-1a2b.js');
    expect(await asset.text()).toBe('run()');
    expect(asset.headers.get('Cache-Control')).toContain('immutable');

    for (const path of ['/', '/spaces/abc', '/settings', '/apiary']) {
      const page = await app.request(path);
      expect(await page.text(), path).toBe('<title>Subtext</title>');
      expect(page.headers.get('Cache-Control'), path).toBe('no-cache');
    }
  });

  it('never answers an unknown API path, a look for a sign-in of /mcp or a missing asset with the page', async () => {
    fakeSupabase();
    const app = createApp(testConfig({ WEB_DIST_DIR: dist }));

    for (const path of ['/api/nope', '/api/spaces/x/y/z', '/.well-known/oauth-protected-resource/mcp', '/assets/old-9f9f.js']) {
      const res = await app.request(path, { headers: SIGNED_IN });
      expect(res.status, path).toBe(404);
      expect(await res.json(), path).toEqual({ error: 'Not found' });
    }
    expect((await app.request('/api/nope')).status).toBe(401);
  });
  it('forbids framing and foreign sources on the page and on API answers, also refused ones', async () => {
    const app = createApp(testConfig({ WEB_DIST_DIR: dist, SUPABASE_PUBLIC_URL: 'https://public.supabase.test/' }));

    for (const path of ['/', '/api/health', '/api/spaces']) {
      const { headers } = await app.request(path);
      const policy = headers.get('Content-Security-Policy')?.split('; ');
      expect(policy, path).toEqual(
        expect.arrayContaining([
          "default-src 'self'",
          "frame-ancestors 'none'",
          "connect-src 'self' https://public.supabase.test",
        ]),
      );
      expect(policy?.join(), path).not.toContain('unsafe-');
      expect(headers.get('X-Frame-Options'), path).toBe('DENY');
    }
  });
});

describe('errors', () => {
  it('tells the caller nothing about an unexpected error, and logs it without the stack', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const app = createApp(testConfig(), async () => {
      throw new Error('relation "secret_table" does not exist');
    });

    const res = await app.request('/api/spaces', { headers: SIGNED_IN });

    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain('secret_table');
    expect(log).toHaveBeenCalledOnce();
    const line = String(log.mock.calls[0]?.[0]);
    expect(JSON.parse(line)).toMatchObject({
      level: 'error',
      method: 'GET',
      route: '/api/spaces',
      status: 500,
      at: expect.stringMatching(/^app\.test\.ts:\d+$/),
    });
    expect(line).not.toContain('good-token');
    expect(line).not.toContain('secret_table');
  });

  it('logs the pattern of the address and gives the id that the caller reads', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const app = createApp(testConfig(), async () => {
      throw new Error('me@example.com searched for Severance');
    });
    const spaceId = '33333333-3333-4333-8333-333333333333';

    const res = await app.request(`/api/spaces/${spaceId}/graph?query=Severance`, { headers: SIGNED_IN });

    const line = String(log.mock.calls[0]?.[0]);
    const { id, route, ms } = JSON.parse(line);
    expect(route).toBe('/api/spaces/:id/graph');
    expect(ms).toBeGreaterThanOrEqual(0);
    expect(await res.json()).toEqual({ error: `Something went wrong on the server. Try again. (error ${id})` });
    expect(res.headers.get('X-Request-Id')).toBe(id);
    expect(line).not.toMatch(/Severance|example\.com|33333333|good-token/);
  });

  it('refuses a body that is too large before reading it', async () => {
    const app = createApp(testConfig());
    const res = await app.request('/api/auth/register', { method: 'POST', body: 'x'.repeat(300_000) });
    expect(res.status).toBe(413);
  });
});
