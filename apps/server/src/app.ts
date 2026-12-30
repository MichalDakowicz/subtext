import type { HealthResponse, VersionResponse } from '@subtext/shared';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { type ServerConfig } from './config.js';
import { supabaseHealth } from './health.js';
import { fail, handleError } from './http.js';
import { logFailures } from './log.js';
import { mcpRoutes } from './mcp/route.js';
import { createTokenVerifier, requireAuth, type TokenVerifier } from './middleware/auth.js';
import { askRoutes } from './routes/ask.js';
import { accountRoutes, publicAuthRoutes } from './routes/auth.js';
import { castRoutes } from './routes/cast.js';
import { contentRoutes } from './routes/content.js';
import { keyRoutes } from './routes/keys.js';
import { mcpTokenRoutes } from './routes/mcp-tokens.js';
import { researchRoutes } from './routes/research.js';
import { spaceRoutes } from './routes/spaces.js';
import { tmdbRoutes } from './routes/tmdb.js';
import { securityHeaders } from './security.js';
import { announceWrites } from './services/events.js';
import { createTmdbClient } from './services/tmdb.js';
import { serveWebApp } from './static.js';

const MAX_BODY_BYTES = 256 * 1024;

export function createApp(config: ServerConfig, verifyToken: TokenVerifier = createTokenVerifier(config)) {
  const app = new Hono();
  app.onError(handleError);
  app.notFound((c) => c.json({ error: 'Not found' }, 404));
  app.use(logFailures);
  app.use(securityHeaders(config));

  app.get('/version.json', (c) => {
    c.header('Cache-Control', 'no-store');
    return c.json<VersionResponse>({ commit: config.deployCommit });
  });

  app.use(
    '/api/*',
    bodyLimit({
      maxSize: MAX_BODY_BYTES,
      onError: () => fail(413, 'The request is too large'),
    }),
  );
  const supabase = supabaseHealth(config);
  // Always 200 while the app runs: a Supabase that is away for a moment must not make a deploy go back.
  app.get('/api/health', async (c) =>
    c.json<HealthResponse>({ ok: true, commit: config.deployCommit, supabase: await supabase() }),
  );
  app.route('/api/auth', publicAuthRoutes(config));

  // Everything under /api that is registered below this line needs a sign-in, also a route somebody adds later.
  app.use('/api/*', requireAuth(verifyToken));
  app.route('/api/auth', accountRoutes(config));
  app.use('/api/spaces/:id/*', announceWrites);
  app.route('/api/spaces', spaceRoutes(config));
  app.route('/api/spaces', contentRoutes(config));
  const tmdb = createTmdbClient();
  app.route('/api/spaces', castRoutes(config, tmdb));
  app.route('/api/spaces', researchRoutes(config));
  app.route('/api/spaces', askRoutes(config));
  app.route('/api/settings/keys', keyRoutes(config, tmdb));
  app.route('/api/tmdb', tmdbRoutes(config, tmdb));
  app.route('/api/settings/mcp-tokens', mcpTokenRoutes(config));

  // Its own way in: access tokens instead of a sign-in.
  app.route('/mcp', mcpRoutes(config));

  serveWebApp(app, config.webDistDir);
  return app;
}
