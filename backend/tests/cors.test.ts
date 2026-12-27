import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, it } from 'node:test';
import { createApp } from '../src/app.js';
import { createOriginValidator, parseAllowedOrigins } from '../src/config/cors.js';

describe('CORS & origin configuration', () => {
  it('allows configured deployed origins in production and rejects localhost and wildcards', () => {
    const origins = parseAllowedOrigins('https://app.example.com/,*', {
      nodeEnv: 'production',
      corsOrigin: 'https://preview.example.com',
    });

    assert.deepEqual(origins, ['https://preview.example.com', 'https://app.example.com']);

    const { isOriginAllowed } = createOriginValidator('https://app.example.com', {
      nodeEnv: 'production',
      corsOrigin: 'https://preview.example.com,*',
    });

    assert.equal(isOriginAllowed('https://app.example.com'), true);
    assert.equal(isOriginAllowed('https://preview.example.com'), true);
    assert.equal(isOriginAllowed('http://localhost:3000'), false);
    assert.equal(isOriginAllowed('http://127.0.0.1:3000'), false);
    assert.equal(isOriginAllowed('https://untrusted.example.com'), false);
    assert.equal(isOriginAllowed(undefined), true);
  });

  it('does not fall back to localhost in production when no origins are configured', () => {
    const origins = parseAllowedOrigins('', { nodeEnv: 'production', corsOrigin: '' });
    assert.deepEqual(origins, []);

    const { isOriginAllowed } = createOriginValidator('', {
      nodeEnv: 'production',
      corsOrigin: '',
    });
    assert.equal(isOriginAllowed('http://localhost:3000'), false);
  });

  it('allows localhost fallback in development while rejecting unknown external origins', () => {
    const origins = parseAllowedOrigins('', { nodeEnv: 'development', corsOrigin: '' });
    assert.deepEqual(origins, ['http://localhost:3000']);

    const { isOriginAllowed } = createOriginValidator('', {
      nodeEnv: 'development',
      corsOrigin: '',
    });
    assert.equal(isOriginAllowed('http://localhost:3000'), true);
    assert.equal(isOriginAllowed('http://127.0.0.1:5173'), true);
    assert.equal(isOriginAllowed('https://untrusted.example.com'), false);
  });

  it('enforces production CORS headers on HTTP endpoints', async () => {
    const app = createApp({
      frontendUrl: 'https://app.example.com',
      corsOrigin: 'https://admin.example.com',
      nodeEnv: 'production',
    });
    const server = http.createServer(app);
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', resolve);
    });

    const { port } = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      const allowedRes = await fetch(`${baseUrl}/api/health`, {
        headers: { Origin: 'https://app.example.com' },
      });
      assert.equal(allowedRes.status, 200);
      assert.equal(allowedRes.headers.get('access-control-allow-origin'), 'https://app.example.com');
      assert.equal(allowedRes.headers.get('access-control-allow-credentials'), 'true');

      const corsOriginRes = await fetch(`${baseUrl}/api/health`, {
        headers: { Origin: 'https://admin.example.com' },
      });
      assert.equal(corsOriginRes.status, 200);
      assert.equal(
        corsOriginRes.headers.get('access-control-allow-origin'),
        'https://admin.example.com',
      );

      const localhostRes = await fetch(`${baseUrl}/api/health`, {
        headers: { Origin: 'http://localhost:3000' },
      });
      assert.equal(localhostRes.status, 200);
      assert.equal(localhostRes.headers.get('access-control-allow-origin'), null);
    } finally {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    }
  });
});
