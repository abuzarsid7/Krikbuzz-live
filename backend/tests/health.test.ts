import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, it } from 'node:test';
import express from 'express';
import { z } from 'zod';
import { createApp } from '../src/app.js';
import { AppError, errorHandler, notFoundHandler } from '../src/middleware/errorHandler.js';

async function withServer(
  app: express.Express,
  fn: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });

  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    await fn(baseUrl);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  }
}

describe('Health endpoint & central error handling', () => {
  it('GET /api/health returns 200 with { status: "ok" }', async () => {
    await withServer(createApp(), async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/health`);
      assert.equal(res.status, 200);
      assert.deepEqual(await res.json(), { status: 'ok' });
    });
  });

  it('returns 404 JSON for unknown routes', async () => {
    await withServer(createApp(), async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/does-not-exist`);
      assert.equal(res.status, 404);
      assert.deepEqual(await res.json(), {
        error: 'Not found',
        code: 'NOT_FOUND',
      });
    });
  });

  it('handles AppError, ZodError, malformed JSON, and unexpected errors centrally', async () => {
    process.env.NODE_ENV = 'test';
    const app = express();
    app.use(express.json());

    app.get('/app-error', (_req, _res, next) => {
      next(new AppError(403, 'Admin access required', 'FORBIDDEN'));
    });

    app.get('/zod-error', (_req, _res, next) => {
      const schema = z.object({ email: z.string().email() });
      const result = schema.safeParse({ email: 'not-an-email' });
      if (!result.success) {
        next(result.error);
      }
    });

    app.get('/unexpected-error', (_req, _res, next) => {
      next(new Error('Sensitive DB stack detail'));
    });

    app.post('/echo', (req, res) => {
      res.json(req.body);
    });

    app.use(notFoundHandler);
    app.use(errorHandler);

    await withServer(app, async (baseUrl) => {
      const appErrRes = await fetch(`${baseUrl}/app-error`);
      assert.equal(appErrRes.status, 403);
      assert.deepEqual(await appErrRes.json(), {
        error: 'Admin access required',
        code: 'FORBIDDEN',
      });

      const zodErrRes = await fetch(`${baseUrl}/zod-error`);
      assert.equal(zodErrRes.status, 400);
      const zodBody = (await zodErrRes.json()) as {
        error: string;
        code: string;
        details: { email?: string[] };
      };
      assert.equal(zodBody.error, 'Validation failed');
      assert.equal(zodBody.code, 'VALIDATION_ERROR');
      assert.ok(Array.isArray(zodBody.details.email));

      const unexpectedRes = await fetch(`${baseUrl}/unexpected-error`);
      assert.equal(unexpectedRes.status, 500);
      assert.deepEqual(await unexpectedRes.json(), {
        error: 'Internal server error',
        code: 'INTERNAL_ERROR',
      });

      const badJsonRes = await fetch(`${baseUrl}/echo`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{"broken":',
      });
      assert.equal(badJsonRes.status, 400);
      assert.deepEqual(await badJsonRes.json(), {
        error: 'Invalid JSON payload',
        code: 'INVALID_JSON',
      });
    });
  });
});
