import type http from 'node:http';
import { Server as SocketIOServer } from 'socket.io';
import type { Socket } from 'socket.io';
import { WebSocket, WebSocketServer } from 'ws';
import { createOriginValidator } from '../config/cors.js';
import { verifyAuthToken } from '../services/authService.js';
import { getBallsSince } from '../services/matchService.js';
import type { BallEvent, ChatMessageRecord } from '../types/index.js';

export type MatchRealtimeEvent =
  | BallEvent
  | { type: 'chat'; message: ChatMessageRecord }
  | { type: 'commentary'; matchId: string; ballSeq: number; text: string }
  | { type: 'leaderboard'; matchId: string };

interface Subscriber {
  id: string;
  matchId: string;
  replaying: boolean;
  highWaterMark: number;
  buffer: BallEvent[];
  send: (payload: MatchRealtimeEvent) => void;
}

class MatchRealtimeHub {
  private readonly rooms = new Map<string, Set<Subscriber>>();
  private nextSubscriberId = 1;

  async subscribe(
    matchId: string,
    since: number,
    send: (payload: MatchRealtimeEvent) => void,
  ): Promise<() => void> {
    const safeSince = Number.isFinite(since) && since > 0 ? Math.floor(since) : 0;

    const subscriber: Subscriber = {
      id: `sub-${this.nextSubscriberId++}`,
      matchId,
      replaying: true,
      highWaterMark: safeSince,
      buffer: [],
      send,
    };

    let room = this.rooms.get(matchId);
    if (!room) {
      room = new Set();
      this.rooms.set(matchId, room);
    }
    // Step 12.1: Register BEFORE querying persisted history so no live ball is missed
    room.add(subscriber);

    let unsubscribed = false;
    const unsubscribe = () => {
      if (unsubscribed) {
        return;
      }
      unsubscribed = true;
      const currentRoom = this.rooms.get(matchId);
      if (currentRoom) {
        currentRoom.delete(subscriber);
        if (currentRoom.size === 0) {
          this.rooms.delete(matchId);
        }
      }
    };

    try {
      // Step 12.2: Read persisted balls where seq > since in order
      let cursor = safeSince;
      while (!unsubscribed) {
        const batch = await getBallsSince(matchId, cursor, 500);
        if (batch.length === 0) {
          break;
        }
        // Step 12.3: Send replay in order
        for (const ball of batch) {
          if (unsubscribed) {
            return unsubscribe;
          }
          if (ball.seq > subscriber.highWaterMark) {
            subscriber.send(ball);
            subscriber.highWaterMark = ball.seq;
          }
          cursor = ball.seq;
        }
        if (batch.length < 500) {
          break;
        }
      }

      if (unsubscribed) {
        return unsubscribe;
      }

      // Step 12.4: Drain buffered live events newer than replay high-water mark
      subscriber.buffer.sort((a, b) => a.seq - b.seq);
      for (const bufferedBall of subscriber.buffer) {
        if (unsubscribed) {
          return unsubscribe;
        }
        if (bufferedBall.seq > subscriber.highWaterMark) {
          subscriber.send(bufferedBall);
          subscriber.highWaterMark = bufferedBall.seq;
        }
      }

      subscriber.buffer = [];
      subscriber.replaying = false;
    } catch (err) {
      unsubscribe();
      throw err;
    }

    return unsubscribe;
  }

  broadcastBall(ball: BallEvent): void {
    const room = this.rooms.get(ball.matchId);
    if (!room) {
      return;
    }

    for (const subscriber of room) {
      if (subscriber.replaying) {
        subscriber.buffer.push(ball);
      } else if (ball.seq > subscriber.highWaterMark) {
        subscriber.highWaterMark = ball.seq;
        subscriber.send(ball);
      }
    }
  }

  broadcastEvent(matchId: string, event: Exclude<MatchRealtimeEvent, BallEvent>): void {
    const room = this.rooms.get(matchId);
    if (!room) {
      return;
    }
    for (const subscriber of room) {
      subscriber.send(event);
    }
  }

  getSubscriberCount(matchId: string): number {
    return this.rooms.get(matchId)?.size ?? 0;
  }

  getLiveSubscriberCount(matchId: string): number {
    const room = this.rooms.get(matchId);
    if (!room) {
      return 0;
    }
    let count = 0;
    for (const subscriber of room) {
      if (!subscriber.replaying) {
        count++;
      }
    }
    return count;
  }
}

export const matchHub = new MatchRealtimeHub();

export interface RealtimeServers {
  wss: WebSocketServer;
  io: SocketIOServer;
  close: () => Promise<void>;
}

