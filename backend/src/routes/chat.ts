import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import { chatRateLimiter } from '../middleware/rateLimit.js';
import { getChatMessages, postChatMessage } from '../services/chatService.js';

export const chatRouter = Router({ mergeParams: true });

function getMatchId(param: string | string[] | undefined): string {
  const id = Array.isArray(param) ? param[0] : param;
  if (!id || !id.trim()) {
    throw new AppError(400, 'Match ID is required', 'INVALID_MATCH_ID');
  }
  return id.trim();
}

chatRouter.get('/', async (req, res, next) => {
  try {
    const matchId = getMatchId((req.params as { id?: string }).id);
    const limitRaw = req.query.limit;
    const limit = limitRaw !== undefined ? Number(limitRaw) : 50;
    if (!Number.isInteger(limit) || limit <= 0) {
      throw new AppError(400, 'Query parameter "limit" must be a positive integer', 'INVALID_LIMIT');
    }

    const messages = await getChatMessages(matchId, limit);
    res.status(200).json({ messages });
  } catch (err) {
    next(err);
  }
});

chatRouter.post('/', requireAuth, chatRateLimiter.middleware, async (req, res, next) => {
  try {
    const matchId = getMatchId(req.params.id);
    if (!req.user) {
      throw new AppError(401, 'Authentication required', 'UNAUTHORIZED');
    }

    const message = await postChatMessage(matchId, req.user.sub, req.user.name, req.body);
    res.status(201).json({ message });
  } catch (err) {
    next(err);
  }
});
