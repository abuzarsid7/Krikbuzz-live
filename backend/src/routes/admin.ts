import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { AppError } from '../middleware/errorHandler.js';
import { requireRole } from '../middleware/requireRole.js';
import {
  createMatch,
  deleteMatch,
  listUsers,
  updateMatch,
  updateUserRole,
} from '../services/adminService.js';

export const adminRouter = Router();

adminRouter.use(requireAuth, requireRole('admin'));

function getParam(param: string | string[] | undefined, name: string): string {
  const value = Array.isArray(param) ? param[0] : param;
  if (!value || !value.trim()) {
    throw new AppError(400, `${name} is required`, 'INVALID_PARAM');
  }
  return value.trim();
}

adminRouter.get('/users', async (_req, res, next) => {
  try {
    const users = await listUsers();
    res.status(200).json({ users });
  } catch (err) {
    next(err);
  }
});

adminRouter.patch('/users/:id/role', async (req, res, next) => {
  try {
    const userId = getParam(req.params.id, 'User ID');
    const actingAdminId = req.user?.sub ?? '';
    const user = await updateUserRole(userId, req.body, actingAdminId);
    res.status(200).json({ user });
  } catch (err) {
    next(err);
  }
});

adminRouter.post('/matches', async (req, res, next) => {
  try {
    const match = await createMatch(req.body);
    res.status(201).json({ match });
  } catch (err) {
    next(err);
  }
});

adminRouter.patch('/matches/:id', async (req, res, next) => {
  try {
    const matchId = getParam(req.params.id, 'Match ID');
    const match = await updateMatch(matchId, req.body);
    res.status(200).json({ match });
  } catch (err) {
    next(err);
  }
});

adminRouter.delete('/matches/:id', async (req, res, next) => {
  try {
    const matchId = getParam(req.params.id, 'Match ID');
    await deleteMatch(matchId);
    res.status(200).json({ deleted: true, matchId });
  } catch (err) {
    next(err);
  }
});
