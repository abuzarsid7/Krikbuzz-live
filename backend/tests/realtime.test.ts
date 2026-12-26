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

const MATCH_ID = `realtime-step14-${Date.now()}-${Math.floor(Math.random() * 100_000)}`;

let server: http.Server;
let realtime: ReturnType<typeof attachRealtimeServers>;
let wsBaseUrl = '';

interface TrackedClient {
  ws: WebSocket;
  seqs: number[];
  waitForCount: (targetCount: number, timeoutMs?: number) => Promise<void>;
  close: () => Promise<void>;
}

async function connectClient(matchId: string, since: number): Promise<TrackedClient> {
  const ws = new WebSocket(`${wsBaseUrl}/ws?matchId=${encodeURIComponent(matchId)}&since=${since}`);
  const seqs: number[] = [];
  const waiters: Array<{ target: number; resolve: () => void }> = [];

  ws.on('message', (raw) => {
    const msg = JSON.parse(raw.toString()) as { type?: string; seq?: number };
    if (msg.type === 'ball' && typeof msg.seq === 'number') {
      seqs.push(msg.seq);
      for (let i = waiters.length - 1; i >= 0; i--) {
        const waiter = waiters[i]!;
        if (seqs.length >= waiter.target) {
          waiters.splice(i, 1);
          waiter.resolve();
        }
      }
    }
  });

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

  const waitForCount = async (targetCount: number, timeoutMs = 5_000): Promise<void> => {
    if (seqs.length >= targetCount) {
      return;
    }
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(
        () =>
          reject(
            new Error(`Timed out waiting for ${targetCount} balls (received [${seqs.join(', ')}])`),
          ),
        timeoutMs,
      );
      waiters.push({
        target: targetCount,
        resolve: () => {
          clearTimeout(timer);
          resolve();
        },
      });
    });
  };

  const close = async (): Promise<void> => {
    if (ws.readyState === WebSocket.CLOSED) {
      return;
    }
    await new Promise<void>((resolve) => {
      ws.once('close', () => resolve());
      ws.close();
    });
  };

  return { ws, seqs, waitForCount, close };
}

async function waitForLiveSubscribers(
  matchId: string,
  expectedCount: number,
  timeoutMs = 15_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (matchHub.getLiveSubscriberCount(matchId) < expectedCount) {
    if (Date.now() > deadline) {
      throw new Error(
        `Timed out waiting for ${expectedCount} live subscribers (got ${matchHub.getLiveSubscriberCount(matchId)})`,
      );
    }
    await new Promise((r) => setTimeout(r, 50));
  }
}

async function emitBall(over: number, ballInOver: number, runs = 1): Promise<BallEvent> {
  const ball = await persistBall({
    matchId: MATCH_ID,
    innings: 1,
    over,
    ballInOver,
    batter: 'V. Kohli',
    bowler: 'P. Cummins',
    runs,
    extras: 0,
    extraType: null,
    isWicket: false,
  });
  matchHub.broadcastBall(ball);
  return ball;
}

