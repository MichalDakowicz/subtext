import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { serveStatic } from '@hono/node-server/serve-static';
import type { Hono } from 'hono';

// AI clients look in .well-known for a way to sign in. The page as an answer would look like one.
const isServerPath = (path: string) => /^\/(api|mcp|\.well-known)(\/|$)/.test(path);

/** The built web app. Nothing is served when it was not built, as in local development. */
export function serveWebApp(app: Hono, distDir: string): void {
  if (!existsSync(join(distDir, 'index.html'))) {
    return;
  }

  const files = serveStatic({
    root: distDir,
    onFound: (_path, c) => {
      // Files in assets/ have a hash in their name. The rest must be asked for again, or a deploy would not be seen.
      const isHashed = c.req.path.startsWith('/assets/');
      c.header('Cache-Control', isHashed ? 'public, max-age=31536000, immutable' : 'no-cache');
    },
  });
  const page = serveStatic({
    path: join(distDir, 'index.html'),
    onFound: (_path, c) => c.header('Cache-Control', 'no-cache'),
  });

  app.get('*', (c, next) => (isServerPath(c.req.path) ? next() : files(c, next)));
  // A missing asset stays a 404: an old page would otherwise run index.html as a script.
  app.get('*', (c, next) =>
    isServerPath(c.req.path) || c.req.path.startsWith('/assets/') ? next() : page(c, next),
  );
}
