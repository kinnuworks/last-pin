import { Hono } from 'hono';
import { serve } from '@hono/node-server';
import { createServer, getServerPort } from '@devvit/web/server';
import { gameRoutes } from './routes/game.ts';
import { devvitPlatform } from './platform/devvit.ts';
import { internalRoutes } from './routes/internal.ts';

const app = new Hono();
app.route('/api', gameRoutes(devvitPlatform));
app.route('/internal', internalRoutes(devvitPlatform));

serve({
  fetch: app.fetch,
  createServer,
  port: getServerPort(),
});
