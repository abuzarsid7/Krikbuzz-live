import bcrypt from 'bcrypt';
import { z } from 'zod';
import { env } from '../config/env.js';
import { pool } from '../db/pool.js';
import { AppError } from '../middleware/errorHandler.js';
import { ballSimulator } from '../simulator/ballSimulator.js';
import type { MatchSummary, PublicUser, UserRole } from '../types/index.js';
import { getMatchSummary } from './matchService.js';

const BCRYPT_ROUNDS = 10;

interface UserRow {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  created_at: Date;
}

function toPublicUser(row: UserRow): PublicUser {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    createdAt: row.created_at.toISOString(),
  };
}

export const updateUserRoleSchema = z.object({
  role: z.enum(['fan', 'admin']),
});

export const createMatchSchema = z.object({
  id: z
    .string()
    .trim()
    .min(2, 'Match ID must be at least 2 characters')
    .max(64, 'Match ID is too long')
    .regex(/^[a-z0-9-]+$/, 'Match ID must contain only lowercase letters, numbers, and hyphens'),
  title: z.string().trim().min(3, 'Title must be at least 3 characters').max(150, 'Title is too long'),
  status: z.enum(['upcoming', 'live', 'completed']).optional().default('live'),
});

export const updateMatchSchema = z
  .object({
    title: z.string().trim().min(3, 'Title must be at least 3 characters').max(150).optional(),
    status: z.enum(['upcoming', 'live', 'completed']).optional(),
  })
  .refine((data) => data.title !== undefined || data.status !== undefined, {
    message: 'At least one of title or status must be provided',
  });

export async function ensureBootstrapAdmin(): Promise<PublicUser | null> {
  if (!env.ADMIN_EMAIL || !env.ADMIN_PASSWORD) {
    return null;
  }

  const existing = await pool.query<UserRow>(
    `SELECT id, name, email, role, created_at FROM users WHERE email = $1`,
    [env.ADMIN_EMAIL],
  );

  const row = existing.rows[0];
  if (row) {
    if (row.role === 'admin') {
      return toPublicUser(row);
    }
    const updated = await pool.query<UserRow>(
      `UPDATE users SET role = 'admin' WHERE id = $1
       RETURNING id, name, email, role, created_at`,
      [row.id],
    );
    return updated.rows[0] ? toPublicUser(updated.rows[0]) : null;
  }

  const passwordHash = await bcrypt.hash(env.ADMIN_PASSWORD, BCRYPT_ROUNDS);
  const created = await pool.query<UserRow>(
    `INSERT INTO users (name, email, password_hash, role)
     VALUES ($1, $2, $3, 'admin')
     RETURNING id, name, email, role, created_at`,
    [env.ADMIN_NAME, env.ADMIN_EMAIL, passwordHash],
  );

  return created.rows[0] ? toPublicUser(created.rows[0]) : null;
}

export async function promoteUserByEmail(email: string): Promise<PublicUser> {
  const normalized = email.trim().toLowerCase();
  const res = await pool.query<UserRow>(
    `UPDATE users
     SET role = 'admin'
     WHERE email = $1
     RETURNING id, name, email, role, created_at`,
    [normalized],
  );
  const row = res.rows[0];
  if (!row) {
    throw new AppError(404, `User with email '${normalized}' not found`, 'USER_NOT_FOUND');
  }
  return toPublicUser(row);
}

export async function listUsers(): Promise<PublicUser[]> {
  const res = await pool.query<UserRow>(
    `SELECT id, name, email, role, created_at
     FROM users
     ORDER BY created_at DESC`,
  );
  return res.rows.map(toPublicUser);
}

export async function updateUserRole(
  targetUserId: string,
  input: unknown,
  actingAdminId: string,
): Promise<PublicUser> {
  const { role } = updateUserRoleSchema.parse(input);

  if (targetUserId === actingAdminId && role !== 'admin') {
    throw new AppError(400, 'You cannot remove your own admin role', 'CANNOT_DEMOTE_SELF');
  }

  const res = await pool.query<UserRow>(
    `UPDATE users
     SET role = $1
     WHERE id = $2
     RETURNING id, name, email, role, created_at`,
    [role, targetUserId],
  );

  const row = res.rows[0];
  if (!row) {
    throw new AppError(404, 'User not found', 'USER_NOT_FOUND');
  }

  return toPublicUser(row);
}

export async function createMatch(input: unknown): Promise<MatchSummary> {
  const { id, title, status } = createMatchSchema.parse(input);

  try {
    await pool.query(
      `INSERT INTO matches (id, title, status, current_innings)
       VALUES ($1, $2, $3, 1)`,
      [id, title, status],
    );
  } catch (err: unknown) {
    if ((err as { code?: string }).code === '23505') {
      throw new AppError(409, `Match '${id}' already exists`, 'MATCH_EXISTS');
    }
    throw err;
  }

  return getMatchSummary(id);
}

export async function updateMatch(matchId: string, input: unknown): Promise<MatchSummary> {
  const { title, status } = updateMatchSchema.parse(input);

  const res = await pool.query<{ id: string }>(
    `UPDATE matches
     SET title = COALESCE($1, title),
         status = COALESCE($2, status),
         updated_at = NOW()
     WHERE id = $3
     RETURNING id`,
    [title ?? null, status ?? null, matchId],
  );

  if (!res.rows[0]) {
    throw new AppError(404, `Match '${matchId}' not found`, 'MATCH_NOT_FOUND');
  }

  return getMatchSummary(matchId);
}

export async function deleteMatch(matchId: string): Promise<void> {
  if (matchId === 'demo') {
    throw new AppError(400, 'The demo match cannot be deleted', 'CANNOT_DELETE_DEMO');
  }

  ballSimulator.stop(matchId);

  const res = await pool.query<{ id: string }>(
    `DELETE FROM matches WHERE id = $1 RETURNING id`,
    [matchId],
  );

  if (!res.rows[0]) {
    throw new AppError(404, `Match '${matchId}' not found`, 'MATCH_NOT_FOUND');
  }
}
