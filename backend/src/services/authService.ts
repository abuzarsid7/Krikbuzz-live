import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { env } from '../config/env.js';
import { pool } from '../db/pool.js';
import { AppError } from '../middleware/errorHandler.js';
import type { AuthTokenPayload, PublicUser, UserRole } from '../types/index.js';

const BCRYPT_ROUNDS = 10;

export const signupSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(100, 'Name is too long'),
  email: z.string().trim().email('Valid email is required').toLowerCase(),
  password: z.string().min(6, 'Password must be at least 6 characters').max(128),
});

export const loginSchema = z.object({
  email: z.string().trim().email('Valid email is required').toLowerCase(),
  password: z.string().min(1, 'Password is required'),
});

interface UserRow {
  id: string;
  name: string;
  email: string;
  password_hash: string;
  role: UserRole;
  created_at: Date;
}

function toPublicUser(row: Omit<UserRow, 'password_hash'>): PublicUser {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    createdAt: row.created_at.toISOString(),
  };
}

export function signAuthToken(user: PublicUser): string {
  const payload: AuthTokenPayload = {
    sub: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
  };
  return jwt.sign(payload, env.JWT_SECRET, { expiresIn: '7d' });
}

export function verifyAuthToken(token: string): AuthTokenPayload {
  try {
    const decoded = jwt.verify(token, env.JWT_SECRET);
    if (
      typeof decoded !== 'object' ||
      decoded === null ||
      typeof decoded.sub !== 'string' ||
      typeof decoded.email !== 'string' ||
      typeof decoded.name !== 'string' ||
      (decoded.role !== 'fan' && decoded.role !== 'admin')
    ) {
      throw new AppError(401, 'Invalid authentication token', 'INVALID_TOKEN');
    }

    return {
      sub: decoded.sub,
      email: decoded.email,
      name: decoded.name,
      role: decoded.role,
    };
  } catch (err) {
    if (err instanceof AppError) {
      throw err;
    }
    throw new AppError(401, 'Invalid or expired authentication token', 'INVALID_TOKEN');
  }
}

export async function signupUser(input: unknown): Promise<{ token: string; user: PublicUser }> {
  const { name, email, password } = signupSchema.parse(input);
  const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);

  try {
    const res = await pool.query<Omit<UserRow, 'password_hash'>>(
      `INSERT INTO users (name, email, password_hash, role)
       VALUES ($1, $2, $3, 'fan')
       RETURNING id, name, email, role, created_at`,
      [name, email, passwordHash],
    );

    const created = res.rows[0];
    if (!created) {
      throw new AppError(500, 'Failed to create user', 'USER_CREATE_FAILED');
    }

    const user = toPublicUser(created);
    const token = signAuthToken(user);
    return { token, user };
  } catch (err: unknown) {
    if ((err as { code?: string }).code === '23505') {
      throw new AppError(409, 'Email is already registered', 'EMAIL_EXISTS');
    }
    throw err;
  }
}

export async function loginUser(input: unknown): Promise<{ token: string; user: PublicUser }> {
  const { email, password } = loginSchema.parse(input);

  const res = await pool.query<UserRow>(
    `SELECT id, name, email, password_hash, role, created_at
     FROM users
     WHERE email = $1`,
    [email],
  );

  const row = res.rows[0];
  if (!row) {
    throw new AppError(401, 'Invalid email or password', 'INVALID_CREDENTIALS');
  }

  const valid = await bcrypt.compare(password, row.password_hash);
  if (!valid) {
    throw new AppError(401, 'Invalid email or password', 'INVALID_CREDENTIALS');
  }

  const user = toPublicUser(row);
  const token = signAuthToken(user);
  return { token, user };
}

export async function getUserById(userId: string): Promise<PublicUser | null> {
  const res = await pool.query<Omit<UserRow, 'password_hash'>>(
    `SELECT id, name, email, role, created_at
     FROM users
     WHERE id = $1`,
    [userId],
  );
  const row = res.rows[0];
  return row ? toPublicUser(row) : null;
}
