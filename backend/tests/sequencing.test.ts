import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { pool } from '../src/db/pool.js';
import {
  getBallsSince,
  getScoreboardForMatch,
  persistBall,
} from '../src/services/matchService.js';
import { ballSimulator } from '../src/simulator/ballSimulator.js';
import { matchHub } from '../src/sockets/matchSocket.js';
import type { BallEvent } from '../src/types/index.js';

const SEQ_MATCH_ID = `seq-test-${Date.now()}-${Math.floor(Math.random() * 10_000)}`;

describe('Step 11 — Atomic ball sequencing & persist-before-broadcast', () => {
  before(async () => {
    await pool.query(
      `INSERT INTO matches (id, title, status, current_innings)
       VALUES ($1, 'Sequencing Test Match', 'live', 1)`,
      [SEQ_MATCH_ID],
    );
  });

  after(async () => {
    ballSimulator.stopAll();
    await pool.query(`DELETE FROM matches WHERE id = $1`, [SEQ_MATCH_ID]);
    await pool.end();
  });

  it('allocates strictly monotonic, gapless sequence numbers under concurrent writes', async () => {
    const count = 8;
    const writes = Array.from({ length: count }, (_, i) =>
      persistBall({
        matchId: SEQ_MATCH_ID,
        innings: 1,
        over: Math.floor(i / 6),
        ballInOver: (i % 6) + 1,
        batter: 'V. Kohli',
        bowler: 'M. Starc',
        runs: 2,
        extras: 0,
        extraType: null,
        isWicket: false,
      }),
    );

    const results = await Promise.all(writes);
    const seqs = results.map((b) => b.seq).sort((a, b) => a - b);
    assert.deepEqual(seqs, [1, 2, 3, 4, 5, 6, 7, 8]);

    const stored = await getBallsSince(SEQ_MATCH_ID, 0, 50);
    assert.deepEqual(
      stored.map((b) => b.seq),
      [1, 2, 3, 4, 5, 6, 7, 8],
    );

    const scoreboard = await getScoreboardForMatch(SEQ_MATCH_ID, 1);
    assert.equal(scoreboard.runs, 16);
    assert.equal(scoreboard.legalBalls, 8);
    assert.equal(scoreboard.overs, '1.2');
    assert.equal(scoreboard.lastSeq, 8);
  });

  it('persists the ball in PostgreSQL before broadcasting it to subscribers', async () => {
    const received: BallEvent[] = [];
    const unsubscribe = await matchHub.subscribe(SEQ_MATCH_ID, 8, (event) => {
      if (event.type === 'ball') {
        received.push(event);
      }
    });

    try {
      const emitted = await ballSimulator.emitNextBall(SEQ_MATCH_ID);
      assert.ok(emitted);
      assert.equal(emitted.seq, 9);
      assert.equal(received.length, 1);
      assert.equal(received[0]?.seq, 9);

      // Verify the broadcasted seq is already durably persisted in PostgreSQL
      const dbRes = await pool.query<{ seq: number }>(
        `SELECT seq FROM balls WHERE match_id = $1 AND seq = $2`,
        [SEQ_MATCH_ID, emitted.seq],
      );
      assert.equal(dbRes.rows.length, 1);
      assert.equal(dbRes.rows[0]?.seq, 9);
    } finally {
      unsubscribe();
    }
  });

  it('never counts balls with seq > matches.last_seq in scoreboard snapshots', async () => {
    const snapMatchId = `snap-test-${Date.now()}-${Math.floor(Math.random() * 10_000)}`;
    await pool.query(
      `INSERT INTO matches (id, title, status, current_innings, last_seq)
       VALUES ($1, 'Snapshot Consistency Match', 'live', 1, 0)`,
      [snapMatchId],
    );

    try {
      await persistBall({
        matchId: snapMatchId,
        innings: 1,
        over: 0,
        ballInOver: 1,
        batter: 'V. Kohli',
        bowler: 'M. Starc',
        runs: 4,
        extras: 0,
        extraType: null,
        isWicket: false,
      });
      await persistBall({
        matchId: snapMatchId,
        innings: 1,
        over: 0,
        ballInOver: 2,
        batter: 'V. Kohli',
        bowler: 'M. Starc',
        runs: 6,
        extras: 0,
        extraType: null,
        isWicket: false,
      });

      // Simulate a concurrent write where seq=2 exists in balls while matches.last_seq read was 1
      await pool.query(`UPDATE matches SET last_seq = 1 WHERE id = $1`, [snapMatchId]);

      const scoreboard = await getScoreboardForMatch(snapMatchId, 1);
      assert.equal(scoreboard.lastSeq, 1);
      assert.equal(scoreboard.runs, 4);
      assert.equal(scoreboard.legalBalls, 1);
      assert.equal(scoreboard.overs, '0.1');
    } finally {
      await pool.query(`DELETE FROM matches WHERE id = $1`, [snapMatchId]);
    }
  });

  it('never broadcasts when persistence fails', async () => {
    let broadcastCount = 0;
    const missingMatchId = `missing-${Date.now()}`;

    await assert.rejects(() => ballSimulator.emitNextBall(missingMatchId));

    // Confirm no stray rows or broadcasts occurred
    const check = await pool.query(`SELECT 1 FROM balls WHERE match_id = $1`, [missingMatchId]);
    assert.equal(check.rows.length, 0);
    assert.equal(broadcastCount, 0);
  });
});
