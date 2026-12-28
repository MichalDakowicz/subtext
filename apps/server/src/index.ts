import { serve } from '@hono/node-server';
import { createApp } from './app.js';

const parsedPort = Number(process.env.PORT ?? 8080);
const port = Number.isInteger(parsedPort) && parsedPort > 0 ? parsedPort : 8080;

const app = createApp();

serve({ fetch: app.fetch, port }, (info) => {
  console.log(`Subtext server listening on http://localhost:${info.port}`);
});
