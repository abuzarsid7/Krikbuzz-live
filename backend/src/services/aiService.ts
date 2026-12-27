import { z } from 'zod';
import { env } from '../config/env.js';
import { pool } from '../db/pool.js';
import { matchHub } from '../sockets/matchSocket.js';
import type { BallEvent } from '../types/index.js';
import { ensureMatchExists, getScoreboardForMatch } from './matchService.js';

const AI_TIMEOUT_MS = 8_000;
const DEFAULT_GROQ_MODEL = 'openai/gpt-oss-120b';
const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash';
const DEFAULT_OPENAI_MODEL = 'gpt-4o-mini';

export const askSchema = z.object({
  question: z.string().trim().min(1, 'Question is required').max(500, 'Question is too long'),
});

// Deterministic abusive/hate/harassment word list for instant & offline-safe moderation
const DISALLOWED_PATTERNS: readonly RegExp[] = [
  /\b(fuck|fucking|fucker|shit|bullshit|bitch|asshole|bastard|dickhead|cunt|motherfucker)\b/i,
  /\b(idiot|moron|stupid|dumbass|loser|trash)\s+(fan|player|umpire|team|you)\b/i,
  /\b(kill\s+yourself|kys|go\s+die|die\s+in\s+a\s+fire|i\s+will\s+kill)\b/i,
  /\b(slur|nigger|faggot|retard|chink|spic|kike)\b/i,
];

export interface ModerationResult {
  allowed: boolean;
  reason?: string;
}

async function callLLM(systemPrompt: string, userPrompt: string): Promise<string | null> {
  const apiKey = env.AI_PROVIDER_API_KEY.trim();
  if (!apiKey) {
    return null;
  }

  try {
    // 1. Groq (OpenAI-compatible API, keys start with gsk_)
    if (apiKey.startsWith('gsk_')) {
      const model = env.AI_PROVIDER_MODEL || DEFAULT_GROQ_MODEL;
      const body: Record<string, unknown> = {
        model,
        temperature: 0.2,
        max_completion_tokens: 512,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      };

      // Reasoning models like openai/gpt-oss-120b support reasoning_effort; use 'low' for fast, concise responses
      if (model.includes('gpt-oss')) {
        body.reasoning_effort = 'low';
      }

      const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(AI_TIMEOUT_MS),
      });
      if (!response.ok) {
        return null;
      }
      const data = (await response.json()) as {
        choices?: Array<{ message?: { content?: string | null } }>;
      };
      return data.choices?.[0]?.message?.content?.trim() || null;
    }

    // 2. Google AI Studio / Gemini API keys (AIza... and AQ....)
    if (apiKey.startsWith('AIza') || apiKey.startsWith('AQ.')) {
      const model = env.AI_PROVIDER_MODEL || DEFAULT_GEMINI_MODEL;
      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-goog-api-key': apiKey,
          },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemPrompt }] },
            contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
            generationConfig: { temperature: 0.2, maxOutputTokens: 160 },
          }),
          signal: AbortSignal.timeout(AI_TIMEOUT_MS),
        },
      );
      if (!response.ok) {
        return null;
      }
      const data = (await response.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      return data.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || null;
    }

    // 3. OpenAI (sk-...)
    const model = env.AI_PROVIDER_MODEL || DEFAULT_OPENAI_MODEL;
    const response = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0.2,
        max_tokens: 160,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      }),
      signal: AbortSignal.timeout(AI_TIMEOUT_MS),
    });
    if (!response.ok) {
      return null;
    }
    const data = (await response.json()) as {
      choices?: Array<{ message?: { content?: string | null } }>;
    };
    return data.choices?.[0]?.message?.content?.trim() || null;
  } catch {
    // AI outages or timeouts must never crash or block live match functionality
    return null;
  }
}

export async function moderateChatMessage(text: string): Promise<ModerationResult> {
  for (const pattern of DISALLOWED_PATTERNS) {
    if (pattern.test(text)) {
      return { allowed: false, reason: 'Contains abusive or disallowed language' };
    }
  }

  const llmDecision = await callLLM(
    'You are a strict chat moderator for a sports match chat. Reply ONLY with ALLOW or REJECT. Reject profanity, slurs, harassment, threats, hate speech, or abuse. Allow normal sports banter.',
    text,
  );

  if (llmDecision && llmDecision.toUpperCase().startsWith('REJECT')) {
    return { allowed: false, reason: 'Flagged by AI moderation' };
  }

  return { allowed: true };
}

