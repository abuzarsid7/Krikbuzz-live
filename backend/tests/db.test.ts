import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import { checkDatabaseConnection, pool } from '../src/db/pool.js';

describe('Database connection and schema', () => {
  after(async () => {
    await pool.end();
  });

  it('connects to PostgreSQL and passes health query', async () => {
    const ok = await checkDatabaseConnection();
    assert.equal(ok, true);
  });

  it('has all required tables and the seeded demo match', async () => {
    const tablesRes = await pool.query<{ table_name: string }>(
      `SELECT table_name
       FROM information_schema.tables
       WHERE table_schema = 'public'
       ORDER BY table_name`,
    );
    const tableNames = tablesRes.rows.map((r) => r.table_name);

    for (const required of [
      'balls',
      'chat_messages',
      'commentary',
      'matches',
      'predictions',
      'users',
    ]) {
      assert.ok(tableNames.includes(required), `Missing required table: ${required}`);
    }

    const demoRes = await pool.query<{ id: string; status: string }>(
      `SELECT id, status FROM matches WHERE id = 'demo'`,
    );
    assert.equal(demoRes.rows.length, 1);
    assert.equal(demoRes.rows[0]?.id, 'demo');
  });

  it('enforces uniqueness and check constraints cleanly', async () => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      // Create temporary test user & match inside rolled-back transaction
      const userRes = await client.query<{ id: string }>(
        `INSERT INTO users (name, email, password_hash, role)
         VALUES ('Test Fan', 'constraint-test@krikbuzz.local', 'hashed', 'fan')
         RETURNING id`,
      );
      const userId = userRes.rows[0]?.id;
      assert.ok(userId);

      // Duplicate email must fail (23505)
      await client.query('SAVEPOINT sp_email');
      await assert.rejects(
        () =>
          client.query(
            `INSERT INTO users (name, email, password_hash, role)
             VALUES ('Dup Fan', 'constraint-test@krikbuzz.local', 'hashed', 'fan')`,
          ),
        (err: unknown) => (err as { code?: string }).code === '23505',
      );
      await client.query('ROLLBACK TO SAVEPOINT sp_email');

      // Invalid role must fail (23514)
      await client.query('SAVEPOINT sp_role');
      await assert.rejects(
        () =>
          client.query(
            `INSERT INTO users (name, email, password_hash, role)
             VALUES ('Bad Role', 'bad-role@krikbuzz.local', 'hashed', 'superadmin')`,
          ),
        (err: unknown) => (err as { code?: string }).code === '23514',
      );
      await client.query('ROLLBACK TO SAVEPOINT sp_role');

      await client.query(
        `INSERT INTO matches (id, title, status, current_innings)
         VALUES ('test-match-constraints', 'Test Match', 'live', 1)`,
      );

      // Unique (match_id, seq) on balls
      await client.query(
        `INSERT INTO balls (match_id, seq, innings, over_number, ball_in_over, batter, bowler, batter_runs, extras, is_wicket, is_legal)
         VALUES ('test-match-constraints', 1, 1, 0, 1, 'Batter A', 'Bowler B', 4, 0, false, true)`,
      );
      await client.query('SAVEPOINT sp_ball_seq');
      await assert.rejects(
        () =>
          client.query(
            `INSERT INTO balls (match_id, seq, innings, over_number, ball_in_over, batter, bowler, batter_runs, extras, is_wicket, is_legal)
             VALUES ('test-match-constraints', 1, 1, 0, 2, 'Batter A', 'Bowler B', 1, 0, false, true)`,
          ),
        (err: unknown) => (err as { code?: string }).code === '23505',
      );
      await client.query('ROLLBACK TO SAVEPOINT sp_ball_seq');

      // Unique (match_id, user_id, innings, over_number) & valid bucket on predictions
      await client.query(
        `INSERT INTO predictions (match_id, user_id, innings, over_number, bucket)
         VALUES ('test-match-constraints', $1, 1, 1, '6-10')`,
        [userId],
      );
      await client.query('SAVEPOINT sp_pred_dup');
      await assert.rejects(
        () =>
          client.query(
            `INSERT INTO predictions (match_id, user_id, innings, over_number, bucket)
             VALUES ('test-match-constraints', $1, 1, 1, '11+')`,
            [userId],
          ),
        (err: unknown) => (err as { code?: string }).code === '23505',
      );
      await client.query('ROLLBACK TO SAVEPOINT sp_pred_dup');

      await client.query('SAVEPOINT sp_pred_bucket');
      await assert.rejects(
        () =>
          client.query(
            `INSERT INTO predictions (match_id, user_id, innings, over_number, bucket)
             VALUES ('test-match-constraints', $1, 1, 2, '99+')`,
            [userId],
          ),
        (err: unknown) => (err as { code?: string }).code === '23514',
      );
      await client.query('ROLLBACK TO SAVEPOINT sp_pred_bucket');

      // Unique (match_id, ball_seq) on commentary
      await client.query(
        `INSERT INTO commentary (match_id, ball_seq, text)
         VALUES ('test-match-constraints', 1, 'Crisp drive through covers for four.')`,
      );
      await client.query('SAVEPOINT sp_commentary_dup');
      await assert.rejects(
        () =>
          client.query(
            `INSERT INTO commentary (match_id, ball_seq, text)
             VALUES ('test-match-constraints', 1, 'Duplicate commentary line.')`,
          ),
        (err: unknown) => (err as { code?: string }).code === '23505',
      );
      await client.query('ROLLBACK TO SAVEPOINT sp_commentary_dup');

      await client.query('ROLLBACK');
    } finally {
      client.release();
    }
  });
});
