import http from 'node:http';
import { createApp } from './app.js';
import { env } from './config/env.js';

const app = createApp({ frontendUrl: env.FRONTEND_URL });
const server = http.createServer(app);

server.listen(env.PORT, () => {
  console.log(`Krikbuzz backend listening on port ${env.PORT}`);
});
