import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import { WebSocket } from 'ws';
import { createApp } from '../src/app.js';
import { pool } from '../src/db/pool.js';
import { signAuthToken } from '../src/services/authService.js';
import { attachRealtimeServers } from '../src/sockets/matchSocket.js';

let server: http.Server;
let realtime: ReturnType<typeof attachRealtimeServers>;
let baseUrl: string;
let wsBaseUrl: string;

const fanToken = signAuthToken({
  id: '00000000-0000-0000-0000-000000000101',
  name: 'Spectator Fan',
  email: 'fan.access@example.com',
  role: 'fan',
  createdAt: new Date().toISOString(),
});

const adminToken = signAuthToken({
  id: '00000000-0000-0000-0000-000000000102',
  name: 'Match Admin',
  email: 'admin.access@example.com',
  role: 'admin',
  createdAt: new Date().toISOString(),
});

const SENSITIVE_FIELDS = ['email', 'password_hash', 'passwordHash', 'role'];

function assertNoSensitiveFields(items: Array<Record<string, unknown>>): void {
  for (const item of items) {
    for (const key of SENSITIVE_FIELDS) {
      assert.equal(key in item, false, `Public response must not expose sensitive field "${key}"`);
    }
  }
}

describe('Access-control matrix: anonymous spectators, authenticated fans, and admins', () => {
  before(async () => {
    process.env.NODE_ENV = 'test';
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
    await realtime.close();
    if (server.listening) {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    }
    await pool.end();
  });

  describe('Anonymous spectator', () => {
    it('can view demo match, scoreboard, balls, AI commentary, public leaderboard, and chat history without auth', async () => {
      const [matchesRes, demoRes, ballsRes, leaderboardRes, chatRes] = await Promise.all([
        fetch(`${baseUrl}/api/matches`),
        fetch(`${baseUrl}/api/matches/demo`),
        fetch(`${baseUrl}/api/matches/demo/balls?since=0&limit=10`),
        fetch(`${baseUrl}/api/matches/demo/leaderboard`),
        fetch(`${baseUrl}/api/matches/demo/chat?limit=20`),
      ]);

      assert.equal(matchesRes.status, 200);
      assert.equal(demoRes.status, 200);
      assert.equal(ballsRes.status, 200);
      assert.equal(leaderboardRes.status, 200);
      assert.equal(chatRes.status, 200);

      const demoBody = (await demoRes.json()) as { match: { id: string; scoreboard: unknown } };
      assert.equal(demoBody.match.id, 'demo');
      assert.ok(demoBody.match.scoreboard);

      const leaderboardBody = (await leaderboardRes.json()) as {
        leaderboard: Array<Record<string, unknown>>;
      };
      assert.ok(Array.isArray(leaderboardBody.leaderboard));
      assertNoSensitiveFields(leaderboardBody.leaderboard);

      const chatBody = (await chatRes.json()) as {
        messages: Array<Record<string, unknown>>;
      };
      assert.ok(Array.isArray(chatBody.messages));
      assertNoSensitiveFields(chatBody.messages);
    });

    it('can open a public WebSocket connection for the demo match without a token', async () => {
      const ws = new WebSocket(`${wsBaseUrl}/ws?matchId=demo&since=9999999`);
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('WS open timed out')), 5_000);
        ws.once('open', () => {
          clearTimeout(timer);
          resolve();
        });
        ws.once('error', (err) => {
          clearTimeout(timer);
          reject(err);
        });
      });
      ws.close();
    });

    it('rejects WebSocket connections with an invalid token', async () => {
      const ws = new WebSocket(`${wsBaseUrl}/ws?matchId=demo&token=invalid.jwt.token`);
      const statusCode = await new Promise<number>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('WS rejection timed out')), 5_000);
        ws.once('unexpected-response', (_req, res) => {
          clearTimeout(timer);
          resolve(res.statusCode ?? 0);
        });
        ws.once('open', () => {
          clearTimeout(timer);
          ws.close();
          reject(new Error('Expected invalid token WS connection to be rejected'));
        });
      });
      assert.equal(statusCode, 401);
    });

    it('is rejected (401) from predictions, posting chat, ask AI, /auth/me, simulator, and admin routes', async () => {
      const checks = await Promise.all([
        fetch(`${baseUrl}/api/matches/demo/predictions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ innings: 1, over: 99, bucket: '6-10' }),
        }),
        fetch(`${baseUrl}/api/matches/demo/predictions/me`),
        fetch(`${baseUrl}/api/matches/demo/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: 'Hello from guest' }),
        }),
        fetch(`${baseUrl}/api/matches/demo/ask`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ question: 'Who is top scorer?' }),
        }),
        fetch(`${baseUrl}/api/auth/me`),
        fetch(`${baseUrl}/api/matches/demo/simulate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'stop' }),
        }),
        fetch(`${baseUrl}/api/admin/users`),
      ]);

      for (const res of checks) {
        assert.equal(res.status, 401);
      }
    });
  });

  describe('Authenticated fan', () => {
    it('can access personal predictions and Ask-the-Match AI endpoints', async () => {
      const myPredsRes = await fetch(`${baseUrl}/api/matches/demo/predictions/me`, {
        headers: { Authorization: `Bearer ${fanToken}` },
      });
      assert.equal(myPredsRes.status, 200);
      const predsBody = (await myPredsRes.json()) as { predictions: unknown[] };
      assert.ok(Array.isArray(predsBody.predictions));

      const askRes = await fetch(`${baseUrl}/api/matches/demo/ask`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${fanToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ question: 'What is the current score?' }),
      });
      assert.equal(askRes.status, 200);
      const askBody = (await askRes.json()) as { answer: string };
      assert.equal(typeof askBody.answer, 'string');
    });

    it('is blocked (403) from simulator controls and administrative operations', async () => {
      const [simRes, usersRes, createMatchRes] = await Promise.all([
        fetch(`${baseUrl}/api/matches/demo/simulate`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${fanToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ action: 'stop' }),
        }),
        fetch(`${baseUrl}/api/admin/users`, {
          headers: { Authorization: `Bearer ${fanToken}` },
        }),
        fetch(`${baseUrl}/api/admin/matches`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${fanToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ id: 'fan-match', title: 'Unauthorized', status: 'live' }),
        }),
      ]);

      assert.equal(simRes.status, 403);
      assert.equal(usersRes.status, 403);
      assert.equal(createMatchRes.status, 403);
    });
  });

  describe('Administrator', () => {
    it('can invoke simulator controls and access admin endpoints', async () => {
      const [simRes, usersRes] = await Promise.all([
        fetch(`${baseUrl}/api/matches/demo/simulate`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${adminToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ action: 'stop' }),
        }),
        fetch(`${baseUrl}/api/admin/users`, {
          headers: { Authorization: `Bearer ${adminToken}` },
        }),
      ]);

      assert.equal(simRes.status, 200);
      assert.equal(usersRes.status, 200);
      const usersBody = (await usersRes.json()) as { users: Array<Record<string, unknown>> };
      assert.ok(Array.isArray(usersBody.users));
      for (const u of usersBody.users) {
        assert.equal('password_hash' in u, false);
        assert.equal('passwordHash' in u, false);
      }
    });
  });
});
