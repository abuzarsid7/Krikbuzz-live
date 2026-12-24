import type { ExtraType, Scoreboard } from '../types/index.js';

export interface ScoreBallInput {
  seq: number;
  innings: number;
  batterRuns: number;
  extras: number;
  extraType: ExtraType;
  isWicket: boolean;
  isLegal: boolean;
}

export function isLegalDelivery(extraType: ExtraType): boolean {
  return extraType !== 'wide' && extraType !== 'noball';
}

export function formatOvers(legalBalls: number): string {
  const safeBalls = Math.max(0, Math.floor(legalBalls));
  const completedOvers = Math.floor(safeBalls / 6);
  const ballsInCurrentOver = safeBalls % 6;
  return `${completedOvers}.${ballsInCurrentOver}`;
}

export function calculateRunRate(totalRuns: number, legalBalls: number): number {
  if (legalBalls <= 0) {
    return 0;
  }
  return Number(((totalRuns * 6) / legalBalls).toFixed(2));
}

export function calculateScoreboard(
  matchId: string,
  balls: ScoreBallInput[],
  targetInnings?: number,
): Scoreboard {
  const innings =
    targetInnings ??
    (balls.length > 0 ? Math.max(...balls.map((b) => b.innings)) : 1);

  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;
  let lastSeq = 0;

  for (const ball of balls) {
    if (ball.seq > lastSeq) {
      lastSeq = ball.seq;
    }
    if (ball.innings !== innings) {
      continue;
    }
    runs += ball.batterRuns + ball.extras;
    if (ball.isWicket) {
      wickets += 1;
    }
    if (ball.isLegal) {
      legalBalls += 1;
    }
  }

  return {
    matchId,
    innings,
    runs,
    wickets,
    legalBalls,
    overs: formatOvers(legalBalls),
    runRate: calculateRunRate(runs, legalBalls),
    lastSeq,
  };
}