export function buildGroundedFallbackCommentary(ball: BallEvent): string {
  const overLabel = `${ball.over}.${ball.ballInOver}`;

  if (ball.isWicket) {
    return `${overLabel}: WICKET! ${ball.bowler} dismisses ${ball.batter}!`;
  }
  if (ball.extraType === 'wide') {
    const total = ball.runs + ball.extras;
    return `${overLabel}: Wide from ${ball.bowler}, ${total} extra ${total === 1 ? 'run' : 'runs'} added.`;
  }
  if (ball.extraType === 'noball') {
    const total = ball.runs + ball.extras;
    return `${overLabel}: No-ball by ${ball.bowler}, ${total} ${total === 1 ? 'run' : 'runs'} to the total.`;
  }
  if (ball.extraType === 'bye' || ball.extraType === 'legbye') {
    const label = ball.extraType === 'bye' ? 'byes' : 'leg-byes';
    return `${overLabel}: ${ball.extras} ${label} off ${ball.bowler}'s delivery to ${ball.batter}.`;
  }
  if (ball.runs === 6) {
    return `${overLabel}: SIX! ${ball.batter} launches ${ball.bowler} over the ropes!`;
  }
  if (ball.runs === 4) {
    return `${overLabel}: FOUR! ${ball.batter} finds the boundary off ${ball.bowler}.`;
  }
  if (ball.runs === 0) {
    return `${overLabel}: Dot ball — ${ball.bowler} keeps ${ball.batter} quiet.`;
  }
  return `${overLabel}: ${ball.batter} takes ${ball.runs} ${ball.runs === 1 ? 'run' : 'runs'} off ${ball.bowler}.`;
}

export async function generateBallCommentary(ball: BallEvent): Promise<string> {
  const prompt = JSON.stringify({
    over: ball.over,
    ballInOver: ball.ballInOver,
    batter: ball.batter,
    bowler: ball.bowler,
    runs: ball.runs,
    extras: ball.extras,
    extraType: ball.extraType,
    isWicket: ball.isWicket,
  });

  const aiLine = await callLLM(
    'Write exactly one crisp sentence of cricket commentary using ONLY the provided JSON ball data. Never invent players, scores, venues, or events not in the JSON.',
    prompt,
  );

  return aiLine ? aiLine.replace(/\s+/g, ' ').slice(0, 280) : buildGroundedFallbackCommentary(ball);
}

/**
 * Generates and stores one line of commentary asynchronously without blocking live ball delivery.
 */
export async function generateAndStoreCommentary(ball: BallEvent): Promise<string> {
  const text = await generateBallCommentary(ball);

  await pool.query(
    `INSERT INTO commentary (match_id, ball_seq, text)
     VALUES ($1, $2, $3)
     ON CONFLICT (match_id, ball_seq) DO NOTHING`,
    [ball.matchId, ball.seq, text],
  );

  matchHub.broadcastEvent(ball.matchId, {
    type: 'commentary',
    matchId: ball.matchId,
    ballSeq: ball.seq,
    text,
  });

  return text;
}

interface MatchFactSnapshot {
  matchId: string;
  title: string;
  status: string;
  totalBalls: number;
  scoreboard: {
    innings: number;
    runs: number;
    wickets: number;
    overs: string;
    runRate: number;
  };
  totalExtras: number;
  topBatters: Array<{ batter: string; runs: number; ballsFaced: number }>;
  topBowlers: Array<{ bowler: string; wickets: number; runsConceded: number; legalBalls: number }>;
  lastBall: {
    seq: number;
    over: number;
    ballInOver: number;
    batter: string;
    bowler: string;
    runs: number;
    extras: number;
    extraType: string | null;
    isWicket: boolean;
  } | null;
}

export function answerFromMatchFacts(question: string, facts: MatchFactSnapshot): string {
  if (facts.totalBalls === 0) {
    return 'There is no stored ball data for this match yet, so I cannot answer match statistics questions yet.';
  }

  const q = question.toLowerCase();

  if (/\b(top\s+scorer|most\s+runs|highest\s+scorer|leading\s+run|best\s+batter)\b/.test(q)) {
    const top = facts.topBatters[0];
    if (!top) {
      return 'The stored match data does not have batter statistics yet.';
    }
    return `The top scorer so far is ${top.batter} with ${top.runs} runs off ${top.ballsFaced} balls.`;
  }

  if (/\b(most\s+wickets|top\s+bowler|best\s+bowler|leading\s+wicket)\b/.test(q)) {
    const top = facts.topBowlers[0];
    if (!top) {
      return 'The stored match data does not have bowler statistics yet.';
    }
    return `The leading bowler so far is ${top.bowler} with ${top.wickets} ${top.wickets === 1 ? 'wicket' : 'wickets'} for ${top.runsConceded} runs.`;
  }

  if (/\b(score|runs|wickets|overs|run\s*rate|current\s+status)\b/.test(q)) {
    const s = facts.scoreboard;
    return `In innings ${s.innings}, the score is ${s.runs}/${s.wickets} in ${s.overs} overs (run rate: ${s.runRate}).`;
  }

  if (/\b(extras|wides|no[\s-]?balls)\b/.test(q)) {
    return `There have been ${facts.totalExtras} extra runs conceded in the stored match data.`;
  }

  if (/\b(last\s+ball|latest\s+ball|recent\s+ball)\b/.test(q) && facts.lastBall) {
    const b = facts.lastBall;
    return `The latest delivery (seq ${b.seq}, over ${b.over}.${b.ballInOver}) was bowled by ${b.bowler} to ${b.batter}: ${b.runs} batter runs, ${b.extras} extras${b.isWicket ? ', and a wicket' : ''}.`;
  }

  return 'I cannot answer that from the stored match data. I can only answer questions about recorded scores, overs, run rate, extras, batters, bowlers, and deliveries in this match.';
}

