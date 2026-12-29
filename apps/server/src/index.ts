import { serve } from '@hono/node-server';
import { createApp } from './app.js';
import { loadConfig } from './config.js';

const config = loadConfig();

serve({ fetch: createApp(config).fetch, port: config.port }, (info) => {
  console.log(`Subtext server listening on http://localhost:${info.port}`);
});