export function attachRealtimeServers(
  server: http.Server,
  frontendUrl?: string,
  corsOrigin?: string,
): RealtimeServers {
  const { isOriginAllowed } = createOriginValidator(frontendUrl, { corsOrigin });

  // 1. Native WebSocket hub at /ws?matchId=<id>&since=<seq> (PRD Section 9 contract)
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (req, socket, head) => {
    const reqUrl = new URL(req.url ?? '/', 'http://localhost');
    if (reqUrl.pathname !== '/ws') {
      return;
    }

    const requestOrigin = req.headers.origin;
    if (requestOrigin && !isOriginAllowed(requestOrigin)) {
      socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
      socket.destroy();
      return;
    }

    // Optional token verification if provided via query or Authorization header
    const authHeader = req.headers.authorization;
    const headerToken =
      authHeader && authHeader.toLowerCase().startsWith('bearer ')
        ? authHeader.slice(7).trim()
        : null;
    const token = reqUrl.searchParams.get('token') ?? headerToken;

    if (token) {
      try {
        verifyAuthToken(token);
      } catch {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        return;
      }
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  });

  wss.on('connection', (ws: WebSocket, req: http.IncomingMessage) => {
    const reqUrl = new URL(req.url ?? '/', 'http://localhost');
    const matchId = reqUrl.searchParams.get('matchId')?.trim() || 'demo';
    const sinceParam = Number(reqUrl.searchParams.get('since') ?? '0');
    const since = Number.isFinite(sinceParam) && sinceParam >= 0 ? Math.floor(sinceParam) : 0;

    let unsubscribe: (() => void) | null = null;
    let closed = false;

    ws.on('close', () => {
      closed = true;
      unsubscribe?.();
    });

    ws.on('error', () => {
      closed = true;
      unsubscribe?.();
    });

    const sendJson = (payload: MatchRealtimeEvent) => {
      if (!closed && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(payload));
      }
    };

    void matchHub
      .subscribe(matchId, since, sendJson)
      .then((unsub) => {
        if (closed) {
          unsub();
          return;
        }
        unsubscribe = unsub;
      })
      .catch((err: unknown) => {
        if (!closed && ws.readyState === WebSocket.OPEN) {
          const message = err instanceof Error ? err.message : 'Subscription failed';
          ws.close(1008, message.slice(0, 120));
        }
      });
  });

  // 2. Socket.IO server at /socket.io (for socket.io-client frontend support)
  const io = new SocketIOServer(server, {
    cors: {
      origin(origin, callback) {
        callback(null, isOriginAllowed(origin));
      },
      credentials: true,
    },
  });

  io.use((socket, next) => {
    const token =
      (typeof socket.handshake.auth?.token === 'string' && socket.handshake.auth.token) ||
      (typeof socket.handshake.query.token === 'string' && socket.handshake.query.token) ||
      null;

    if (!token) {
      next();
      return;
    }

    try {
      socket.data.user = verifyAuthToken(token);
      next();
    } catch {
      next(new Error('Unauthorized'));
    }
  });

  io.on('connection', (socket: Socket) => {
    let unsubscribe: (() => void) | null = null;

    const subscribeSocket = (matchId: string, since: number) => {
      unsubscribe?.();
      unsubscribe = null;

      void matchHub
        .subscribe(matchId, since, (payload) => {
          socket.emit(payload.type, payload);
        })
        .then((unsub) => {
          if (!socket.connected) {
            unsub();
            return;
          }
          unsubscribe = unsub;
        })
        .catch((err: unknown) => {
          const message = err instanceof Error ? err.message : 'Subscription failed';
          socket.emit('error', { message });
        });
    };

    const initialMatchId =
      typeof socket.handshake.query.matchId === 'string'
        ? socket.handshake.query.matchId.trim()
        : '';
    const initialSince = Number(socket.handshake.query.since ?? '0');

    if (initialMatchId) {
      subscribeSocket(initialMatchId, Number.isFinite(initialSince) ? initialSince : 0);
    }

    socket.on('subscribe', (payload: { matchId?: string; since?: number }) => {
      const matchId = payload?.matchId?.trim() || 'demo';
      const since = typeof payload?.since === 'number' && payload.since >= 0 ? payload.since : 0;
      subscribeSocket(matchId, since);
    });

    socket.on('disconnect', () => {
      unsubscribe?.();
      unsubscribe = null;
    });
  });

  return {
    wss,
    io,
    close: async () => {
      for (const client of wss.clients) {
        client.terminate();
      }
      await new Promise<void>((resolve) => wss.close(() => resolve()));
      await new Promise<void>((resolve) => io.close(() => resolve()));
    },
  };
}
