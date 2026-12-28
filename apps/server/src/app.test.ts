import { describe, expect, it } from 'vitest';
import { createApp } from './app.js';

describe('server health route', () => {
  it('returns 200 with { ok: true } on GET /api/health', async () => {
    const app = createApp();
    const res = await app.request('/api/health');

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ ok: true });
  });
});
