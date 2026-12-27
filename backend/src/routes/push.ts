import { Router } from 'express';
import { verifyAuthToken } from '../services/authService.js';
import {
  getVapidPublicKey,
  isWebPushConfigured,
  removePushSubscription,
  savePushSubscription,
} from '../services/pushService.js';

export const pushRouter = Router();

function extractOptionalUserId(authHeader: string | undefined): string | null {
  if (!authHeader || !authHeader.toLowerCase().startsWith('bearer ')) {
    return null;
  }
  const token = authHeader.slice(7).trim();
  if (!token) {
    return null;
  }
  try {
    return verifyAuthToken(token).sub;
  } catch {
    return null;
  }
}

pushRouter.get('/vapid-public-key', (_req, res) => {
  res.status(200).json({
    enabled: isWebPushConfigured(),
    publicKey: getVapidPublicKey(),
  });
});

pushRouter.post('/subscribe', async (req, res, next) => {
  try {
    const userId = extractOptionalUserId(req.headers.authorization);
    const result = await savePushSubscription(req.body, userId);
    res.status(201).json({
      subscribed: true,
      matchId: result.matchId,
      webPushEnabled: isWebPushConfigured(),
    });
  } catch (err) {
    next(err);
  }
});

pushRouter.post('/unsubscribe', async (req, res, next) => {
  try {
    await removePushSubscription(req.body);
    res.status(200).json({ unsubscribed: true });
  } catch (err) {
    next(err);
  }
});
