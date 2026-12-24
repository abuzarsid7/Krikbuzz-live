import type { RequestHandler } from 'express';
import { verifyAuthToken } from '../services/authService.js';
import { AppError } from './errorHandler.js';

function extractBearerToken(authorizationHeader?: string): string | null {
  if (!authorizationHeader) {
    return null;
  }
  const [scheme, token] = authorizationHeader.split(' ');
  if (scheme?.toLowerCase() !== 'bearer' || !token) {
    return null;
  }
  return token.trim();
}

export const requireAuth: RequestHandler = (req, _res, next) => {
  const token = extractBearerToken(req.headers.authorization);
  if (!token) {
    next(new AppError(401, 'Authentication required', 'UNAUTHORIZED'));
    return;
  }

  try {
    req.user = verifyAuthToken(token);
    next();
  } catch (err) {
    next(err);
  }
};

export const optionalAuth: RequestHandler = (req, _res, next) => {
  const token = extractBearerToken(req.headers.authorization);
  if (!token) {
    next();
    return;
  }

  try {
    req.user = verifyAuthToken(token);
    next();
  } catch (err) {
    next(err);
  }
};
