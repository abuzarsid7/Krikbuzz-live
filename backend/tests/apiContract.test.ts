import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../src/app.js';
import { pool } from '../src/db/pool.js';
import { chatRateLimiter } from '../src/middleware/rateLimit.js';
import { persistBall } from '../src/services/matchService.js';
import { scorePredictionsForOver } from '../src/services/predictionService.js';
import { ballSimulator } from '../src/simulator/ballSimulator.js';
import { attachRealtimeServers } from '../src/sockets/matchSocket.js';
import type { BallEvent } from '../src/types/index.js';

const RUN_ID = `${Date.now()}-${Math.floor(Math.random() * 100_000)}`;
const MATCH_ID = `contract-match-${RUN_ID}`;
const MISSING_MATCH_ID = `nonexistent-match-${RUN_ID}`;
const FAN_EMAIL = `contract-fan-${RUN_ID}@krikbuzz.local`;
const ADMIN_EMAIL = `contract-admin-${RUN_ID}@krikbuzz.local`;

let server: http.Server;
let realtime: ReturnType<typeof attachRealtimeServers>;
let baseUrl = '';
let fanToken = '';
let adminToken = '';

interface ErrorEnvelope {
  error: string;
  code?: string;
  details?: unknown;
}

function assertErrorEnvelope(body: unknown, expectedCode?: string): void {
  const err = body as ErrorEnvelope;
  assert.ok(err && typeof err === 'object');
  assert.equal(typeof err.error, 'string');
  assert.ok(err.error.length > 0);
  if (expectedCode) {
    assert.equal(err.code, expectedCode);
  }
}

