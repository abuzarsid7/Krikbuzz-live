import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import { WebSocket } from 'ws';
import { createApp } from '../src/app.js';
import { pool } from '../src/db/pool.js';
import { persistBall } from '../src/services/matchService.js';
import { attachRealtimeServers, matchHub } from '../src/sockets/matchSocket.js';
import type { BallEvent } from '../src/types/index.js';

const RECONNECT_MATCH_ID = `reconnect-test-${Date.now()}-${Math.floor(Math.random() * 10_000)}`;

let server: http.Server;
let realtime: ReturnType<typeof attachRealtimeServers>;
let wsBaseUrl: string;

async function emitTestBall(ballInOver: number, over = 0): Promise<BallEvent> {
  const ball = await persistBall({
    matchId: RECONNECT_MATCH_ID,
    innings: 1,
    over,
    ballInOver,
    batter: 'V. Kohli',
    bowler: 'M. Starc',
    runs: 1,
    extras: 0,
    extraType: null,
    isWicket: false,
  });
  matchHub.broadcastBall(ball);
  return ball;
}

describe('Step 12 & 14 — Race-free reconnect replay & 50-client fan-out', () => {
  before(async () => {
    await pool.query(
      `INSERT INTO matches (id, title, status, current_innings)
       VALUES ($1, 'Reconnect Replay Test Match', 'live', 1)`,
      [RECONNECT_MATCH_ID],
    );

    const app = createApp();
    server = http.createServer(app);
    realtime = attachRealtimeServers(server, 'http://localhost:3000');

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', resolve);
    });

    const { port } = server.address() as AddressInfo;
    wsBaseUrl = `ws://127.0.0.1:${port}`;
  });

  after(async () => {
    await realtime.close();
    if (server.listening) {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    }
    await pool.query(`DELETE FROM matches WHERE id = $1`, [RECONNECT_MATCH_ID]);
    await pool.end();
  });

  it('buffers live balls arriving mid-replay without gaps or duplicates', async () => {
    // Seed balls 1, 2, 3
    await emitTestBall(1);
    await emitTestBall(2);
    await emitTestBall(3);

    const receivedSeqs: number[] = [];

    // Start subscribing while concurrently persisting & broadcasting balls 4 and 5
    const subscribePromise = matchHub.subscribe(RECONNECT_MATCH_ID, 0, (event) => {
      if (event.type === 'ball') {
        receivedSeqs.push(event.seq);
      }
    });

    const live4Promise = emitTestBall(4);
    const live5Promise = emitTestBall(5);

    const [unsubscribe] = await Promise.all([subscribePromise, live4Promise, live5Promise]);
    try {
      assert.deepEqual(receivedSeqs, [1, 2, 3, 4, 5]);
    } finally {
      unsubscribe();
    }
  });

  it('replays missed balls on WebSocket reconnect and transitions cleanly to live events', async () => {
    // Balls 6, 7, 8 occur while client is disconnected (last seen seq = 5)
    await emitTestBall(6);
    await emitTestBall(1, 1);
    await emitTestBall(2, 1);

    const ws = new WebSocket(`${wsBaseUrl}/ws?matchId=${RECONNECT_MATCH_ID}&since=5`);
    const receivedSeqs: number[] = [];

    try {
      // Wait for replayed balls 6, 7, 8
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error(`Expected 3 replayed balls, got ${receivedSeqs.join(',')}`)),
          5_000,
        );
        ws.on('error', (err) => {
          clearTimeout(timer);
          reject(err);
        });
        ws.on('message', (raw) => {
          const msg = JSON.parse(raw.toString()) as { type?: string; seq?: number };
          if (msg.type === 'ball' && typeof msg.seq === 'number') {
            receivedSeqs.push(msg.seq);
            if (receivedSeqs.length === 3) {
              clearTimeout(timer);
              resolve();
            }
          }
        });
      });

      assert.deepEqual(receivedSeqs, [6, 7, 8]);

      // Now emit live ball 9 and confirm seamless transition with no duplicates
      const live9Promise = new Promise<number>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Timed out waiting for live ball 9')), 2_000);
        ws.once('message', (raw) => {
          clearTimeout(timer);
          const msg = JSON.parse(raw.toString()) as { type?: string; seq?: number };
          resolve(msg.seq ?? -1);
        });
      });

      await emitTestBall(3, 1);
      const seq9 = await live9Promise;
      assert.equal(seq9, 9);
    } finally {
      ws.close();
    }
  });

  it('delivers a live ball to 50 concurrent WebSocket clients within 1 second (PRD M3)', async () => {
    const CLIENT_COUNT = 50;
    const clients: WebSocket[] = [];

    try {
      // Connect 50 clients at since=9 (caught up)
      await Promise.all(
        Array.from({ length: CLIENT_COUNT }, async () => {
          const ws = new WebSocket(`${wsBaseUrl}/ws?matchId=${RECONNECT_MATCH_ID}&since=9`);
          clients.push(ws);
          await new Promise<void>((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error('WS open timeout')), 5_000);
            ws.once('open', () => {
              clearTimeout(timer);
              resolve();
            });
            ws.once('error', (err) => {
              clearTimeout(timer);
              reject(err);
            });
          });
        }),
      );

      // Wait deterministically until all 50 clients finish initial replay setup
      const readyDeadline = Date.now() + 15_000;
      while (matchHub.getLiveSubscriberCount(RECONNECT_MATCH_ID) < CLIENT_COUNT) {
        if (Date.now() > readyDeadline) {
          throw new Error(
            `Timed out waiting for ${CLIENT_COUNT} live subscribers (got ${matchHub.getLiveSubscriberCount(RECONNECT_MATCH_ID)})`,
          );
        }
        await new Promise((r) => setTimeout(r, 50));
      }

      const ball10 = await persistBall({
        matchId: RECONNECT_MATCH_ID,
        innings: 1,
        over: 1,
        ballInOver: 4,
        batter: 'V. Kohli',
        bowler: 'M. Starc',
        runs: 6,
        extras: 0,
        extraType: null,
        isWicket: false,
      });

      const receivePromises = clients.map(
        (ws) =>
          new Promise<number>((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error('Client missed ball 10')), 2_000);
            ws.once('message', (raw) => {
              const elapsed = Date.now() - broadcastStart;
              clearTimeout(timer);
              const msg = JSON.parse(raw.toString()) as { type?: string; seq?: number };
              assert.equal(msg.type, 'ball');
              assert.equal(msg.seq, 10);
              resolve(elapsed);
            });
          }),
      );

      const broadcastStart = Date.now();
      matchHub.broadcastBall(ball10);

      const latencies = await Promise.all(receivePromises);
      const maxLatencyMs = Math.max(...latencies);
      assert.equal(latencies.length, CLIENT_COUNT);
      assert.ok(
        maxLatencyMs < 1_000,
        `Expected all 50 clients < 1000ms, max was ${maxLatencyMs}ms`,
      );
    } finally {
      for (const ws of clients) {
        ws.close();
      }
    }
  });
});
