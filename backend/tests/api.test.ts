import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import { WebSocket } from 'ws';
import { createApp } from '../src/app.js';
import { pool } from '../src/db/pool.js';
import { chatRateLimiter } from '../src/middleware/rateLimit.js';
import { persistBall } from '../src/services/matchService.js';
import { scorePredictionsForOver } from '../src/services/predictionService.js';
import { ballSimulator } from '../src/simulator/ballSimulator.js';
import { attachRealtimeServers, matchHub } from '../src/sockets/matchSocket.js';
import type { BallEvent } from '../src/types/index.js';

const TEST_RUN_ID = `${Date.now()}-${Math.floor(Math.random() * 10_000)}`;
const TEST_MATCH_ID = `test-match-${TEST_RUN_ID}`;
const FAN_EMAIL = `fan-${TEST_RUN_ID}@krikbuzz.local`;
const ADMIN_EMAIL = `admin-${TEST_RUN_ID}@krikbuzz.local`;

let server: http.Server;
let realtime: ReturnType<typeof attachRealtimeServers>;
let baseUrl: string;
let wsBaseUrl: string;
let fanToken = '';
let adminToken = '';

async function waitForWsMessages(
  url: string,
  expectedCount: number,
  timeoutMs = 5_000,
): Promise<{ ws: WebSocket; messages: Array<Record<string, unknown>> }> {
  const ws = new WebSocket(url);
  const messages: Array<Record<string, unknown>> = [];

  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Timed out waiting for ${expectedCount} WS messages (got ${messages.length})`));
    }, timeoutMs);

    ws.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });

    ws.on('message', (data) => {
      const parsed = JSON.parse(data.toString()) as Record<string, unknown>;
      if (parsed.type === 'ball') {
        messages.push(parsed);
        if (messages.length >= expectedCount) {
          clearTimeout(timer);
          resolve();
        }
      }
    });

    if (expectedCount === 0) {
      ws.on('open', () => {
        clearTimeout(timer);
        resolve();
      });
    }
  });

  return { ws, messages };
}

describe('Backend API & WebSocket contract tests (Step 6)', () => {
  before(async () => {
    process.env.NODE_ENV = 'test';
    chatRateLimiter.reset();

    await pool.query(
      `INSERT INTO matches (id, title, status, current_innings)
       VALUES ($1, 'Integration Test Match', 'live', 1)`,
      [TEST_MATCH_ID],
    );

    const app = createApp();
    server = http.createServer(app);
    realtime = attachRealtimeServers(server, 'http://localhost:3000');

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', resolve);
    });

    const { port } = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${port}`;
    wsBaseUrl = `ws://127.0.0.1:${port}`;
  });

  after(async () => {
    ballSimulator.stopAll();
    await realtime.close();
    if (server.listening) {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    }

    await pool.query(`DELETE FROM matches WHERE id = $1`, [TEST_MATCH_ID]);
    await pool.query(`DELETE FROM users WHERE email IN ($1, $2)`, [FAN_EMAIL, ADMIN_EMAIL]);
    await pool.end();
  });

  it('supports signup, password hashing, login, and server-side role enforcement', async () => {
    // 1. Signup fan
    const signupRes = await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'Test Fan',
        email: FAN_EMAIL,
        password: 'password123',
      }),
    });
    assert.equal(signupRes.status, 201);
    const signupBody = (await signupRes.json()) as {
      token: string;
      user: { id: string; email: string; role: string };
    };
    assert.ok(signupBody.token);
    assert.equal(signupBody.user.email, FAN_EMAIL);
    assert.equal(signupBody.user.role, 'fan');
    fanToken = signupBody.token;

    // Verify password is hashed (never plaintext)
    const dbUser = await pool.query<{ password_hash: string }>(
      `SELECT password_hash FROM users WHERE email = $1`,
      [FAN_EMAIL],
    );
    assert.notEqual(dbUser.rows[0]?.password_hash, 'password123');
    assert.ok(dbUser.rows[0]?.password_hash.startsWith('$2'));

    // Duplicate signup fails with 409
    const dupRes = await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'Test Fan',
        email: FAN_EMAIL,
        password: 'password123',
      }),
    });
    assert.equal(dupRes.status, 409);

    // 2. Login fan
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: FAN_EMAIL, password: 'password123' }),
    });
    assert.equal(loginRes.status, 200);
    const loginBody = (await loginRes.json()) as { token: string; user: { role: string } };
    assert.ok(loginBody.token);
    assert.equal(loginBody.user.role, 'fan');

    // Wrong password -> 401
    const badLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: FAN_EMAIL, password: 'wrongpassword' }),
    });
    assert.equal(badLoginRes.status, 401);

    // 3. Create admin user and promote in DB
    const adminSignupRes = await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'Test Admin',
        email: ADMIN_EMAIL,
        password: 'adminpassword123',
      }),
    });
    assert.equal(adminSignupRes.status, 201);
    await pool.query(`UPDATE users SET role = 'admin' WHERE email = $1`, [ADMIN_EMAIL]);

    const adminLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: ADMIN_EMAIL, password: 'adminpassword123' }),
    });
    assert.equal(adminLoginRes.status, 200);
    adminToken = ((await adminLoginRes.json()) as { token: string }).token;

    // 4. Fan cannot invoke admin-only simulate endpoint (403)
    const fanSimRes = await fetch(`${baseUrl}/api/matches/${TEST_MATCH_ID}/simulate`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${fanToken}`,
      },
      body: JSON.stringify({ action: 'once' }),
    });
    assert.equal(fanSimRes.status, 403);

    // 5. Admin can invoke simulate endpoint (200)
    const adminSimRes = await fetch(`${baseUrl}/api/matches/${TEST_MATCH_ID}/simulate`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ action: 'once' }),
    });
    assert.equal(adminSimRes.status, 200);
    const simBody = (await adminSimRes.json()) as { ball: BallEvent };
    assert.equal(simBody.ball.type, 'ball');
    assert.equal(simBody.ball.seq, 1);
  });

  it('enforces predictions (one per over, lock after start) and updates leaderboard', async () => {
    // Over 0 already has seq 1 bowled -> prediction for over 0 must be locked (409)
    const lockedRes = await fetch(`${baseUrl}/api/matches/${TEST_MATCH_ID}/predictions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${fanToken}`,
      },
      body: JSON.stringify({ innings: 1, over: 0, bucket: '6-10' }),
    });
    assert.equal(lockedRes.status, 409);

    // Predict future over 1 -> 201
    const predRes = await fetch(`${baseUrl}/api/matches/${TEST_MATCH_ID}/predictions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${fanToken}`,
      },
      body: JSON.stringify({ innings: 1, over: 1, bucket: '6-10' }),
    });
    assert.equal(predRes.status, 201);

    // Duplicate prediction for over 1 -> 409
    const dupPredRes = await fetch(`${baseUrl}/api/matches/${TEST_MATCH_ID}/predictions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${fanToken}`,
      },
      body: JSON.stringify({ innings: 1, over: 1, bucket: '11+' }),
    });
    assert.equal(dupPredRes.status, 409);

    // Persist 2 balls in over 1 totaling 8 runs (bucket 6-10 -> exact 10 points)
    await persistBall({
      matchId: TEST_MATCH_ID,
      innings: 1,
      over: 1,
      ballInOver: 1,
      batter: 'V. Kohli',
      bowler: 'M. Starc',
      runs: 4,
      extras: 0,
      extraType: null,
      isWicket: false,
    });
    await persistBall({
      matchId: TEST_MATCH_ID,
      innings: 1,
      over: 1,
      ballInOver: 2,
      batter: 'V. Kohli',
      bowler: 'M. Starc',
      runs: 4,
      extras: 0,
      extraType: null,
      isWicket: false,
    });

    const scoredCount = await scorePredictionsForOver(TEST_MATCH_ID, 1, 1);
    assert.equal(scoredCount, 1);

    const lbRes = await fetch(`${baseUrl}/api/matches/${TEST_MATCH_ID}/leaderboard`);
    assert.equal(lbRes.status, 200);
    const lbBody = (await lbRes.json()) as {
      leaderboard: Array<{ name: string; points: number; rank: number }>;
    };
    assert.equal(lbBody.leaderboard.length, 1);
    assert.equal(lbBody.leaderboard[0]?.name, 'Test Fan');
    assert.equal(lbBody.leaderboard[0]?.points, 10);
    assert.equal(lbBody.leaderboard[0]?.rank, 1);
  });

  it('supports match list, ball history since seq, and WebSocket live + reconnect replay', async () => {
    const matchesRes = await fetch(`${baseUrl}/api/matches`);
    assert.equal(matchesRes.status, 200);
    const matchesBody = (await matchesRes.json()) as { matches: Array<{ id: string }> };
    assert.ok(matchesBody.matches.some((m) => m.id === TEST_MATCH_ID));

    const ballsRes = await fetch(`${baseUrl}/api/matches/${TEST_MATCH_ID}/balls?since=1`);
    assert.equal(ballsRes.status, 200);
    const ballsBody = (await ballsRes.json()) as { balls: BallEvent[] };
    assert.equal(ballsBody.balls.length, 2);
    assert.deepEqual(
      ballsBody.balls.map((b) => b.seq),
      [2, 3],
    );

    // Connect WS with since=1 -> should replay seq 2 & 3, then receive live seq 4 within 1s
    const { ws, messages } = await waitForWsMessages(
      `${wsBaseUrl}/ws?matchId=${TEST_MATCH_ID}&since=1`,
      2,
    );
    assert.deepEqual(
      messages.map((m) => m.seq),
      [2, 3],
    );

    const livePromise = new Promise<Record<string, unknown>>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Timed out waiting for live ball')), 2_000);
      ws.once('message', (data) => {
        clearTimeout(timer);
        resolve(JSON.parse(data.toString()) as Record<string, unknown>);
      });
    });

    const ball4 = await persistBall({
      matchId: TEST_MATCH_ID,
      innings: 1,
      over: 1,
      ballInOver: 3,
      batter: 'V. Kohli',
      bowler: 'M. Starc',
      runs: 6,
      extras: 0,
      extraType: null,
      isWicket: false,
    });
    const broadcastStart = Date.now();
    matchHub.broadcastBall(ball4);

    const liveMsg = await livePromise;
    assert.equal(liveMsg.type, 'ball');
    assert.equal(liveMsg.seq, 4);
    assert.ok(Date.now() - broadcastStart < 1_000, 'Live ball delivery exceeded 1 second');
    ws.close();

    // Simulate reconnect with since=2 -> must replay 3 and 4 in order with no duplicates
    const reconnect = await waitForWsMessages(
      `${wsBaseUrl}/ws?matchId=${TEST_MATCH_ID}&since=2`,
      2,
    );
    assert.deepEqual(
      reconnect.messages.map((m) => m.seq),
      [3, 4],
    );
    reconnect.ws.close();
  });

  it('enforces chat moderation (422) and rate limiting (5 per 10s -> 429)', async () => {
    chatRateLimiter.reset();

    // Abusive message -> 422
    const abusiveRes = await fetch(`${baseUrl}/api/matches/${TEST_MATCH_ID}/chat`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${fanToken}`,
      },
      body: JSON.stringify({ text: 'This umpire is a fucking asshole' }),
    });
    assert.equal(abusiveRes.status, 422);

    // 4 more valid messages (total 5 requests in window) -> 201
    for (let i = 1; i <= 4; i++) {
      const okRes = await fetch(`${baseUrl}/api/matches/${TEST_MATCH_ID}/chat`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${fanToken}`,
        },
        body: JSON.stringify({ text: `Great shot #${i}!` }),
      });
      assert.equal(okRes.status, 201);
    }

    // 6th request within 10s -> 429
    const limitedRes = await fetch(`${baseUrl}/api/matches/${TEST_MATCH_ID}/chat`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${fanToken}`,
      },
      body: JSON.stringify({ text: 'One message too many!' }),
    });
    assert.equal(limitedRes.status, 429);
  });

  it('answers grounded Ask-the-match questions and refuses unsupported ones', async () => {
    const topRes = await fetch(`${baseUrl}/api/matches/${TEST_MATCH_ID}/ask`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${fanToken}`,
      },
      body: JSON.stringify({ question: 'Who is the top scorer?' }),
    });
    assert.equal(topRes.status, 200);
    const topBody = (await topRes.json()) as { answer: string };
    assert.ok(topBody.answer.includes('V. Kohli'));

    const unknownRes = await fetch(`${baseUrl}/api/matches/${TEST_MATCH_ID}/ask`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${fanToken}`,
      },
      body: JSON.stringify({ question: 'Who won the coin toss and what is the stadium temperature?' }),
    });
    assert.equal(unknownRes.status, 200);
    const unknownBody = (await unknownRes.json()) as { answer: string };
    assert.ok(unknownBody.answer.toLowerCase().includes('cannot answer'));
  });
});
