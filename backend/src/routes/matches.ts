import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import { requireRole } from '../middleware/requireRole.js';
import {
  ensureMatchExists,
  getBallsSince,
  getMatchSummary,
  listMatches,
} from '../services/matchService.js';
import { ballSimulator } from '../simulator/ballSimulator.js';

export const matchesRouter = Router();

function getMatchId(param: string | string[] | undefined): string {
  const id = Array.isArray(param) ? param[0] : param;
  if (!id || !id.trim()) {
    throw new AppError(400, 'Match ID is required', 'INVALID_MATCH_ID');
  }
  return id.trim();
}

matchesRouter.get('/', async (_req, res, next) => {
  try {
    const matches = await listMatches();
    res.status(200).json({ matches });
  } catch (err) {
    next(err);
  }
});

matchesRouter.get('/:id', async (req, res, next) => {
  try {
    const matchId = getMatchId(req.params.id);
    const match = await getMatchSummary(matchId);
    res.status(200).json({ match });
  } catch (err) {
    next(err);
  }
});

matchesRouter.get('/:id/balls', async (req, res, next) => {
  try {
    const matchId = getMatchId(req.params.id);
    const sinceRaw = req.query.since;
    const limitRaw = req.query.limit;

    const since = sinceRaw !== undefined ? Number(sinceRaw) : 0;
    if (!Number.isInteger(since) || since < 0) {
      throw new AppError(400, 'Query parameter "since" must be a non-negative integer', 'INVALID_SINCE');
    }

    const limit = limitRaw !== undefined ? Number(limitRaw) : 500;
    if (!Number.isInteger(limit) || limit <= 0) {
      throw new AppError(400, 'Query parameter "limit" must be a positive integer', 'INVALID_LIMIT');
    }

    const balls = await getBallsSince(matchId, since, limit);
    res.status(200).json({ balls });
  } catch (err) {
    next(err);
  }
});

matchesRouter.post(
  '/:id/simulate',
  requireAuth,
  requireRole('admin'),
  async (req, res, next) => {
    try {
      const matchId = getMatchId(req.params.id);
      await ensureMatchExists(matchId);

      const action = typeof req.body?.action === 'string' ? req.body.action : 'start';

      if (action === 'stop') {
        ballSimulator.stop(matchId);
        res.status(200).json({ status: 'stopped', matchId });
        return;
      }

      if (action === 'once') {
        const ball = await ballSimulator.emitNextBall(matchId);
        res.status(200).json({ status: 'emitted', matchId, ball });
        return;
      }

      const intervalMs =
        typeof req.body?.intervalMs === 'number' && req.body.intervalMs >= 500
          ? req.body.intervalMs
          : 3_000;

      const started = ballSimulator.start(matchId, intervalMs);
      const ball = await ballSimulator.emitNextBall(matchId);

      res.status(200).json({
        status: started ? 'started' : 'running',
        matchId,
        intervalMs,
        ball,
      });
    } catch (err) {
      next(err);
    }
  },
);
