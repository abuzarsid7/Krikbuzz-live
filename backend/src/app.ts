import cors from 'cors';
import express from 'express';
import type { Express } from 'express';
import helmet from 'helmet';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { aiRouter } from './routes/ai.js';
import { authRouter } from './routes/auth.js';
import { chatRouter } from './routes/chat.js';
import { leaderboardRouter } from './routes/leaderboard.js';
import { matchesRouter } from './routes/matches.js';
import { predictionsRouter } from './routes/predictions.js';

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

  app.use('/api/auth', authRouter);
  app.use('/api/matches', matchesRouter);
  app.use('/api/matches/:id/predictions', predictionsRouter);
  app.use('/api/matches/:id/leaderboard', leaderboardRouter);
  app.use('/api/matches/:id/chat', chatRouter);
  app.use('/api/matches/:id/ask', aiRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
