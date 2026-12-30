import type { BallEvent, ScoreboardData } from "@/types";

/** Number of most-recent balls fetched on initial page load (bounded hydration). */
export const RECENT_BALL_WINDOW = 120;

/** Upper bound on balls kept in client memory for the feed/commentary views. */
export const MAX_BALLS_IN_MEMORY = 300;

function formatOvers(legalBalls: number): string {
  return `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
}

function calculateRunRate(runs: number, legalBalls: number): number {
  return legalBalls > 0 ? Number(((runs * 6) / legalBalls).toFixed(2)) : 0;
}

/**
 * Applies balls (any order) on top of an authoritative server scoreboard snapshot.
 *
 * - Idempotent: balls with `seq <= scoreboard.lastSeq` are already counted and skipped.
 * - A ball from a later innings resets the baseline to that innings.
 * - Uses the same legal-ball / run-rate rules as the backend `scoreService`.
 */
export function applyBallsToScoreboard(
  scoreboard: ScoreboardData,
  balls: readonly BallEvent[],
): ScoreboardData {
  const pending = balls
    .filter((b) => b.seq > scoreboard.lastSeq)
    .sort((a, b) => a.seq - b.seq);
  if (pending.length === 0) {
    return scoreboard;
  }

  let { innings, runs, wickets, legalBalls, lastSeq } = scoreboard;

  for (const ball of pending) {
    if (ball.seq <= lastSeq) continue;
    lastSeq = ball.seq;

    if (ball.innings > innings) {
      innings = ball.innings;
      runs = 0;
      wickets = 0;
      legalBalls = 0;
    } else if (ball.innings < innings) {
      continue;
    }

    runs += ball.runs + ball.extras;
    if (ball.isWicket) wickets += 1;
    if (ball.isLegal) legalBalls += 1;
  }

  return {
    matchId: scoreboard.matchId,
    innings,
    runs,
    wickets,
    legalBalls,
    overs: formatOvers(legalBalls),
    runRate: calculateRunRate(runs, legalBalls),
    lastSeq,
  };
}

/**
 * Merges incoming balls into the ordered feed by `seq` (deduplicated), preserving any
 * commentary already attached, and keeps only the most recent `maxSize` balls.
 */
export function mergeBallsBounded(
  prev: readonly BallEvent[],
  incoming: readonly BallEvent[],
  maxSize = MAX_BALLS_IN_MEMORY,
): BallEvent[] {
  if (incoming.length === 0) {
    return prev as BallEvent[];
  }

  const prevLastSeq = prev.length > 0 ? prev[prev.length - 1]!.seq : 0;
  let isStrictlyAppending = true;
  let cursor = prevLastSeq;
  for (const ball of incoming) {
    if (ball.seq <= cursor) {
      isStrictlyAppending = false;
      break;
    }
    cursor = ball.seq;
  }

  let merged: BallEvent[];
  if (isStrictlyAppending) {
    // Fast path: in-order live/replay delivery, no re-sort required.
    merged = prev.concat(incoming);
  } else {
    const bySeq = new Map<number, BallEvent>();
    for (const b of prev) bySeq.set(b.seq, b);
    for (const b of incoming) {
      const existing = bySeq.get(b.seq);
      bySeq.set(b.seq, { ...b, commentary: b.commentary ?? existing?.commentary ?? null });
    }
    merged = Array.from(bySeq.values()).sort((a, b) => a.seq - b.seq);
  }

  return merged.length > maxSize ? merged.slice(merged.length - maxSize) : merged;
}
