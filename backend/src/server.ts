import http from 'node:http';
import { createApp } from './app.js';
import { env } from './config/env.js';
import { pool } from './db/pool.js';
import { ensureBootstrapAdmin } from './services/adminService.js';
import { ballSimulator } from './simulator/ballSimulator.js';
import { attachRealtimeServers } from './sockets/matchSocket.js';

const app = createApp({
  frontendUrl: env.FRONTEND_URL,
  corsOrigin: env.CORS_ORIGIN,
  nodeEnv: env.NODE_ENV,
});
const server = http.createServer(app);
const realtime = attachRealtimeServers(server, env.FRONTEND_URL, env.CORS_ORIGIN);

app.get("/api/health", (req, res) => {

  res.status(200).json({
    status: "ok",
    message: "Krikbuzz API is running",
    timestamp: new Date().toISOString(),
  });
});

server.listen(env.PORT, '0.0.0.0', () => {
  console.log(`Krikbuzz backend listening on 0.0.0.0:${env.PORT}`);
  void ensureBootstrapAdmin()
    .then((admin) => {
      if (admin) {
        console.log(`Bootstrap admin ready: ${admin.email}`);
      }
    })
    .catch((err: unknown) => {
      console.error('Failed to bootstrap admin account:', err);
    });
  // PRD Section 9: demo match emits at least one ball every 3 seconds, looping forever
  ballSimulator.start('demo', 3_000);
});

async function shutdown(signal: string): Promise<void> {
  console.log(`Received ${signal}, shutting down gracefully...`);
  ballSimulator.stopAll();
  await realtime.close();
  if (server.listening) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  await pool.end();
  process.exit(0);
}

process.on('SIGINT', () => {
  void shutdown('SIGINT');
});

process.on('SIGTERM', () => {
  void shutdown('SIGTERM');
});
