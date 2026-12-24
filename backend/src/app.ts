import cors from 'cors';
import express from 'express';
import type { Express } from 'express';
import helmet from 'helmet';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';

export interface AppOptions {
  frontendUrl?: string;
}

export function createApp(options: AppOptions = {}): Express {
  const app = express();
  const frontendUrl = options.frontendUrl ?? process.env.FRONTEND_URL ?? 'http://localhost:3000';

  app.use(helmet());
  app.use(
    cors({
      origin: frontendUrl,
      credentials: true,
    }),
  );
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.status(200).json({ status: 'ok' });
  });

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
