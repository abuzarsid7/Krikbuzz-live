import { Pool } from 'pg';
import type { PoolClient, PoolConfig } from 'pg';
import { env } from '../config/env.js';

export function createPool(connectionString = env.DATABASE_URL, config: PoolConfig = {}): Pool {
  return new Pool({
    connectionString,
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
