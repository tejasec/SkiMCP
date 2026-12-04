import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { registerRoutes, type RouteOptions } from './api';
import { env } from './config/env';
import {
  createCorsMiddleware,
  requestContextMiddleware,
} from './middleware/requestContext';

export interface CreateAppOptions extends RouteOptions {
  corsOrigin?: string;
}

export function createApp(options: CreateAppOptions = {}) {
  const app = express();

  app.set('trust proxy', 1);
  app.use(requestContextMiddleware);
  app.use(createCorsMiddleware(options.corsOrigin ?? env.corsOrigin));
  app.use(express.json({ limit: '1mb' }));

  registerRoutes(app, options);

  const frontendDist =
    env.frontendDist || path.resolve(process.cwd(), '../frontend/dist');
  const indexHtml = path.join(frontendDist, 'index.html');

  if (fs.existsSync(frontendDist)) {
    app.use(express.static(frontendDist));
  }

  app.get('*', (req, res) => {
    if (req.path.startsWith('/api/')) {
      res.status(404).json({ error: 'not_found', path: req.path });
      return;
    }

    if (fs.existsSync(indexHtml)) {
      res.sendFile(indexHtml);
      return;
    }

    res
      .status(404)
      .send('SkiMCP backend is running. Frontend build not found yet.');
  });

  return app;
}

const app = createApp();
export default app;
