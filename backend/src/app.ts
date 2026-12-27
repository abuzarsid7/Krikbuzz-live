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

export function normalizeOrigin(value: string): string {
  const trimmed = value.trim().replace(/\/+$/, '');
  if (!trimmed || trimmed === '*') {
    return trimmed;
  }
  try {
    return new URL(trimmed).origin;
  } catch {
    return trimmed;
  }
}

export function parseAllowedOrigins(raw?: string): string[] {
  const source = raw ?? process.env.FRONTEND_URL ?? 'http://localhost:3000';
  return source
    .split(',')
    .map(normalizeOrigin)
    .filter(Boolean);
}

export function createApp(options: AppOptions = {}): Express {
  const app = express();
  const allowedOrigins = parseAllowedOrigins(options.frontendUrl);
  const allowAll = allowedOrigins.includes('*');

  const corsOptions: cors.CorsOptions = {
    origin(origin, callback) {
      if (!origin || allowAll || allowedOrigins.includes(normalizeOrigin(origin))) {
        callback(null, true);
        return;
      }
      callback(null, false);
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
  };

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
  app.use('/api/matches', matchesRouter);
  app.use('/api/matches/:id/predictions', predictionsRouter);
  app.use('/api/matches/:id/leaderboard', leaderboardRouter);
  app.use('/api/matches/:id/chat', chatRouter);
  app.use('/api/matches/:id/ask', aiRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
