import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../src/app.js';
import { signAuthToken } from '../src/services/authService.js';

let server: http.Server;
let baseUrl: string;

const fanToken = signAuthToken({
  id: '00000000-0000-0000-0000-000000000001',
  name: 'Regular Fan',
  email: 'fan@example.com',
  role: 'fan',
  createdAt: new Date().toISOString(),
});

const adminToken = signAuthToken({
  id: '00000000-0000-0000-0000-000000000002',
  name: 'Site Admin',
  email: 'admin@example.com',
  role: 'admin',
  createdAt: new Date().toISOString(),
});

describe('Admin role RBAC & guardrails', () => {
  before(async () => {
    process.env.NODE_ENV = 'test';
    const app = createApp();
    server = http.createServer(app);
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', resolve);
    });
    const { port } = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${port}`;
  });

  after(async () => {
    if (server.listening) {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    }
  });

  it('rejects unauthenticated requests to /api/admin/* with 401', async () => {
    const res = await fetch(`${baseUrl}/api/admin/users`);
    assert.equal(res.status, 401);
  });

  it('rejects non-admin (fan) requests to /api/admin/* with 403', async () => {
    const usersRes = await fetch(`${baseUrl}/api/admin/users`, {
      headers: { Authorization: `Bearer ${fanToken}` },
    });
    assert.equal(usersRes.status, 403);
    assert.deepEqual(await usersRes.json(), {
      error: 'Insufficient permissions',
      code: 'FORBIDDEN',
    });

    const createRes = await fetch(`${baseUrl}/api/admin/matches`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${fanToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ id: 'ind-vs-aus', title: 'India vs Australia', status: 'live' }),
    });
    assert.equal(createRes.status, 403);
  });

  it('prevents an admin from demoting themselves', async () => {
    const res = await fetch(
      `${baseUrl}/api/admin/users/00000000-0000-0000-0000-000000000002/role`,
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${adminToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ role: 'fan' }),
      },
    );
    assert.equal(res.status, 400);
    const body = (await res.json()) as { code: string };
    assert.equal(body.code, 'CANNOT_DEMOTE_SELF');
  });

  it('prevents deleting the demo match', async () => {
    const res = await fetch(`${baseUrl}/api/admin/matches/demo`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(res.status, 400);
    const body = (await res.json()) as { code: string };
    assert.equal(body.code, 'CANNOT_DELETE_DEMO');
  });

  it('validates match creation payload for admins', async () => {
    const res = await fetch(`${baseUrl}/api/admin/matches`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ id: 'INVALID ID!', title: 'x' }),
    });
    assert.equal(res.status, 400);
    const body = (await res.json()) as { code: string };
    assert.equal(body.code, 'VALIDATION_ERROR');
  });
});