async function jsonRequest(
  path: string,
  options: {
    method?: string;
    token?: string;
    headers?: Record<string, string>;
    body?: unknown;
    rawBody?: string;
  } = {},
): Promise<{ status: number; body: unknown }> {
  const headers: Record<string, string> = { ...(options.headers ?? {}) };
  if (options.token) {
    headers.authorization = `Bearer ${options.token}`;
  }
  let body: string | undefined;
  if (options.rawBody !== undefined) {
    headers['content-type'] = headers['content-type'] ?? 'application/json';
    body = options.rawBody;
  } else if (options.body !== undefined) {
    headers['content-type'] = headers['content-type'] ?? 'application/json';
    body = JSON.stringify(options.body);
  }

  const res = await fetch(`${baseUrl}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body,
  });

  const text = await res.text();
  let parsed: unknown = null;
  if (text) {
    parsed = JSON.parse(text);
  }
  return { status: res.status, body: parsed };
}

describe('Step 13 — Full API Contract Tests', () => {
  before(async () => {
    process.env.NODE_ENV = 'test';
    chatRateLimiter.reset();

    await pool.query(
      `INSERT INTO matches (id, title, status, current_innings)
       VALUES ($1, 'API Contract Test Match', 'live', 1)`,
      [MATCH_ID],
    );

    const app = createApp();
    server = http.createServer(app);
    realtime = attachRealtimeServers(server, 'http://localhost:5173');

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', resolve);
    });

    const { port } = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${port}`;
  });

  after(async () => {
    ballSimulator.stopAll();
    await realtime.close();
    if (server.listening) {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    }

    await pool.query(`DELETE FROM matches WHERE id = $1`, [MATCH_ID]);
    await pool.query(`DELETE FROM users WHERE email IN ($1, $2)`, [FAN_EMAIL, ADMIN_EMAIL]);
    await pool.end();
  });

  it('GET /api/health returns exact { status: "ok" } without auth and unknown routes return 404', async () => {
    const health = await jsonRequest('/api/health');
    assert.equal(health.status, 200);
    assert.deepEqual(health.body, { status: 'ok' });

    const notFound = await jsonRequest('/api/nonexistent-route');
    assert.equal(notFound.status, 404);
    assertErrorEnvelope(notFound.body, 'NOT_FOUND');
  });

  it('validates signup & login payloads, response shapes, duplicate emails, and credentials', async () => {
    // Invalid signup payloads -> 400
    const badSignups = [
      {},
      { name: '', email: FAN_EMAIL, password: 'password123' },
      { name: 'Fan', email: 'not-an-email', password: 'password123' },
      { name: 'Fan', email: FAN_EMAIL, password: '123' },
    ];
    for (const payload of badSignups) {
      const res = await jsonRequest('/api/auth/signup', { method: 'POST', body: payload });
      assert.equal(res.status, 400);
      assertErrorEnvelope(res.body, 'VALIDATION_ERROR');
    }

    // Malformed JSON -> 400
    const malformed = await jsonRequest('/api/auth/signup', {
      method: 'POST',
      rawBody: '{"name": "Broken"',
    });
    assert.equal(malformed.status, 400);
    assertErrorEnvelope(malformed.body, 'INVALID_JSON');

    // Valid fan signup -> 201 with { token, user } and no password leak
    const signup = await jsonRequest('/api/auth/signup', {
      method: 'POST',
      body: { name: 'Contract Fan', email: FAN_EMAIL, password: 'password123' },
    });
    assert.equal(signup.status, 201);
    const signupBody = signup.body as {
      token: string;
      user: Record<string, unknown>;
    };
    assert.equal(typeof signupBody.token, 'string');
    assert.ok(signupBody.token.length > 0);
    assert.equal(typeof signupBody.user.id, 'string');
    assert.equal(signupBody.user.name, 'Contract Fan');
    assert.equal(signupBody.user.email, FAN_EMAIL);
    assert.equal(signupBody.user.role, 'fan');
    assert.equal(typeof signupBody.user.createdAt, 'string');
    assert.equal('password' in signupBody.user, false);
    assert.equal('password_hash' in signupBody.user, false);
    assert.equal('passwordHash' in signupBody.user, false);
    fanToken = signupBody.token;

    // Duplicate email -> 409
    const duplicate = await jsonRequest('/api/auth/signup', {
      method: 'POST',
      body: { name: 'Contract Fan 2', email: FAN_EMAIL, password: 'password123' },
    });
    assert.equal(duplicate.status, 409);
    assertErrorEnvelope(duplicate.body, 'EMAIL_EXISTS');

    // Invalid login payloads -> 400
    for (const payload of [{}, { email: 'bad-email', password: 'x' }, { email: FAN_EMAIL }]) {
      const res = await jsonRequest('/api/auth/login', { method: 'POST', body: payload });
      assert.equal(res.status, 400);
      assertErrorEnvelope(res.body, 'VALIDATION_ERROR');
    }

    // Wrong password & unknown user -> 401
    const wrongPass = await jsonRequest('/api/auth/login', {
      method: 'POST',
      body: { email: FAN_EMAIL, password: 'wrongpassword' },
    });
    assert.equal(wrongPass.status, 401);
    assertErrorEnvelope(wrongPass.body, 'INVALID_CREDENTIALS');

    const unknownUser = await jsonRequest('/api/auth/login', {
      method: 'POST',
      body: { email: `missing-${RUN_ID}@krikbuzz.local`, password: 'password123' },
    });
    assert.equal(unknownUser.status, 401);
    assertErrorEnvelope(unknownUser.body, 'INVALID_CREDENTIALS');

    // Valid login -> 200 with { token, user }
    const login = await jsonRequest('/api/auth/login', {
      method: 'POST',
      body: { email: FAN_EMAIL, password: 'password123' },
    });
    assert.equal(login.status, 200);
    const loginBody = login.body as { token: string; user: Record<string, unknown> };
    assert.equal(typeof loginBody.token, 'string');
    assert.equal(loginBody.user.email, FAN_EMAIL);
    assert.equal(loginBody.user.role, 'fan');

    // GET /api/auth/me -> 200 with { user }
    const me = await jsonRequest('/api/auth/me', { token: fanToken });
    assert.equal(me.status, 200);
    const meBody = me.body as { user: Record<string, unknown> };
    assert.equal(meBody.user.email, FAN_EMAIL);
    assert.equal(meBody.user.role, 'fan');

    // Create & promote admin user for admin-only route contract tests
    const adminSignup = await jsonRequest('/api/auth/signup', {
      method: 'POST',
      body: { name: 'Contract Admin', email: ADMIN_EMAIL, password: 'adminpassword123' },
    });
    assert.equal(adminSignup.status, 201);
    await pool.query(`UPDATE users SET role = 'admin' WHERE email = $1`, [ADMIN_EMAIL]);

    const adminLogin = await jsonRequest('/api/auth/login', {
      method: 'POST',
      body: { email: ADMIN_EMAIL, password: 'adminpassword123' },
    });
    assert.equal(adminLogin.status, 200);
    adminToken = (adminLogin.body as { token: string }).token;
  });

  it('rejects unauthorized requests (missing, malformed, invalid token) with 401 on all protected routes', async () => {
    const protectedEndpoints: Array<{ method: string; path: string; body?: unknown }> = [
      { method: 'GET', path: '/api/auth/me' },
      {
        method: 'POST',
        path: `/api/matches/${MATCH_ID}/predictions`,
        body: { innings: 1, over: 1, bucket: '6-10' },
      },
      { method: 'GET', path: `/api/matches/${MATCH_ID}/predictions/me` },
      { method: 'POST', path: `/api/matches/${MATCH_ID}/chat`, body: { text: 'Hello' } },
      { method: 'POST', path: `/api/matches/${MATCH_ID}/ask`, body: { question: 'Top scorer?' } },
      { method: 'POST', path: `/api/matches/${MATCH_ID}/simulate`, body: { action: 'once' } },
    ];

    const invalidAuthHeaders: Array<Record<string, string>> = [
      {},
      { authorization: 'Token not-bearer' },
      { authorization: 'Bearer not-a-valid-jwt-token' },
    ];

    for (const endpoint of protectedEndpoints) {
      for (const headers of invalidAuthHeaders) {
        const res = await jsonRequest(endpoint.path, {
          method: endpoint.method,
          headers,
          body: endpoint.body,
        });
        assert.equal(
          res.status,
          401,
          `Expected 401 for ${endpoint.method} ${endpoint.path} with auth=${headers.authorization ?? 'none'}`,
        );
        assertErrorEnvelope(res.body);
      }
    }
  });

  it('verifies GET /api/matches, GET /api/matches/:id, and GET /api/matches/:id/balls shapes and validation', async () => {
    // Seed 2 balls in over 0
    await persistBall({
      matchId: MATCH_ID,
      innings: 1,
      over: 0,
      ballInOver: 1,
      batter: 'R. Sharma',
      bowler: 'J. Bumrah',
      runs: 4,
      extras: 0,
      extraType: null,
      isWicket: false,
    });
    await persistBall({
      matchId: MATCH_ID,
      innings: 1,
      over: 0,
      ballInOver: 2,
      batter: 'R. Sharma',
      bowler: 'J. Bumrah',
      runs: 1,
      extras: 0,
      extraType: null,
      isWicket: false,
    });

    // GET /api/matches
    const listRes = await jsonRequest('/api/matches');
    assert.equal(listRes.status, 200);
    const listBody = listRes.body as {
      matches: Array<{
        id: string;
        title: string;
        status: string;
        currentInnings: number;
        scoreboard: {
          runs: number;
          wickets: number;
          overs: string;
          legalBalls: number;
          runRate: number;
          lastSeq: number;
        };
      }>;
    };
    assert.ok(Array.isArray(listBody.matches));
    assert.ok(listBody.matches.some((m) => m.id === 'demo'), 'Expected seeded demo match');
    const matchEntry = listBody.matches.find((m) => m.id === MATCH_ID);
    assert.ok(matchEntry);
    assert.equal(matchEntry.scoreboard.runs, 5);
    assert.equal(matchEntry.scoreboard.wickets, 0);
    assert.equal(matchEntry.scoreboard.overs, '0.2');
    assert.equal(matchEntry.scoreboard.legalBalls, 2);
    assert.equal(matchEntry.scoreboard.lastSeq, 2);

    // GET /api/matches/:id
    const detailRes = await jsonRequest(`/api/matches/${MATCH_ID}`);
    assert.equal(detailRes.status, 200);
    const detailBody = detailRes.body as { match: { id: string; scoreboard: { runs: number } } };
    assert.equal(detailBody.match.id, MATCH_ID);
    assert.equal(detailBody.match.scoreboard.runs, 5);

    const missingDetail = await jsonRequest(`/api/matches/${MISSING_MATCH_ID}`);
    assert.equal(missingDetail.status, 404);
    assertErrorEnvelope(missingDetail.body, 'MATCH_NOT_FOUND');

    // GET /api/matches/:id/balls?since=1
    const ballsRes = await jsonRequest(`/api/matches/${MATCH_ID}/balls?since=1`);
    assert.equal(ballsRes.status, 200);
    const ballsBody = ballsRes.body as { balls: BallEvent[] };
    assert.equal(ballsBody.balls.length, 1);
    const b = ballsBody.balls[0]!;
    assert.equal(b.type, 'ball');
    assert.equal(b.seq, 2);
    assert.equal(b.matchId, MATCH_ID);
    assert.equal(b.innings, 1);
    assert.equal(b.over, 0);
    assert.equal(b.ballInOver, 2);
    assert.equal(b.batter, 'R. Sharma');
    assert.equal(b.bowler, 'J. Bumrah');
    assert.equal(b.runs, 1);
    assert.equal(b.extras, 0);
    assert.equal(b.extraType, null);
    assert.equal(b.isWicket, false);
    assert.equal(b.isLegal, true);

    // Invalid query params -> 400
    for (const query of ['?since=-1', '?since=abc', '?since=1.5', '?limit=0', '?limit=-5', '?limit=xyz']) {
      const bad = await jsonRequest(`/api/matches/${MATCH_ID}/balls${query}`);
      assert.equal(bad.status, 400, `Expected 400 for balls${query}`);
      assertErrorEnvelope(bad.body);
    }

    // Missing match -> 404
    const missingBalls = await jsonRequest(`/api/matches/${MISSING_MATCH_ID}/balls?since=0`);
    assert.equal(missingBalls.status, 404);
    assertErrorEnvelope(missingBalls.body, 'MATCH_NOT_FOUND');
  });

  it('verifies predictions (validation, lock, duplicate rejection) and leaderboard contract', async () => {
    // Invalid payloads -> 400
    const badPayloads = [
      {},
      { innings: 0, over: 2, bucket: '6-10' },
      { innings: 1, over: -1, bucket: '6-10' },
      { innings: 1, over: 2, bucket: '1-5' },
      { innings: 1, over: 2 },
    ];
    for (const payload of badPayloads) {
      const res = await jsonRequest(`/api/matches/${MATCH_ID}/predictions`, {
        method: 'POST',
        token: fanToken,
        body: payload,
      });
      assert.equal(res.status, 400);
      assertErrorEnvelope(res.body, 'VALIDATION_ERROR');
    }

    // Nonexistent match -> 404
    const missingPred = await jsonRequest(`/api/matches/${MISSING_MATCH_ID}/predictions`, {
      method: 'POST',
      token: fanToken,
      body: { innings: 1, over: 2, bucket: '6-10' },
    });
    assert.equal(missingPred.status, 404);
    assertErrorEnvelope(missingPred.body, 'MATCH_NOT_FOUND');

    // Already-started over (over 0 has balls) -> 409 OVER_LOCKED
    const locked = await jsonRequest(`/api/matches/${MATCH_ID}/predictions`, {
      method: 'POST',
      token: fanToken,
      body: { innings: 1, over: 0, bucket: '6-10' },
    });
    assert.equal(locked.status, 409);
    assertErrorEnvelope(locked.body, 'OVER_LOCKED');

    // Valid prediction for upcoming over 1 -> 201
    const created = await jsonRequest(`/api/matches/${MATCH_ID}/predictions`, {
      method: 'POST',
      token: fanToken,
      body: { innings: 1, over: 1, bucket: '0-5' },
    });
    assert.equal(created.status, 201);
    const createdBody = created.body as {
      prediction: {
        id: string;
        matchId: string;
        userId: string;
        innings: number;
        over: number;
        bucket: string;
        status: string;
        points: number;
        createdAt: string;
      };
    };
    assert.equal(typeof createdBody.prediction.id, 'string');
    assert.equal(createdBody.prediction.matchId, MATCH_ID);
    assert.equal(createdBody.prediction.innings, 1);
    assert.equal(createdBody.prediction.over, 1);
    assert.equal(createdBody.prediction.bucket, '0-5');
    assert.equal(createdBody.prediction.status, 'open');
    assert.equal(createdBody.prediction.points, 0);

    // Duplicate prediction for same over -> 409 DUPLICATE_PREDICTION
    const duplicate = await jsonRequest(`/api/matches/${MATCH_ID}/predictions`, {
      method: 'POST',
      token: fanToken,
      body: { innings: 1, over: 1, bucket: '11+' },
    });
    assert.equal(duplicate.status, 409);
    assertErrorEnvelope(duplicate.body, 'DUPLICATE_PREDICTION');

    // GET /api/matches/:id/predictions/me -> 200
    const myPreds = await jsonRequest(`/api/matches/${MATCH_ID}/predictions/me`, {
      token: fanToken,
    });
    assert.equal(myPreds.status, 200);
    const myPredsBody = myPreds.body as { predictions: Array<{ over: number; bucket: string }> };
    assert.equal(myPredsBody.predictions.length, 1);
    assert.equal(myPredsBody.predictions[0]?.over, 1);
    assert.equal(myPredsBody.predictions[0]?.bucket, '0-5');

    // Bowl a ball in over 1 (7 runs -> bucket 6-10; fan predicted 0-5 -> adjacent = 3 pts)
    await persistBall({
      matchId: MATCH_ID,
      innings: 1,
      over: 1,
      ballInOver: 1,
      batter: 'R. Sharma',
      bowler: 'M. Starc',
      runs: 6,
      extras: 1,
      extraType: 'noball',
      isWicket: false,
    });
    await scorePredictionsForOver(MATCH_ID, 1, 1);

    // GET /api/matches/:id/leaderboard
    const lb = await jsonRequest(`/api/matches/${MATCH_ID}/leaderboard`);
    assert.equal(lb.status, 200);
    const lbBody = lb.body as {
      leaderboard: Array<{
        rank: number;
        userId: string;
        name: string;
        points: number;
        scoredPredictions: number;
      }>;
    };
    assert.equal(lbBody.leaderboard.length, 1);
    assert.equal(lbBody.leaderboard[0]?.rank, 1);
    assert.equal(lbBody.leaderboard[0]?.name, 'Contract Fan');
    assert.equal(lbBody.leaderboard[0]?.points, 3);
    assert.equal(lbBody.leaderboard[0]?.scoredPredictions, 1);

    // Invalid leaderboard query & missing match
    const badLb = await jsonRequest(`/api/matches/${MATCH_ID}/leaderboard?limit=0`);
    assert.equal(badLb.status, 400);
    assertErrorEnvelope(badLb.body, 'INVALID_LIMIT');

    const missingLb = await jsonRequest(`/api/matches/${MISSING_MATCH_ID}/leaderboard`);
    assert.equal(missingLb.status, 404);
    assertErrorEnvelope(missingLb.body, 'MATCH_NOT_FOUND');
  });

  it('verifies chat validation (400), moderation rejection (422), approved shape (201), and rate limiting (429)', async () => {
    chatRateLimiter.reset();

    // Invalid payloads -> 400
    const badPayloads = [{}, { text: '' }, { text: '   ' }, { text: 'a'.repeat(501) }];
    for (const payload of badPayloads) {
      chatRateLimiter.reset();
      const res = await jsonRequest(`/api/matches/${MATCH_ID}/chat`, {
        method: 'POST',
        token: fanToken,
        body: payload,
      });
      assert.equal(res.status, 400);
      assertErrorEnvelope(res.body, 'VALIDATION_ERROR');
    }

    // Missing match -> 404
    chatRateLimiter.reset();
    const missingChat = await jsonRequest(`/api/matches/${MISSING_MATCH_ID}/chat`, {
      method: 'POST',
      token: fanToken,
      body: { text: 'Hello match' },
    });
    assert.equal(missingChat.status, 404);
    assertErrorEnvelope(missingChat.body, 'MATCH_NOT_FOUND');

    // Reset rate limiter for clean moderation + rate-limit sequence
    chatRateLimiter.reset();

    // Abusive message -> 422 MODERATION_REJECTED
    const rejected = await jsonRequest(`/api/matches/${MATCH_ID}/chat`, {
      method: 'POST',
      token: fanToken,
      body: { text: 'You are a fucking idiot player' },
    });
    assert.equal(rejected.status, 422);
    assertErrorEnvelope(rejected.body, 'MODERATION_REJECTED');

    // Valid message -> 201 with full ChatMessageRecord shape
    const accepted = await jsonRequest(`/api/matches/${MATCH_ID}/chat`, {
      method: 'POST',
      token: fanToken,
      body: { text: 'Brilliant boundary!' },
    });
    assert.equal(accepted.status, 201);
    const acceptedBody = accepted.body as {
      message: {
        id: string;
        matchId: string;
        userId: string;
        userName: string;
        text: string;
        moderationStatus: string;
        createdAt: string;
      };
    };
    assert.equal(typeof acceptedBody.message.id, 'string');
    assert.equal(acceptedBody.message.matchId, MATCH_ID);
    assert.equal(acceptedBody.message.userName, 'Contract Fan');
    assert.equal(acceptedBody.message.text, 'Brilliant boundary!');
    assert.equal(acceptedBody.message.moderationStatus, 'approved');
    assert.equal(typeof acceptedBody.message.createdAt, 'string');

    // GET /api/matches/:id/chat only includes approved messages (never rejected ones)
    const history = await jsonRequest(`/api/matches/${MATCH_ID}/chat`);
    assert.equal(history.status, 200);
    const historyBody = history.body as { messages: Array<{ text: string; moderationStatus: string }> };
    assert.equal(historyBody.messages.length, 1);
    assert.equal(historyBody.messages[0]?.text, 'Brilliant boundary!');
    assert.equal(historyBody.messages[0]?.moderationStatus, 'approved');

    // Invalid chat history limit -> 400
    const badLimit = await jsonRequest(`/api/matches/${MATCH_ID}/chat?limit=0`);
    assert.equal(badLimit.status, 400);
    assertErrorEnvelope(badLimit.body, 'INVALID_LIMIT');

    // Exhaust remaining 3 of 5 messages in 10s window -> 201, then 6th -> 429
    for (let i = 1; i <= 3; i++) {
      const ok = await jsonRequest(`/api/matches/${MATCH_ID}/chat`, {
        method: 'POST',
        token: fanToken,
        body: { text: `Cheer #${i}` },
      });
      assert.equal(ok.status, 201);
    }

    const rateLimited = await jsonRequest(`/api/matches/${MATCH_ID}/chat`, {
      method: 'POST',
      token: fanToken,
      body: { text: 'Exceeding 5 per 10s limit' },
    });
    assert.equal(rateLimited.status, 429);
    assertErrorEnvelope(rateLimited.body, 'RATE_LIMITED');
  });

  it('verifies POST /api/matches/:id/ask validation, 404, and { answer } response shape', async () => {
    for (const payload of [{}, { question: '' }, { question: '   ' }, { question: 'q'.repeat(501) }]) {
      const bad = await jsonRequest(`/api/matches/${MATCH_ID}/ask`, {
        method: 'POST',
        token: fanToken,
        body: payload,
      });
      assert.equal(bad.status, 400);
      assertErrorEnvelope(bad.body, 'VALIDATION_ERROR');
    }

    const missing = await jsonRequest(`/api/matches/${MISSING_MATCH_ID}/ask`, {
      method: 'POST',
      token: fanToken,
      body: { question: 'What is the score?' },
    });
    assert.equal(missing.status, 404);
    assertErrorEnvelope(missing.body, 'MATCH_NOT_FOUND');

    const askRes = await jsonRequest(`/api/matches/${MATCH_ID}/ask`, {
      method: 'POST',
      token: fanToken,
      body: { question: 'Who is the top scorer?' },
    });
    assert.equal(askRes.status, 200);
    const askBody = askRes.body as { answer: string };
    assert.equal(typeof askBody.answer, 'string');
    assert.ok(askBody.answer.includes('R. Sharma'));
  });

  it('verifies POST /api/matches/:id/simulate admin-only access, 404, and start/once/stop shapes', async () => {
    // Fan role -> 403
    const forbidden = await jsonRequest(`/api/matches/${MATCH_ID}/simulate`, {
      method: 'POST',
      token: fanToken,
      body: { action: 'once' },
    });
    assert.equal(forbidden.status, 403);
    assertErrorEnvelope(forbidden.body, 'FORBIDDEN');

    // Admin on nonexistent match -> 404
    const missing = await jsonRequest(`/api/matches/${MISSING_MATCH_ID}/simulate`, {
      method: 'POST',
      token: adminToken,
      body: { action: 'once' },
    });
    assert.equal(missing.status, 404);
    assertErrorEnvelope(missing.body, 'MATCH_NOT_FOUND');

    // Admin action: 'once' -> 200 with emitted ball
    const onceRes = await jsonRequest(`/api/matches/${MATCH_ID}/simulate`, {
      method: 'POST',
      token: adminToken,
      body: { action: 'once' },
    });
    assert.equal(onceRes.status, 200);
    const onceBody = onceRes.body as { status: string; matchId: string; ball: BallEvent };
    assert.equal(onceBody.status, 'emitted');
    assert.equal(onceBody.matchId, MATCH_ID);
    assert.equal(onceBody.ball.type, 'ball');
    assert.equal(typeof onceBody.ball.seq, 'number');

    // Admin action: 'start' -> 200, then 'stop' -> 200
    const startRes = await jsonRequest(`/api/matches/${MATCH_ID}/simulate`, {
      method: 'POST',
      token: adminToken,
      body: { action: 'start', intervalMs: 3000 },
    });
    assert.equal(startRes.status, 200);
    const startBody = startRes.body as { status: string; matchId: string; intervalMs: number; ball: BallEvent };
    assert.equal(startBody.status, 'started');
    assert.equal(startBody.matchId, MATCH_ID);
    assert.equal(startBody.intervalMs, 3000);
    assert.equal(startBody.ball.type, 'ball');

    const stopRes = await jsonRequest(`/api/matches/${MATCH_ID}/simulate`, {
      method: 'POST',
      token: adminToken,
      body: { action: 'stop' },
    });
    assert.equal(stopRes.status, 200);
    assert.deepEqual(stopRes.body, { status: 'stopped', matchId: MATCH_ID });
  });
});
