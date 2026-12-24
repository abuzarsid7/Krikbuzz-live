import { Router } from 'express';
import { AppError } from '../middleware/errorHandler.js';
import { getLeaderboard } from '../services/predictionService.js';

export const leaderboardRouter = Router({ mergeParams: true });

leaderboardRouter.get('/', async (req, res, next) => {
  try {
    const rawId = (req.params as { id?: string }).id;
    const matchId = Array.isArray(rawId) ? rawId[0] : rawId;
    if (!matchId || !matchId.trim()) {
      throw new AppError(400, 'Match ID is required', 'INVALID_MATCH_ID');
    }

    const limitRaw = req.query.limit;
    const limit = limitRaw !== undefined ? Number(limitRaw) : 50;
    if (!Number.isInteger(limit) || limit <= 0) {
      throw new AppError(400, 'Query parameter "limit" must be a positive integer', 'INVALID_LIMIT');
    }

    const leaderboard = await getLeaderboard(matchId.trim(), limit);
    res.status(200).json({ leaderboard });
  } catch (err) {
    next(err);
  }
});
