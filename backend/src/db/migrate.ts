import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { env } from '../config/env.js';
import { createPool } from './pool.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export async function runMigrations(connectionString?: string): Promise<void> {
  const targetUrl =
    connectionString ??
    (env.DIRECT_DATABASE_URL.length > 0 ? env.DIRECT_DATABASE_URL : env.DATABASE_URL);

  const schemaPath = path.resolve(__dirname, 'schema.sql');
  const sql = await readFile(schemaPath, 'utf8');

  const migrationPool = createPool(targetUrl, { max: 1 });
  const client = await migrationPool.connect();
  try {
    await client.query('BEGIN');
    await client.query(sql);
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
    await migrationPool.end();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  runMigrations()
    .then(() => {
      console.log('Database schema applied successfully.');
    })
    .catch((err: unknown) => {
      console.error('Database migration failed:', err);
      process.exit(1);
    });
}
