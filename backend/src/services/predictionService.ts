import { z } from 'zod';
import { pool, withTransaction } from '../db/pool.js';
import { AppError } from '../middleware/errorHandler.js';
import type {
  LeaderboardEntry,
  PredictionBucket,
  PredictionRecord,
  PredictionStatus,
} from '../types/index.js';
import { ensureMatchExists } from './matchService.js';

export const PREDICTION_BUCKETS: readonly PredictionBucket[] = ['0-5', '6-10', '11+'];

export const createPredictionSchema = z.object({
  innings: z.coerce.number().int().min(1, 'Innings must be at least 1'),
  over: z.coerce.number().int().min(0, 'Over must be 0 or greater'),
  bucket: z.enum(['0-5', '6-10', '11+']),
});

export function getBucketForRuns(runs: number): PredictionBucket {
  if (runs <= 5) {
    return '0-5';
  }
  if (runs <= 10) {
    return '6-10';
  }
  return '11+';
}

/**
 * PRD M4 scoring rule:
 * - 10 points for the exact bucket
 * - 3 points for an adjacent ("next-one") bucket (0-5 <-> 6-10, 6-10 <-> 11+)
 * - 0 points otherwise
 */
export function scorePrediction(predicted: PredictionBucket, actualRuns: number): number {
  const actualBucket = getBucketForRuns(actualRuns);
  const predictedIdx = PREDICTION_BUCKETS.indexOf(predicted);
  const actualIdx = PREDICTION_BUCKETS.indexOf(actualBucket);
  const distance = Math.abs(predictedIdx - actualIdx);

  if (distance === 0) {
    return 10;
  }
  if (distance === 1) {
    return 3;
  }
  return 0;
}

interface PredictionRow {
  id: string;
  match_id: string;
  user_id: string;
  innings: number;
  over_number: number;
  bucket: PredictionBucket;
  status: PredictionStatus;
  points: number;
  created_at: Date;
}

function toPredictionRecord(row: PredictionRow): PredictionRecord {
  return {
    id: row.id,
    matchId: row.match_id,
    userId: row.user_id,
    innings: row.innings,
    over: row.over_number,
    bucket: row.bucket,
    status: row.status,
    points: row.points,
    createdAt: row.created_at.toISOString(),
  };
}

export async function createPrediction(
  matchId: string,
  userId: string,
  input: unknown,
): Promise<PredictionRecord> {
  const { innings, over, bucket } = createPredictionSchema.parse(input);
  await ensureMatchExists(matchId);

  // Lock predictions once any ball in the target over (or a later over/innings) has been bowled
  const startedRes = await pool.query<{ exists: boolean }>(
    `SELECT EXISTS (
       SELECT 1
       FROM balls
       WHERE match_id = $1
         AND (
           innings > $2
           OR (innings = $2 AND over_number >= $3)
         )
     ) AS exists`,
    [matchId, innings, over],
  );

  if (startedRes.rows[0]?.exists) {
    throw new AppError(409, 'Predictions are locked once the over has started', 'OVER_LOCKED');
  }

  try {
    const res = await pool.query<PredictionRow>(
      `INSERT INTO predictions (match_id, user_id, innings, over_number, bucket, status, points)
       VALUES ($1, $2, $3, $4, $5, 'open', 0)
       RETURNING id, match_id, user_id, innings, over_number, bucket, status, points, created_at`,
      [matchId, userId, innings, over, bucket],
    );

    const row = res.rows[0];
    if (!row) {
      throw new AppError(500, 'Failed to create prediction', 'PREDICTION_CREATE_FAILED');
    }
    return toPredictionRecord(row);
  } catch (err: unknown) {
    if ((err as { code?: string }).code === '23505') {
      throw new AppError(409, 'Only one prediction per over is allowed', 'DUPLICATE_PREDICTION');
    }
    throw err;
  }
}

export async function getUserPredictions(
  matchId: string,
  userId: string,
): Promise<PredictionRecord[]> {
  await ensureMatchExists(matchId);
  const res = await pool.query<PredictionRow>(
    `SELECT id, match_id, user_id, innings, over_number, bucket, status, points, created_at
     FROM predictions
     WHERE match_id = $1 AND user_id = $2
     ORDER BY innings DESC, over_number DESC`,
    [matchId, userId],
  );
  return res.rows.map(toPredictionRecord);
}

export async function lockPredictionsForOver(
  matchId: string,
  innings: number,
  over: number,
): Promise<number> {
  const res = await pool.query(
    `UPDATE predictions
     SET status = 'locked'
     WHERE match_id = $1 AND innings = $2 AND over_number = $3 AND status = 'open'`,
    [matchId, innings, over],
  );
  return res.rowCount ?? 0;
}

export async function scorePredictionsForOver(
  matchId: string,
  innings: number,
  over: number,
): Promise<number> {
  return withTransaction(async (client) => {
    const runsRes = await client.query<{ total_runs: string }>(
      `SELECT COALESCE(SUM(batter_runs + extras), 0)::text AS total_runs
       FROM balls
       WHERE match_id = $1 AND innings = $2 AND over_number = $3`,
      [matchId, innings, over],
    );

    const actualRuns = Number(runsRes.rows[0]?.total_runs ?? '0');

    const predsRes = await client.query<{ id: string; bucket: PredictionBucket }>(
      `SELECT id, bucket
       FROM predictions
       WHERE match_id = $1 AND innings = $2 AND over_number = $3 AND status IN ('open', 'locked')
       FOR UPDATE`,
      [matchId, innings, over],
    );

    for (const pred of predsRes.rows) {
      const points = scorePrediction(pred.bucket, actualRuns);
      await client.query(
        `UPDATE predictions
         SET status = 'scored', points = $2
         WHERE id = $1`,
        [pred.id, points],
      );
    }

    return predsRes.rows.length;
  });
}

export async function getLeaderboard(matchId: string, limit = 50): Promise<LeaderboardEntry[]> {
  await ensureMatchExists(matchId);
  const safeLimit = Math.min(Math.max(1, Math.floor(limit)), 200);

  const res = await pool.query<{
    user_id: string;
    name: string;
    points: number;
    scored_predictions: number;
  }>(
    `SELECT u.id AS user_id,
            u.name,
            COALESCE(SUM(p.points), 0)::int AS points,
            COUNT(*) FILTER (WHERE p.status = 'scored')::int AS scored_predictions
     FROM predictions p
     INNER JOIN users u ON u.id = p.user_id
     WHERE p.match_id = $1
     GROUP BY u.id, u.name, u.created_at
     ORDER BY points DESC, scored_predictions DESC, u.created_at ASC, u.id ASC
     LIMIT $2`,
    [matchId, safeLimit],
  );

  return res.rows.map((row, index) => ({
    rank: index + 1,
    userId: row.user_id,
    name: row.name,
    points: row.points,
    scoredPredictions: row.scored_predictions,
  }));
}
