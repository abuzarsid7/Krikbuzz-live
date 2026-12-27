import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { z } from 'zod';
import { parseAllowedOrigins } from './cors.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

function isValidOriginList(value: string): boolean {
  const entries = value
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);

  return entries.every((entry) => {
    if (entry === '*') {
      return true;
    }
    try {
      new URL(entry);
      return true;
    } catch {
      return false;
    }
  });
}

function containsWildcard(value: string): boolean {
  return value
    .split(',')
    .map((entry) => entry.trim())
    .includes('*');
}

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(4000),
    DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
    DIRECT_DATABASE_URL: z.string().optional().default(''),
    JWT_SECRET: z.string().min(16, 'JWT_SECRET must be at least 16 characters'),
    FRONTEND_URL: z
      .string()
      .optional()
      .default('')
      .refine(isValidOriginList, {
        message: 'FRONTEND_URL must be a valid URL or comma-separated list of URLs',
      }),
    CORS_ORIGIN: z
      .string()
      .optional()
      .default('')
      .refine(isValidOriginList, {
        message: 'CORS_ORIGIN must be a valid URL or comma-separated list of URLs',
      }),
    AI_PROVIDER_API_KEY: z.string().optional().default(''),
    AI_PROVIDER_MODEL: z.string().trim().optional().default(''),
    VAPID_PUBLIC_KEY: z.string().trim().optional().default(''),
    VAPID_PRIVATE_KEY: z.string().trim().optional().default(''),
    VAPID_SUBJECT: z.string().trim().optional().default('mailto:admin@krikbuzz.local'),
    ADMIN_NAME: z.string().trim().min(1).max(100).optional().default('Admin'),
    ADMIN_EMAIL: z
      .string()
      .trim()
      .toLowerCase()
      .optional()
      .default('')
      .refine((v) => v === '' || z.string().email().safeParse(v).success, {
        message: 'ADMIN_EMAIL must be a valid email address',
      }),
    ADMIN_PASSWORD: z
      .string()
      .optional()
      .default('')
      .refine((v) => v === '' || v.length >= 6, {
        message: 'ADMIN_PASSWORD must be at least 6 characters',
      }),
  })
  .superRefine((data, ctx) => {
    if (data.NODE_ENV !== 'production') {
      return;
    }

    if (containsWildcard(data.FRONTEND_URL)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['FRONTEND_URL'],
        message: 'FRONTEND_URL cannot use wildcard "*" in production when credentials are enabled',
      });
    }

    if (containsWildcard(data.CORS_ORIGIN)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['CORS_ORIGIN'],
        message: 'CORS_ORIGIN cannot use wildcard "*" in production when credentials are enabled',
      });
    }

    const resolvedOrigins = parseAllowedOrigins(data.FRONTEND_URL, {
      nodeEnv: data.NODE_ENV,
      corsOrigin: data.CORS_ORIGIN,
    });
    if (resolvedOrigins.length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['FRONTEND_URL'],
        message: 'FRONTEND_URL or CORS_ORIGIN must be configured in production',
      });
    }
  });

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}

const allowedOrigins = parseAllowedOrigins(parsed.data.FRONTEND_URL, {
  nodeEnv: parsed.data.NODE_ENV,
  corsOrigin: parsed.data.CORS_ORIGIN,
});

export const env = {
  ...parsed.data,
  ALLOWED_ORIGINS: allowedOrigins,
};
