import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  calculateRunRate,
  calculateScoreboard,
  formatOvers,
  isLegalDelivery,
  type ScoreBallInput,
} from '../src/services/scoreService.js';

function makeBall(overrides: Partial<ScoreBallInput> & { seq: number }): ScoreBallInput {
  const extraType = overrides.extraType ?? null;
  return {
    seq: overrides.seq,
    innings: overrides.innings ?? 1,
    batterRuns: overrides.batterRuns ?? 0,
    extras: overrides.extras ?? 0,
    extraType,
    isWicket: overrides.isWicket ?? false,
    isLegal: overrides.isLegal ?? isLegalDelivery(extraType),
  };
}

describe('Step 15 — Cricket score & rule calculations', () => {
  it('Dot ball: increments legal balls and overs without adding runs or wickets', () => {
    const sb = calculateScoreboard('demo', [makeBall({ seq: 1 })]);
    assert.equal(sb.runs, 0);
    assert.equal(sb.wickets, 0);
    assert.equal(sb.legalBalls, 1);
    assert.equal(sb.overs, '0.1');
    assert.equal(sb.runRate, 0);
    assert.equal(sb.lastSeq, 1);
  });

  it('Batter scoring runs: accumulates singles, twos, threes, fours, and sixes accurately', () => {
    const balls = [
      makeBall({ seq: 1, batterRuns: 1 }),
      makeBall({ seq: 2, batterRuns: 2 }),
      makeBall({ seq: 3, batterRuns: 3 }),
      makeBall({ seq: 4, batterRuns: 4 }),
      makeBall({ seq: 5, batterRuns: 6 }),
    ];
    const sb = calculateScoreboard('demo', balls);
    assert.equal(sb.runs, 16);
    assert.equal(sb.wickets, 0);
    assert.equal(sb.legalBalls, 5);
    assert.equal(sb.overs, '0.5');
    assert.equal(sb.runRate, 19.2);
  });

  it('Wide: adds extras to team total without incrementing legal balls or overs', () => {
    assert.equal(isLegalDelivery('wide'), false);

    // Single wide on the very first ball of an innings
    const firstWide = calculateScoreboard('demo', [
      makeBall({ seq: 1, extras: 1, extraType: 'wide' }),
    ]);
    assert.equal(firstWide.runs, 1);
    assert.equal(firstWide.legalBalls, 0);
    assert.equal(firstWide.overs, '0.0');
    assert.equal(firstWide.runRate, 0);

    // Wide + 4 boundary wides (5 extras) after 1 legal dot ball
    const wideFive = calculateScoreboard('demo', [
      makeBall({ seq: 1 }),
      makeBall({ seq: 2, extras: 5, extraType: 'wide' }),
    ]);
    assert.equal(wideFive.runs, 5);
    assert.equal(wideFive.legalBalls, 1);
    assert.equal(wideFive.overs, '0.1');
    assert.equal(wideFive.runRate, 30);
  });

  it('No-ball: adds both batter runs and extra penalty without incrementing legal balls', () => {
    assert.equal(isLegalDelivery('noball'), false);

    const balls = [
      makeBall({ seq: 1, batterRuns: 4, extras: 1, extraType: 'noball' }),
      makeBall({ seq: 2, batterRuns: 6, extras: 1, extraType: 'noball' }),
    ];
    const sb = calculateScoreboard('demo', balls);
    assert.equal(sb.runs, 12);
    assert.equal(sb.legalBalls, 0);
    assert.equal(sb.overs, '0.0');
    assert.equal(sb.runRate, 0);

    // Next legal delivery (dot) brings overs to 0.1 and produces a finite run rate
    const afterLegal = calculateScoreboard('demo', [...balls, makeBall({ seq: 3 })]);
    assert.equal(afterLegal.runs, 12);
    assert.equal(afterLegal.legalBalls, 1);
    assert.equal(afterLegal.overs, '0.1');
    assert.equal(afterLegal.runRate, 72);
  });

  it('Bye and leg-bye: add extras to team total AND count as legal deliveries', () => {
    assert.equal(isLegalDelivery('bye'), true);
    assert.equal(isLegalDelivery('legbye'), true);

    const balls = [
      makeBall({ seq: 1, batterRuns: 0, extras: 4, extraType: 'bye' }),
      makeBall({ seq: 2, batterRuns: 0, extras: 1, extraType: 'legbye' }),
    ];
    const sb = calculateScoreboard('demo', balls);
    assert.equal(sb.runs, 5);
    assert.equal(sb.wickets, 0);
    assert.equal(sb.legalBalls, 2);
    assert.equal(sb.overs, '0.2');
    assert.equal(sb.runRate, 15);
  });

  it('Wicket: increments wickets on legal dismissals and handles stumping/run-out on illegal balls', () => {
    const balls = [
      makeBall({ seq: 1, isWicket: true }), // bowled/caught (legal)
      makeBall({ seq: 2, batterRuns: 1, isWicket: true }), // run-out after 1 run (legal)
      makeBall({ seq: 3, extras: 1, extraType: 'wide', isWicket: true }), // stumped off a wide (illegal)
    ];
    const sb = calculateScoreboard('demo', balls);
    assert.equal(sb.runs, 2);
    assert.equal(sb.wickets, 3);
    assert.equal(sb.legalBalls, 2);
    assert.equal(sb.overs, '0.2');
    assert.equal(sb.runRate, 6);
  });

  it('Over completion: uses base-6 legal ball counting even when extras occur mid-over', () => {
    assert.equal(formatOvers(0), '0.0');
    assert.equal(formatOvers(5), '0.5');
    assert.equal(formatOvers(6), '1.0');
    assert.equal(formatOvers(7), '1.1');
    assert.equal(formatOvers(45), '7.3');
    assert.equal(formatOvers(120), '20.0');

    // 8 total deliveries in over 0 (6 legal + 1 wide + 1 noball) -> exactly 1.0 over
    const overBalls: ScoreBallInput[] = [
      makeBall({ seq: 1, batterRuns: 1 }),
      makeBall({ seq: 2, extras: 1, extraType: 'wide' }),
      makeBall({ seq: 3, batterRuns: 0 }),
      makeBall({ seq: 4, batterRuns: 4 }),
      makeBall({ seq: 5, batterRuns: 1, extras: 1, extraType: 'noball' }),
      makeBall({ seq: 6, extras: 1, extraType: 'legbye' }),
      makeBall({ seq: 7, isWicket: true }),
      makeBall({ seq: 8, batterRuns: 2 }),
    ];
    const endOfOver = calculateScoreboard('demo', overBalls);
    assert.equal(endOfOver.legalBalls, 6);
    assert.equal(endOfOver.overs, '1.0');
    assert.equal(endOfOver.runs, 11);
    assert.equal(endOfOver.wickets, 1);

    // 7th legal ball transitions to 1.1
    const nextOverFirstBall = calculateScoreboard('demo', [
      ...overBalls,
      makeBall({ seq: 9, batterRuns: 1 }),
    ]);
    assert.equal(nextOverFirstBall.legalBalls, 7);
    assert.equal(nextOverFirstBall.overs, '1.1');
    assert.equal(nextOverFirstBall.runs, 12);
  });

  it('Run-rate calculation: handles zero legal balls safely and rounds to 2 decimals', () => {
    assert.equal(calculateRunRate(0, 0), 0);
    assert.equal(calculateRunRate(7, 0), 0);
    assert.equal(calculateRunRate(10, -3), 0);
    assert.equal(calculateRunRate(6, 6), 6);
    assert.equal(calculateRunRate(10, 6), 10);
    assert.equal(calculateRunRate(10, 9), 6.67);
    assert.equal(calculateRunRate(100, 72), 8.33);
    assert.equal(calculateRunRate(185, 120), 9.25);
  });

  it('Innings transition: isolates runs/wickets/overs per innings while tracking match-wide lastSeq', () => {
    const balls: ScoreBallInput[] = [
      // Innings 1: 1 over completed, 12 runs, 1 wicket
      makeBall({ seq: 1, innings: 1, batterRuns: 4 }),
      makeBall({ seq: 2, innings: 1, batterRuns: 0 }),
      makeBall({ seq: 3, innings: 1, batterRuns: 6 }),
      makeBall({ seq: 4, innings: 1, isWicket: true }),
      makeBall({ seq: 5, innings: 1, batterRuns: 1 }),
      makeBall({ seq: 6, innings: 1, extras: 1, extraType: 'bye' }),
      // Innings 2 begins at seq 7
      makeBall({ seq: 7, innings: 2, extras: 1, extraType: 'wide' }),
      makeBall({ seq: 8, innings: 2, batterRuns: 4 }),
      makeBall({ seq: 9, innings: 2, batterRuns: 1 }),
    ];

    // Default (no targetInnings) selects the latest innings (2)
    const current = calculateScoreboard('demo', balls);
    assert.equal(current.innings, 2);
    assert.equal(current.runs, 6);
    assert.equal(current.wickets, 0);
    assert.equal(current.legalBalls, 2);
    assert.equal(current.overs, '0.2');
    assert.equal(current.runRate, 18);
    assert.equal(current.lastSeq, 9);

    // Querying innings 1 explicitly still returns exact innings 1 totals
    const firstInnings = calculateScoreboard('demo', balls, 1);
    assert.equal(firstInnings.innings, 1);
    assert.equal(firstInnings.runs, 12);
    assert.equal(firstInnings.wickets, 1);
    assert.equal(firstInnings.legalBalls, 6);
    assert.equal(firstInnings.overs, '1.0');
    assert.equal(firstInnings.runRate, 12);
    assert.equal(firstInnings.lastSeq, 9);

    // Empty innings 3 before any ball is bowled resets cleanly to 0/0 (0.0)
    const emptyInnings = calculateScoreboard('demo', balls, 3);
    assert.equal(emptyInnings.innings, 3);
    assert.equal(emptyInnings.runs, 0);
    assert.equal(emptyInnings.wickets, 0);
    assert.equal(emptyInnings.legalBalls, 0);
    assert.equal(emptyInnings.overs, '0.0');
    assert.equal(emptyInnings.runRate, 0);
    assert.equal(emptyInnings.lastSeq, 9);
  });
});
