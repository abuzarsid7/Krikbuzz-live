import tls from 'node:tls';
import { Pool } from 'pg';
import type { PoolClient, PoolConfig } from 'pg';
import { env } from '../config/env.js';

function buildConnectionConfig(connectionString: string): Pick<PoolConfig, 'connectionString' | 'ssl'> {
  try {
    const parsed = new URL(connectionString);
    const sslMode = parsed.searchParams.get('sslmode')?.toLowerCase();

    if (sslMode && sslMode !== 'disable') {
      // Strip sslmode so pg-connection-string does not overwrite explicit ssl.ca
      // (which avoids UNABLE_TO_GET_ISSUER_CERT_LOCALLY on Node v25 when SSL_CERT_FILE is overridden)
      parsed.searchParams.delete('sslmode');
      return {
        connectionString: parsed.toString(),
        ssl: {
          rejectUnauthorized: true,
          ca: [...tls.rootCertificates],
        },
      };
    }
  } catch {
    // Fall back to raw connectionString if not a standard URL
  }

  return { connectionString };
}

export function createPool(connectionString = env.DATABASE_URL, config: PoolConfig = {}): Pool {
  const connConfig = buildConnectionConfig(connectionString);

  return new Pool({
    ...connConfig,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    ...config,
  });
}

export const pool = createPool();

pool.on('error', (err) => {
  console.error('Unexpected PostgreSQL pool error:', err);
});

export async function withTransaction<T>(
  fn: (client: PoolClient) => Promise<T>,
  targetPool: Pool = pool,
): Promise<T> {
  const client = await targetPool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function checkDatabaseConnection(targetPool: Pool = pool): Promise<boolean> {
  const result = await targetPool.query<{ ok: number }>('SELECT 1 AS ok');
  return result.rows[0]?.ok === 1;
}
