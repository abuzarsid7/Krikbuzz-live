import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createSlidingWindowRateLimiter } from '../src/middleware/rateLimit.js';
import {
  answerFromMatchFacts,
  buildGroundedFallbackCommentary,
  moderateChatMessage,
} from '../src/services/aiService.js';
import { getBucketForRuns, scorePrediction } from '../src/services/predictionService.js';
import {
  calculateRunRate,
  calculateScoreboard,
  formatOvers,
  isLegalDelivery,
} from '../src/services/scoreService.js';
import type { BallEvent } from '../src/types/index.js';

describe('Cricket score calculations (Step 15)', () => {
  it('identifies legal deliveries correctly', () => {
    assert.equal(isLegalDelivery(null), true);
    assert.equal(isLegalDelivery('bye'), true);
    assert.equal(isLegalDelivery('legbye'), true);
    assert.equal(isLegalDelivery('penalty'), true);
    assert.equal(isLegalDelivery('wide'), false);
    assert.equal(isLegalDelivery('noball'), false);
  });

  it('formats overs using legal balls only (base-6, not decimal)', () => {
    assert.equal(formatOvers(0), '0.0');
    assert.equal(formatOvers(1), '0.1');
    assert.equal(formatOvers(6), '1.0');
    assert.equal(formatOvers(45), '7.3');
  });

  it('calculates run rate safely including zero legal balls', () => {
    assert.equal(calculateRunRate(0, 0), 0);
    assert.equal(calculateRunRate(5, 0), 0);
    assert.equal(calculateRunRate(12, 6), 12);
    assert.equal(calculateRunRate(45, 45), 6);
    assert.equal(calculateRunRate(50, 36), 8.33);
  });

  it('computes scoreboard accurately across dot, runs, wide, noball, bye, legbye, wicket, and innings', () => {
    const balls = [
      // Innings 1: 6 legal balls + 1 wide + 1 noball
      { seq: 1, innings: 1, batterRuns: 0, extras: 0, extraType: null, isWicket: false, isLegal: true },
      { seq: 2, innings: 1, batterRuns: 4, extras: 0, extraType: null, isWicket: false, isLegal: true },
      { seq: 3, innings: 1, batterRuns: 0, extras: 1, extraType: 'wide' as const, isWicket: false, isLegal: false },
      { seq: 4, innings: 1, batterRuns: 2, extras: 1, extraType: 'noball' as const, isWicket: false, isLegal: false },
      { seq: 5, innings: 1, batterRuns: 0, extras: 2, extraType: 'bye' as const, isWicket: false, isLegal: true },
      { seq: 6, innings: 1, batterRuns: 0, extras: 1, extraType: 'legbye' as const, isWicket: false, isLegal: true },
      { seq: 7, innings: 1, batterRuns: 0, extras: 0, extraType: null, isWicket: true, isLegal: true },
      { seq: 8, innings: 1, batterRuns: 6, extras: 0, extraType: null, isWicket: false, isLegal: true },
      // Innings 2: 1 legal ball
      { seq: 9, innings: 2, batterRuns: 1, extras: 0, extraType: null, isWicket: false, isLegal: true },
    ];

    const innings1 = calculateScoreboard('demo', balls, 1);
    assert.equal(innings1.runs, 17);
    assert.equal(innings1.wickets, 1);
    assert.equal(innings1.legalBalls, 6);
    assert.equal(innings1.overs, '1.0');
    assert.equal(innings1.runRate, 17);
    assert.equal(innings1.lastSeq, 9);

    const innings2 = calculateScoreboard('demo', balls, 2);
    assert.equal(innings2.runs, 1);
    assert.equal(innings2.wickets, 0);
    assert.equal(innings2.legalBalls, 1);
    assert.equal(innings2.overs, '0.1');
    assert.equal(innings2.runRate, 6);
  });
});

