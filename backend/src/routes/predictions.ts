import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import { createPrediction, getUserPredictions } from '../services/predictionService.js';

export const predictionsRouter = Router({ mergeParams: true });

function getMatchId(param: string | string[] | undefined): string {
  const id = Array.isArray(param) ? param[0] : param;
  if (!id || !id.trim()) {
    throw new AppError(400, 'Match ID is required', 'INVALID_MATCH_ID');
  }
  return id.trim();
}

predictionsRouter.post('/', requireAuth, async (req, res, next) => {
  try {
    const matchId = getMatchId(req.params.id);
    const userId = req.user?.sub;
    if (!userId) {
      throw new AppError(401, 'Authentication required', 'UNAUTHORIZED');
    }

    const prediction = await createPrediction(matchId, userId, req.body);
    res.status(201).json({ prediction });
  } catch (err) {
    next(err);
  }
});

predictionsRouter.get('/me', requireAuth, async (req, res, next) => {
  try {
    const matchId = getMatchId(req.params.id);
    const userId = req.user?.sub;
    if (!userId) {
      throw new AppError(401, 'Authentication required', 'UNAUTHORIZED');
    }

    const predictions = await getUserPredictions(matchId, userId);
    res.status(200).json({ predictions });
  } catch (err) {
    next(err);
  }
});
