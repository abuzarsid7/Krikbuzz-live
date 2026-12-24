import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import { askTheMatch } from '../services/aiService.js';

export const aiRouter = Router({ mergeParams: true });

aiRouter.post('/', requireAuth, async (req, res, next) => {
  try {
    const rawId = req.params.id;
    const matchId = Array.isArray(rawId) ? rawId[0] : rawId;
    if (!matchId || !matchId.trim()) {
      throw new AppError(400, 'Match ID is required', 'INVALID_MATCH_ID');
    }

    const result = await askTheMatch(matchId.trim(), req.body);
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
});
