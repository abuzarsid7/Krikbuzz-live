import { pool, withTransaction } from '../db/pool.js';
import { AppError } from '../middleware/errorHandler.js';
import type { BallEvent, ExtraType, MatchSummary, Scoreboard } from '../types/index.js';
import { calculateScoreboard, isLegalDelivery } from './scoreService.js';

interface MatchRow {
  id: string;
  title: string;
  status: 'upcoming' | 'live' | 'completed';
  current_innings: number;
  last_seq: number;
  created_at: Date;
  updated_at: Date;
}

interface BallRow {
  match_id: string;
  seq: number;
  innings: number;
  over_number: number;
  ball_in_over: number;
  batter: string;
  bowler: string;
  batter_runs: number;
  extras: number;
  extra_type: ExtraType;
  is_wicket: boolean;
  is_legal: boolean;
  commentary: string | null;
  created_at: Date;
}

export interface PersistBallInput {
  matchId: string;
  innings: number;
  over: number;
  ballInOver: number;
  batter: string;
  bowler: string;
  runs: number;
  extras: number;
  extraType: ExtraType;
  isWicket: boolean;
}

function toBallEvent(row: BallRow): BallEvent {
  return {
    type: 'ball',
    seq: row.seq,
    matchId: row.match_id,
    innings: row.innings,
    over: row.over_number,
    ballInOver: row.ball_in_over,
    batter: row.batter,
    bowler: row.bowler,
    runs: row.batter_runs,
    extras: row.extras,
    extraType: row.extra_type,
    isWicket: row.is_wicket,
    isLegal: row.is_legal,
    commentary: row.commentary ?? null,
    createdAt: row.created_at.toISOString(),
  };
}

export async function ensureMatchExists(matchId: string): Promise<MatchRow> {
  const res = await pool.query<MatchRow>(
    `SELECT id, title, status, current_innings, last_seq, created_at, updated_at
     FROM matches
     WHERE id = $1`,
    [matchId],
  );
  const match = res.rows[0];
  if (!match) {
    throw new AppError(404, `Match '${matchId}' not found`, 'MATCH_NOT_FOUND');
  }
  return match;
}

export async function getScoreboardForMatch(
  matchId: string,
  innings?: number,
): Promise<Scoreboard> {
  const match = await ensureMatchExists(matchId);
  const targetInnings = innings ?? match.current_innings;

  const ballsRes = await pool.query<{
    seq: number;
    innings: number;
    batter_runs: number;
    extras: number;
    extra_type: ExtraType;
    is_wicket: boolean;
    is_legal: boolean;
  }>(
    `SELECT seq, innings, batter_runs, extras, extra_type, is_wicket, is_legal
     FROM balls
     WHERE match_id = $1 AND innings = $2 AND seq <= $3
     ORDER BY seq ASC`,
    // Bound by the match row's last_seq so the snapshot is consistent with the
    // returned `lastSeq`: clients apply only balls with seq > lastSeq as deltas.
    [matchId, targetInnings, match.last_seq],
  );

  const scoreboard = calculateScoreboard(
    matchId,
    ballsRes.rows.map((row) => ({
      seq: row.seq,
      innings: row.innings,
      batterRuns: row.batter_runs,
      extras: row.extras,
      extraType: row.extra_type,
      isWicket: row.is_wicket,
      isLegal: row.is_legal,
    })),
    targetInnings,
  );

  return {
    ...scoreboard,
    lastSeq: match.last_seq,
  };
}

export async function listMatches(): Promise<MatchSummary[]> {
  const matchesRes = await pool.query<MatchRow>(
    `SELECT id, title, status, current_innings, last_seq, created_at, updated_at
     FROM matches
     ORDER BY created_at ASC`,
  );

  const summaries: MatchSummary[] = [];
  for (const row of matchesRes.rows) {
    try {
      const scoreboard = await getScoreboardForMatch(row.id, row.current_innings);
      summaries.push({
        id: row.id,
        title: row.title,
        status: row.status,
        currentInnings: row.current_innings,
        lastSeq: row.last_seq,
        createdAt: row.created_at.toISOString(),
        updatedAt: row.updated_at.toISOString(),
        scoreboard,
      });
    } catch (err) {
      if (err instanceof AppError && err.code === 'MATCH_NOT_FOUND') {
        continue;
      }
      throw err;
    }
  }
  return summaries;
}

export async function getMatchSummary(matchId: string): Promise<MatchSummary> {
  const row = await ensureMatchExists(matchId);
  const scoreboard = await getScoreboardForMatch(row.id, row.current_innings);
  return {
    id: row.id,
    title: row.title,
    status: row.status,
    currentInnings: row.current_innings,
    lastSeq: row.last_seq,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
    scoreboard,
  };
}

export async function getBallsSince(
  matchId: string,
  since = 0,
  limit = 500,
): Promise<BallEvent[]> {
  await ensureMatchExists(matchId);
  const safeSince = Math.max(0, Math.floor(since));
  const safeLimit = Math.min(Math.max(1, Math.floor(limit)), 1000);

  const res = await pool.query<BallRow>(
    `SELECT b.match_id, b.seq, b.innings, b.over_number, b.ball_in_over,
            b.batter, b.bowler, b.batter_runs, b.extras, b.extra_type,
            b.is_wicket, b.is_legal, c.text AS commentary, b.created_at
     FROM balls b
     LEFT JOIN commentary c
       ON c.match_id = b.match_id AND c.ball_seq = b.seq
     WHERE b.match_id = $1 AND b.seq > $2
     ORDER BY b.seq ASC
     LIMIT $3`,
    [matchId, safeSince, safeLimit],
  );

  return res.rows.map(toBallEvent);
}

/**
 * Atomically allocates the next match sequence number and persists the ball
 * inside a single PostgreSQL transaction (PRD Step 11).
 */
export async function persistBall(input: PersistBallInput): Promise<BallEvent> {
  const isLegal = isLegalDelivery(input.extraType);

  return withTransaction(async (client) => {
    const seqRes = await client.query<{ last_seq: number }>(
      `UPDATE matches
       SET last_seq = last_seq + 1,
           current_innings = $2,
           status = 'live',
           updated_at = NOW()
       WHERE id = $1
       RETURNING last_seq`,
      [input.matchId, input.innings],
    );

    const nextSeq = seqRes.rows[0]?.last_seq;
    if (nextSeq === undefined) {
      throw new AppError(404, `Match '${input.matchId}' not found`, 'MATCH_NOT_FOUND');
    }

    const insertRes = await client.query<Omit<BallRow, 'commentary'>>(
      `INSERT INTO balls (
         match_id, seq, innings, over_number, ball_in_over,
         batter, bowler, batter_runs, extras, extra_type, is_wicket, is_legal
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
       RETURNING match_id, seq, innings, over_number, ball_in_over,
                 batter, bowler, batter_runs, extras, extra_type,
                 is_wicket, is_legal, created_at`,
      [
        input.matchId,
        nextSeq,
        input.innings,
        input.over,
        input.ballInOver,
        input.batter,
        input.bowler,
        input.runs,
        input.extras,
        input.extraType,
        input.isWicket,
        isLegal,
      ],
    );

    const row = insertRes.rows[0];
    if (!row) {
      throw new AppError(500, 'Failed to persist ball', 'BALL_PERSIST_FAILED');
    }

    return toBallEvent({ ...row, commentary: null });
  });
}
