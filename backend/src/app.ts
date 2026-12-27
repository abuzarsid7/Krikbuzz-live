import cors from 'cors';
import express from 'express';
import type { Express } from 'express';
import helmet from 'helmet';
import { createOriginValidator, normalizeOrigin, parseAllowedOrigins } from './config/cors.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { adminRouter } from './routes/admin.js';
import { aiRouter } from './routes/ai.js';
import { authRouter } from './routes/auth.js';
import { chatRouter } from './routes/chat.js';
import { leaderboardRouter } from './routes/leaderboard.js';
import { matchesRouter } from './routes/matches.js';
import { predictionsRouter } from './routes/predictions.js';
import { pushRouter } from './routes/push.js';

export { normalizeOrigin, parseAllowedOrigins };

export interface AppOptions {
  frontendUrl?: string;
  corsOrigin?: string;
  nodeEnv?: string;
}

export function createApp(options: AppOptions = {}): Express {
  const app = express();
  const { corsOptions } = createOriginValidator(options.frontendUrl, {
    corsOrigin: options.corsOrigin,
    nodeEnv: options.nodeEnv,
  });

  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    }),
  );
  app.use(cors(corsOptions));
  app.options(/.*/, cors(corsOptions));
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.status(200).json({ status: 'ok' });
  });

  app.use('/api/auth', authRouter);
  app.use('/api/admin', adminRouter);
  app.use('/api/matches', matchesRouter);
  app.use('/api/matches/:id/predictions', predictionsRouter);
  app.use('/api/matches/:id/leaderboard', leaderboardRouter);
  app.use('/api/matches/:id/chat', chatRouter);
  app.use('/api/matches/:id/ask', aiRouter);
  app.use('/api/push', pushRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
