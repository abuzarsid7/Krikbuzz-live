import type cors from 'cors';

const LOCAL_DEV_DEFAULT_ORIGIN = 'http://localhost:3000';

export interface CorsConfigOptions {
  nodeEnv?: string;
  corsOrigin?: string;
}

export function normalizeOrigin(value: string): string {
  const trimmed = value.trim().replace(/\/+$/, '');
  if (!trimmed || trimmed === '*') {
    return trimmed;
  }
  try {
    return new URL(trimmed).origin;
  } catch {
    return trimmed;
  }
}

export function isLocalhostOrigin(value: string): boolean {
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }
    return (
      parsed.hostname === 'localhost' ||
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname === '::1' ||
      parsed.hostname === '[::1]'
    );
  } catch {
    return false;
  }
}

export function parseAllowedOrigins(raw?: string, options: CorsConfigOptions = {}): string[] {
  const nodeEnv = options.nodeEnv ?? process.env.NODE_ENV ?? 'development';
  const isProduction = nodeEnv === 'production';

  const hasExplicitInput = raw !== undefined || options.corsOrigin !== undefined;
  const sources = hasExplicitInput
    ? [options.corsOrigin, raw]
    : [process.env.CORS_ORIGIN, process.env.FRONTEND_URL];

  const origins = new Set<string>();
  for (const source of sources) {
    if (!source) {
      continue;
    }
    for (const entry of source.split(',')) {
      const normalized = normalizeOrigin(entry);
      if (!normalized) {
        continue;
      }
      if (isProduction && normalized === '*') {
        continue;
      }
      origins.add(normalized);
    }
  }

  if (origins.size === 0 && !isProduction) {
    origins.add(LOCAL_DEV_DEFAULT_ORIGIN);
  }

  return Array.from(origins);
}

export function createOriginValidator(raw?: string, options: CorsConfigOptions = {}) {
  const nodeEnv = options.nodeEnv ?? process.env.NODE_ENV ?? 'development';
  const isProduction = nodeEnv === 'production';
  const allowedOrigins = parseAllowedOrigins(raw, { nodeEnv, corsOrigin: options.corsOrigin });
  const allowAll = !isProduction && allowedOrigins.includes('*');

  const isOriginAllowed = (origin?: string): boolean => {
    if (!origin) {
      return true;
    }
    const normalized = normalizeOrigin(origin);
    if (isProduction) {
      return allowedOrigins.includes(normalized);
    }
    return allowAll || allowedOrigins.includes(normalized) || isLocalhostOrigin(normalized);
  };

  const corsOptions: cors.CorsOptions = {
    origin(origin, callback) {
      callback(null, isOriginAllowed(origin));
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
  };

  return {
    allowedOrigins,
    isOriginAllowed,
    corsOptions,
  };
}