describe('Step 14 — Realtime behaviour, disconnect/reconnect recovery & 50-client latency', () => {
  before(async () => {
    process.env.NODE_ENV = 'test';
    await pool.query(
      `INSERT INTO matches (id, title, status, current_innings)
       VALUES ($1, 'Step 14 Realtime Test Match', 'live', 1)`,
      [MATCH_ID],
    );

    const app = createApp();
    server = http.createServer(app);
    realtime = attachRealtimeServers(server, 'http://localhost:5173');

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
    await pool.query(`DELETE FROM matches WHERE id = $1`, [MATCH_ID]);
    await pool.end();
  });

  it('delivers every ball to multiple clients, recovers missed balls on disconnect/reconnect in order with zero duplicates, and resumes live delivery', async () => {
    const clientA = await connectClient(MATCH_ID, 0);
    const clientB = await connectClient(MATCH_ID, 0);
    await waitForLiveSubscribers(MATCH_ID, 2);

    try {
      // 1. Emit balls 1 & 2 while both clients are connected
      await emitBall(0, 1, 1);
      await emitBall(0, 2, 4);

      await Promise.all([clientA.waitForCount(2), clientB.waitForCount(2)]);
      assert.deepEqual(clientA.seqs, [1, 2]);
      assert.deepEqual(clientB.seqs, [1, 2]);

      // 2. Disconnect Client B at last received seq = 2
      const lastSeqB = clientB.seqs[clientB.seqs.length - 1]!;
      assert.equal(lastSeqB, 2);
      await clientB.close();

      // 3. Emit balls 3, 4, 5 while Client B is offline
      await emitBall(0, 3, 0);
      await emitBall(0, 4, 2);
      await emitBall(0, 5, 6);

      // Client A stays live and receives all 3 immediately
      await clientA.waitForCount(5);
      assert.deepEqual(clientA.seqs, [1, 2, 3, 4, 5]);

      // 4. Reconnect Client B using its last received seq = 2
      const clientBReconnected = await connectClient(MATCH_ID, lastSeqB);
      try {
        // Confirm all missed balls [3, 4, 5] arrive in strict order with no duplicates
        await clientBReconnected.waitForCount(3);
        assert.deepEqual(clientBReconnected.seqs, [3, 4, 5]);
        await waitForLiveSubscribers(MATCH_ID, 2);

        // 5. Emit live balls 6 & 7 -> both clients stay in sync with zero duplicates/gaps
        await emitBall(0, 6, 1);
        await emitBall(1, 1, 4);

        await Promise.all([clientA.waitForCount(7), clientBReconnected.waitForCount(5)]);
        assert.deepEqual(clientA.seqs, [1, 2, 3, 4, 5, 6, 7]);
        assert.deepEqual([...clientB.seqs, ...clientBReconnected.seqs], [1, 2, 3, 4, 5, 6, 7]);
      } finally {
        await clientBReconnected.close();
      }
    } finally {
      await clientA.close();
      await clientB.close();
    }
  });

  it('rejects WebSocket connections with an invalid auth token (HTTP 401)', async () => {
    await assert.rejects(async () => {
      await new Promise<void>((resolve, reject) => {
        const ws = new WebSocket(`${wsBaseUrl}/ws?matchId=${MATCH_ID}&token=invalid.jwt.token`);
        ws.once('open', () => {
          ws.close();
          resolve();
        });
        ws.once('unexpected-response', (_req, res) => {
          assert.equal(res.statusCode, 401);
          reject(new Error(`Rejected with ${res.statusCode}`));
        });
        ws.once('error', reject);
      });
    }, /Rejected with 401/);
  });

  it('delivers consecutive live balls to 50 concurrent clients within the 1-second target', async () => {
    const CLIENT_COUNT = 50;
    const BALLS_TO_EMIT = 3;
    const CURRENT_SEQ = 7;

    const clients: WebSocket[] = [];
    const perClientReceived: Array<Array<{ seq: number; receivedAt: number }>> = Array.from(
      { length: CLIENT_COUNT },
      () => [],
    );

    try {
      // Connect 50 clients caught up at since=7
      await Promise.all(
        Array.from({ length: CLIENT_COUNT }, async (_, idx) => {
          const ws = new WebSocket(`${wsBaseUrl}/ws?matchId=${MATCH_ID}&since=${CURRENT_SEQ}`);
          clients.push(ws);
          ws.on('message', (raw) => {
            const receivedAt = Date.now();
            const msg = JSON.parse(raw.toString()) as { type?: string; seq?: number };
            if (msg.type === 'ball' && typeof msg.seq === 'number') {
              perClientReceived[idx]!.push({ seq: msg.seq, receivedAt });
            }
          });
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

      // Ensure all 50 clients have completed initial replay and are in live mode
      await waitForLiveSubscribers(MATCH_ID, CLIENT_COUNT);

      const broadcastTimestamps = new Map<number, number>();
      const expectedSeqs: number[] = [];

      for (let i = 0; i < BALLS_TO_EMIT; i++) {
        const ball = await persistBall({
          matchId: MATCH_ID,
          innings: 1,
          over: 1,
          ballInOver: 2 + i,
          batter: 'V. Kohli',
          bowler: 'P. Cummins',
          runs: i === 2 ? 6 : 1,
          extras: 0,
          extraType: null,
          isWicket: false,
        });
        expectedSeqs.push(ball.seq);

        const waitAllClients = Promise.all(
          clients.map(
            (ws, idx) =>
              new Promise<void>((resolve, reject) => {
                if (perClientReceived[idx]!.length >= i + 1) {
                  resolve();
                  return;
                }
                const timer = setTimeout(
                  () => reject(new Error(`Client ${idx} missed ball seq=${ball.seq}`)),
                  2_000,
                );
                const onMsg = (raw: Buffer) => {
                  const msg = JSON.parse(raw.toString()) as { type?: string; seq?: number };
                  if (msg.type === 'ball' && msg.seq === ball.seq) {
                    clearTimeout(timer);
                    ws.off('message', onMsg);
                    resolve();
                  }
                };
                ws.on('message', onMsg);
              }),
          ),
        );

        broadcastTimestamps.set(ball.seq, Date.now());
        matchHub.broadcastBall(ball);
        await waitAllClients;
      }

      const latencies: number[] = [];
      for (let idx = 0; idx < CLIENT_COUNT; idx++) {
        const entries = perClientReceived[idx]!;
        assert.deepEqual(
          entries.map((e) => e.seq),
          expectedSeqs,
          `Client ${idx} received wrong sequence`,
        );
        for (const entry of entries) {
          const sentAt = broadcastTimestamps.get(entry.seq)!;
          latencies.push(entry.receivedAt - sentAt);
        }
      }

      latencies.sort((a, b) => a - b);
      const maxLatencyMs = latencies[latencies.length - 1]!;
      const p95LatencyMs = latencies[Math.floor(latencies.length * 0.95)]!;
      const avgLatencyMs = Math.round(
        latencies.reduce((sum, val) => sum + val, 0) / latencies.length,
      );

      assert.equal(latencies.length, CLIENT_COUNT * BALLS_TO_EMIT);
      assert.ok(
        maxLatencyMs < 1_000,
        `50-client delivery exceeded 1000ms target (avg=${avgLatencyMs}ms, p95=${p95LatencyMs}ms, max=${maxLatencyMs}ms)`,
      );
    } finally {
      for (const ws of clients) {
        ws.close();
      }
    }
  });
});
