import * as webpush from 'web-push';
import { z } from 'zod';
import { env } from '../config/env.js';
import { pool } from '../db/pool.js';
import type { BallEvent } from '../types/index.js';
import { ensureMatchExists } from './matchService.js';

let vapidConfigured = false;

function ensureVapidConfigured(): boolean {
  if (vapidConfigured) {
    return true;
  }
  if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) {
    return false;
  }
  webpush.setVapidDetails(env.VAPID_SUBJECT, env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY);
  vapidConfigured = true;
  return true;
}

export function isWebPushConfigured(): boolean {
  return Boolean(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY);
}

export function getVapidPublicKey(): string | null {
  return isWebPushConfigured() ? env.VAPID_PUBLIC_KEY : null;
}

export const pushSubscribeSchema = z.object({
  matchId: z.string().trim().min(1, 'matchId is required'),
  subscription: z.object({
    endpoint: z.string().trim().url('Valid push endpoint URL is required'),
    keys: z.object({
      p256dh: z.string().trim().min(1, 'p256dh key is required'),
      auth: z.string().trim().min(1, 'auth key is required'),
    }),
  }),
});

export const pushUnsubscribeSchema = z.object({
  endpoint: z.string().trim().url('Valid push endpoint URL is required'),
  matchId: z.string().trim().min(1).optional(),
});

export async function savePushSubscription(
  input: unknown,
  userId?: string | null,
): Promise<{ matchId: string }> {
  const { matchId, subscription } = pushSubscribeSchema.parse(input);
  await ensureMatchExists(matchId);

  await pool.query(
    `INSERT INTO push_subscriptions (match_id, user_id, endpoint, p256dh, auth)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (match_id, endpoint)
     DO UPDATE SET
       p256dh = EXCLUDED.p256dh,
       auth = EXCLUDED.auth,
       user_id = COALESCE(EXCLUDED.user_id, push_subscriptions.user_id)`,
    [
      matchId,
      userId ?? null,
      subscription.endpoint,
      subscription.keys.p256dh,
      subscription.keys.auth,
    ],
  );

  return { matchId };
}

export async function removePushSubscription(input: unknown): Promise<void> {
  const { endpoint, matchId } = pushUnsubscribeSchema.parse(input);
  if (matchId) {
    await pool.query(
      `DELETE FROM push_subscriptions WHERE endpoint = $1 AND match_id = $2`,
      [endpoint, matchId],
    );
  } else {
    await pool.query(`DELETE FROM push_subscriptions WHERE endpoint = $1`, [endpoint]);
  }
}

interface StoredSubscription {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

export async function sendWicketPushNotifications(ball: BallEvent): Promise<number> {
  if (!ball.isWicket || !ensureVapidConfigured()) {
    return 0;
  }

  const [subsRes, matchRes] = await Promise.all([
    pool.query<StoredSubscription>(
      `SELECT id, endpoint, p256dh, auth
       FROM push_subscriptions
       WHERE match_id = $1`,
      [ball.matchId],
    ),
    pool.query<{ title: string }>(`SELECT title FROM matches WHERE id = $1`, [ball.matchId]),
  ]);

  if (subsRes.rows.length === 0) {
    return 0;
  }

  const matchTitle = matchRes.rows[0]?.title;
  const payload = JSON.stringify({
    type: 'wicket',
    matchId: ball.matchId,
    seq: ball.seq,
    title: matchTitle ? `WICKET! ${matchTitle}` : 'WICKET!',
    body: `${ball.batter} dismissed by ${ball.bowler} (${ball.over}.${ball.ballInOver} ov)`,
    tag: `krikbuzz-wicket-${ball.matchId}-${ball.seq}`,
    url: `/match/${encodeURIComponent(ball.matchId)}`,
  });

  let sentCount = 0;
  const expiredIds: string[] = [];

  await Promise.all(
    subsRes.rows.map(async (sub) => {
      try {
        await webpush.sendNotification(
          {
            endpoint: sub.endpoint,
            keys: { p256dh: sub.p256dh, auth: sub.auth },
          },
          payload,
          { TTL: 60, urgency: 'high' },
        );
        sentCount++;
      } catch (err: unknown) {
        const statusCode = (err as { statusCode?: number }).statusCode;
        if (statusCode === 404 || statusCode === 410) {
          expiredIds.push(sub.id);
        } else {
          console.error(`Web Push failed for subscription ${sub.id}:`, err);
        }
      }
    }),
  );

  if (expiredIds.length > 0) {
    await pool.query(`DELETE FROM push_subscriptions WHERE id = ANY($1::uuid[])`, [expiredIds]);
  }

  return sentCount;
}