describe('Prediction buckets and scoring (M4)', () => {
  it('maps runs to buckets and awards 10 / 3 / 0 points consistently', () => {
    assert.equal(getBucketForRuns(0), '0-5');
    assert.equal(getBucketForRuns(5), '0-5');
    assert.equal(getBucketForRuns(6), '6-10');
    assert.equal(getBucketForRuns(10), '6-10');
    assert.equal(getBucketForRuns(11), '11+');

    assert.equal(scorePrediction('0-5', 4), 10);
    assert.equal(scorePrediction('0-5', 8), 3);
    assert.equal(scorePrediction('0-5', 14), 0);

    assert.equal(scorePrediction('6-10', 9), 10);
    assert.equal(scorePrediction('6-10', 2), 3);
    assert.equal(scorePrediction('6-10', 15), 3);

    assert.equal(scorePrediction('11+', 12), 10);
    assert.equal(scorePrediction('11+', 7), 3);
    assert.equal(scorePrediction('11+', 3), 0);
  });
});

describe('Sliding-window chat rate limiter (M5)', () => {
  it('allows 5 requests in 10 seconds, blocks the 6th, and recovers after window slides', () => {
    const limiter = createSlidingWindowRateLimiter({ maxRequests: 5, windowMs: 10_000 });
    const t0 = 1_000_000;

    for (let i = 0; i < 5; i++) {
      assert.equal(limiter.check('user-1', t0 + i * 100).allowed, true);
    }

    const blocked = limiter.check('user-1', t0 + 1_000);
    assert.equal(blocked.allowed, false);
    assert.ok(blocked.retryAfterMs > 0);

    // Different user is unaffected
    assert.equal(limiter.check('user-2', t0 + 1_000).allowed, true);

    // After 10s from the first message, user-1 can post again
    assert.equal(limiter.check('user-1', t0 + 10_001).allowed, true);
  });
});

describe('AI grounding, commentary fallback, and moderation (M5/M6)', () => {
  it('generates grounded one-line commentary strictly from ball data', () => {
    const ball: BallEvent = {
      type: 'ball',
      seq: 12,
      matchId: 'demo',
      innings: 1,
      over: 1,
      ballInOver: 6,
      batter: 'V. Kohli',
      bowler: 'M. Starc',
      runs: 6,
      extras: 0,
      extraType: null,
      isWicket: false,
      isLegal: true,
      commentary: null,
      createdAt: new Date().toISOString(),
    };
    const line = buildGroundedFallbackCommentary(ball);
    assert.ok(line.includes('V. Kohli'));
    assert.ok(line.includes('M. Starc'));
    assert.ok(line.includes('SIX'));
  });

  it('answers strictly from stored facts and refuses when data is unavailable', () => {
    const facts = {
      matchId: 'demo',
      title: 'Demo Match',
      status: 'live',
      totalBalls: 6,
      scoreboard: { innings: 1, runs: 14, wickets: 1, overs: '1.0', runRate: 14 },
      totalExtras: 2,
      topBatters: [{ batter: 'V. Kohli', runs: 10, ballsFaced: 4 }],
      topBowlers: [{ bowler: 'M. Starc', wickets: 1, runsConceded: 14, legalBalls: 6 }],
      lastBall: null,
    };

    const topScorer = answerFromMatchFacts('Who is the top scorer?', facts);
    assert.ok(topScorer.includes('V. Kohli'));
    assert.ok(topScorer.includes('10 runs'));

    const unknown = answerFromMatchFacts('What is the weather at the stadium?', facts);
    assert.ok(unknown.toLowerCase().includes('cannot answer'));
  });

  it('moderates abusive chat messages while allowing normal fan messages', async () => {
    const ok = await moderateChatMessage('What a cover drive! Go India!');
    assert.equal(ok.allowed, true);

    const bad = await moderateChatMessage('You are such a fucking asshole');
    assert.equal(bad.allowed, false);
  });
});
