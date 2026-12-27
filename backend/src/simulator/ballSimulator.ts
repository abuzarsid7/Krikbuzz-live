import { pool } from '../db/pool.js';
import { generateAndStoreCommentary } from '../services/aiService.js';
import { ensureMatchExists, persistBall } from '../services/matchService.js';
import { lockPredictionsForOver, scorePredictionsForOver } from '../services/predictionService.js';
import { sendWicketPushNotifications } from '../services/pushService.js';
import { matchHub } from '../sockets/matchSocket.js';
import type { BallEvent, ExtraType } from '../types/index.js';

const BATTERS = [
  'R. Sharma',
  'S. Gill',
  'V. Kohli',
  'S. Yadav',
  'K. L. Rahul',
  'H. Pandya',
  'R. Jadeja',
  'A. Patel',
  'J. Bumrah',
  'M. Siraj',
  'K. Yadav',
];

const BOWLERS = [
  'M. Starc',
  'P. Cummins',
  'J. Hazlewood',
  'A. Zampa',
  'G. Maxwell',
  'M. Marsh',
];

interface DeliveryTemplate {
  runs: number;
  extras: number;
  extraType: ExtraType;
  isWicket: boolean;
}

// Weighted realistic T20 delivery outcomes
const OUTCOMES: readonly DeliveryTemplate[] = [
  { runs: 0, extras: 0, extraType: null, isWicket: false },
  { runs: 0, extras: 0, extraType: null, isWicket: false },
  { runs: 0, extras: 0, extraType: null, isWicket: false },
  { runs: 1, extras: 0, extraType: null, isWicket: false },
  { runs: 1, extras: 0, extraType: null, isWicket: false },
  { runs: 1, extras: 0, extraType: null, isWicket: false },
  { runs: 2, extras: 0, extraType: null, isWicket: false },
  { runs: 2, extras: 0, extraType: null, isWicket: false },
  { runs: 3, extras: 0, extraType: null, isWicket: false },
  { runs: 4, extras: 0, extraType: null, isWicket: false },
  { runs: 4, extras: 0, extraType: null, isWicket: false },
  { runs: 6, extras: 0, extraType: null, isWicket: false },
  { runs: 0, extras: 1, extraType: 'wide', isWicket: false },
  { runs: 1, extras: 1, extraType: 'noball', isWicket: false },
  { runs: 0, extras: 1, extraType: 'legbye', isWicket: false },
  { runs: 0, extras: 0, extraType: null, isWicket: true },
];

interface SimulatorState {
  innings: number;
  over: number;
  legalBallsInOver: number;
  wickets: number;
  strikerIndex: number;
  bowlerIndex: number;
}

class MatchSimulatorManager {
  private readonly timers = new Map<string, NodeJS.Timeout>();
  private readonly inFlight = new Set<string>();
  private readonly states = new Map<string, SimulatorState>();

  private async getOrInitState(matchId: string): Promise<SimulatorState> {
    const cached = this.states.get(matchId);
    if (cached) {
      return cached;
    }

    const res = await pool.query<{
      innings: number;
      legal_balls: number;
      wickets: number;
    }>(
      `SELECT innings,
              COUNT(*) FILTER (WHERE is_legal)::int AS legal_balls,
              COUNT(*) FILTER (WHERE is_wicket)::int AS wickets
       FROM balls
       WHERE match_id = $1
       GROUP BY innings
       ORDER BY innings DESC
       LIMIT 1`,
      [matchId],
    );

    const latest = res.rows[0];
    if (!latest) {
      const initial: SimulatorState = {
        innings: 1,
        over: 0,
        legalBallsInOver: 0,
        wickets: 0,
        strikerIndex: 0,
        bowlerIndex: 0,
      };
      this.states.set(matchId, initial);
      return initial;
    }

    const state: SimulatorState = {
      innings: latest.innings,
      over: Math.floor(latest.legal_balls / 6),
      legalBallsInOver: latest.legal_balls % 6,
      wickets: latest.wickets,
      strikerIndex: latest.wickets % BATTERS.length,
      bowlerIndex: Math.floor(latest.legal_balls / 6) % BOWLERS.length,
    };
    this.states.set(matchId, state);
    return state;
  }

