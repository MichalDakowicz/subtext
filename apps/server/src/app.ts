import { Hono } from 'hono';

export function createApp() {
  const app = new Hono();

  app.get('/api/health', (c) => {
    return c.json({ ok: true });
  });

  return app;
}