export async function askTheMatch(matchId: string, input: unknown): Promise<{ answer: string }> {
  const { question } = askSchema.parse(input);
  const match = await ensureMatchExists(matchId);
  const scoreboard = await getScoreboardForMatch(matchId, match.current_innings);

  const [countRes, battersRes, bowlersRes, lastBallRes] = await Promise.all([
    pool.query<{ total_balls: number; total_extras: number }>(
      `SELECT COUNT(*)::int AS total_balls, COALESCE(SUM(extras), 0)::int AS total_extras
       FROM balls
       WHERE match_id = $1`,
      [matchId],
    ),
    pool.query<{ batter: string; runs: number; balls_faced: number }>(
      `SELECT batter,
              COALESCE(SUM(batter_runs), 0)::int AS runs,
              COUNT(*) FILTER (WHERE extra_type IS DISTINCT FROM 'wide')::int AS balls_faced
       FROM balls
       WHERE match_id = $1
       GROUP BY batter
       ORDER BY runs DESC, balls_faced ASC, batter ASC
       LIMIT 10`,
      [matchId],
    ),
    pool.query<{ bowler: string; wickets: number; runs_conceded: number; legal_balls: number }>(
      `SELECT bowler,
              COUNT(*) FILTER (WHERE is_wicket)::int AS wickets,
              COALESCE(SUM(batter_runs + CASE WHEN extra_type IN ('wide', 'noball') THEN extras ELSE 0 END), 0)::int AS runs_conceded,
              COUNT(*) FILTER (WHERE is_legal)::int AS legal_balls
       FROM balls
       WHERE match_id = $1
       GROUP BY bowler
       ORDER BY wickets DESC, runs_conceded ASC, bowler ASC
       LIMIT 10`,
      [matchId],
    ),
    pool.query<{
      seq: number;
      over_number: number;
      ball_in_over: number;
      batter: string;
      bowler: string;
      batter_runs: number;
      extras: number;
      extra_type: string | null;
      is_wicket: boolean;
    }>(
      `SELECT seq, over_number, ball_in_over, batter, bowler, batter_runs, extras, extra_type, is_wicket
       FROM balls
       WHERE match_id = $1
       ORDER BY seq DESC
       LIMIT 1`,
      [matchId],
    ),
  ]);

  const lastRow = lastBallRes.rows[0];
  const facts: MatchFactSnapshot = {
    matchId: match.id,
    title: match.title,
    status: match.status,
    totalBalls: countRes.rows[0]?.total_balls ?? 0,
    scoreboard: {
      innings: scoreboard.innings,
      runs: scoreboard.runs,
      wickets: scoreboard.wickets,
      overs: scoreboard.overs,
      runRate: scoreboard.runRate,
    },
    totalExtras: countRes.rows[0]?.total_extras ?? 0,
    topBatters: battersRes.rows.map((r) => ({
      batter: r.batter,
      runs: r.runs,
      ballsFaced: r.balls_faced,
    })),
    topBowlers: bowlersRes.rows.map((r) => ({
      bowler: r.bowler,
      wickets: r.wickets,
      runsConceded: r.runs_conceded,
      legalBalls: r.legal_balls,
    })),
    lastBall: lastRow
      ? {
          seq: lastRow.seq,
          over: lastRow.over_number,
          ballInOver: lastRow.ball_in_over,
          batter: lastRow.batter,
          bowler: lastRow.bowler,
          runs: lastRow.batter_runs,
          extras: lastRow.extras,
          extraType: lastRow.extra_type,
          isWicket: lastRow.is_wicket,
        }
      : null,
  };

  if (facts.totalBalls === 0) {
    return { answer: answerFromMatchFacts(question, facts) };
  }

  const aiAnswer = await callLLM(
    'You are Krikbuzz Live "Ask the Match" assistant. Answer the user question using ONLY the provided JSON match data. Never invent statistics, players, venues, weather, or numbers. If the provided JSON does not contain enough information to answer, clearly say you cannot answer from the stored match data.',
    `Match data:\n${JSON.stringify(facts)}\n\nQuestion: ${question}`,
  );

  return { answer: aiAnswer ?? answerFromMatchFacts(question, facts) };
}