  async emitNextBall(matchId: string): Promise<BallEvent | null> {
    if (this.inFlight.has(matchId)) {
      return null;
    }

    this.inFlight.add(matchId);
    try {
      await ensureMatchExists(matchId);
      const state = await this.getOrInitState(matchId);

      // Advance innings when 20 overs or 10 wickets are reached (looping continuously for demo)
      if (state.over >= 20 || state.wickets >= 10) {
        state.innings += 1;
        state.over = 0;
        state.legalBallsInOver = 0;
        state.wickets = 0;
        state.strikerIndex = 0;
        state.bowlerIndex = 0;
      }

      const template =
        OUTCOMES[Math.floor(Math.random() * OUTCOMES.length)] ?? OUTCOMES[0]!;
      const isLegal = template.extraType !== 'wide' && template.extraType !== 'noball';
      const ballInOver = isLegal ? state.legalBallsInOver + 1 : state.legalBallsInOver;

      const batter = BATTERS[state.strikerIndex % BATTERS.length] ?? 'Batter A';
      const bowler = BOWLERS[state.bowlerIndex % BOWLERS.length] ?? 'Bowler A';

      // Lock open predictions as soon as the over starts
      if (state.legalBallsInOver === 0) {
        await lockPredictionsForOver(matchId, state.innings, state.over);
      }

      // Step 11: Persist atomically BEFORE broadcasting
      const persistedBall = await persistBall({
        matchId,
        innings: state.innings,
        over: state.over,
        ballInOver,
        batter,
        bowler,
        runs: template.runs,
        extras: template.extras,
        extraType: template.extraType,
        isWicket: template.isWicket,
      });

      // Broadcast immediately so connected clients receive the ball well within 1s
      matchHub.broadcastBall(persistedBall);

      // Fire-and-forget AI commentary generation (never blocks score delivery)
      void generateAndStoreCommentary(persistedBall).catch((err: unknown) => {
        console.error(`Async commentary generation failed for ${matchId}#${persistedBall.seq}:`, err);
      });

      // Fire-and-forget background Web Push notifications on wickets (never blocks score delivery)
      if (persistedBall.isWicket) {
        void sendWicketPushNotifications(persistedBall).catch((err: unknown) => {
          console.error(`Async wicket push failed for ${matchId}#${persistedBall.seq}:`, err);
        });
      }

      // Advance simulator state
      if (template.isWicket) {
        state.wickets += 1;
        state.strikerIndex = (state.strikerIndex + 1) % BATTERS.length;
      } else if (template.runs % 2 === 1) {
        state.strikerIndex = (state.strikerIndex + 1) % BATTERS.length;
      }

      if (isLegal) {
        state.legalBallsInOver += 1;
        if (state.legalBallsInOver >= 6) {
          const completedOver = state.over;
          const completedInnings = state.innings;
          state.over += 1;
          state.legalBallsInOver = 0;
          state.bowlerIndex = (state.bowlerIndex + 1) % BOWLERS.length;

          // Score predictions for the completed over and notify leaderboard listeners
          const scoredCount = await scorePredictionsForOver(
            matchId,
            completedInnings,
            completedOver,
          );
          if (scoredCount > 0) {
            matchHub.broadcastEvent(matchId, { type: 'leaderboard', matchId });
          }
        }
      }

      return persistedBall;
    } finally {
      this.inFlight.delete(matchId);
    }
  }

  start(matchId: string, intervalMs = 3_000): boolean {
    if (this.timers.has(matchId)) {
      return false;
    }

    const timer = setInterval(() => {
      void this.emitNextBall(matchId).catch((err: unknown) => {
        console.error(`Ball simulator tick error for match '${matchId}':`, err);
      });
    }, intervalMs);

    this.timers.set(matchId, timer);
    return true;
  }

  stop(matchId: string): boolean {
    const timer = this.timers.get(matchId);
    if (!timer) {
      return false;
    }
    clearInterval(timer);
    this.timers.delete(matchId);
    return true;
  }

  stopAll(): void {
    for (const timer of this.timers.values()) {
      clearInterval(timer);
    }
    this.timers.clear();
  }

  isRunning(matchId: string): boolean {
    return this.timers.has(matchId);
  }
}

export const ballSimulator = new MatchSimulatorManager();
