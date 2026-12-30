import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { BallEvent, ScoreboardData } from "../types";
import {
  applyBallsToScoreboard,
  MAX_BALLS_IN_MEMORY,
  mergeBallsBounded,
} from "./ballFeed";

function makeBall(overrides: Partial<BallEvent> & { seq: number }): BallEvent {
  return {
    type: "ball",
    matchId: "demo",
    innings: 1,
    over: 0,
    ballInOver: 1,
    batter: "V. Kohli",
    bowler: "M. Starc",
    runs: 0,
    extras: 0,
    extraType: null,
    isWicket: false,
    isLegal: true,
    commentary: null,
    createdAt: "2026-12-30T00:00:00.000Z",
    ...overrides,
  };
}

function makeScoreboard(overrides: Partial<ScoreboardData> = {}): ScoreboardData {
  return {
    matchId: "demo",
    innings: 1,
    runs: 50,
    wickets: 1,
    legalBalls: 30,
    overs: "5.0",
    runRate: 10,
    lastSeq: 100,
    ...overrides,
  };
}

describe("applyBallsToScoreboard", () => {
  it("is idempotent and ignores balls with seq <= scoreboard.lastSeq", () => {
    const base = makeScoreboard({ lastSeq: 100, runs: 50, legalBalls: 30, overs: "5.0" });
    const next = applyBallsToScoreboard(base, [
      makeBall({ seq: 99, runs: 4 }),
      makeBall({ seq: 100, runs: 6 }),
    ]);

    assert.equal(next, base);
  });

  it("applies legal runs, extras (wides/noballs vs legbyes), and wickets correctly", () => {
    const base = makeScoreboard({
      lastSeq: 100,
      runs: 50,
      wickets: 1,
      legalBalls: 30,
      overs: "5.0",
      runRate: 10,
    });

    const next = applyBallsToScoreboard(base, [
      makeBall({ seq: 101, runs: 4, isLegal: true }),
      makeBall({ seq: 102, runs: 0, extras: 1, extraType: "wide", isLegal: false }),
      makeBall({ seq: 103, runs: 1, extras: 1, extraType: "noball", isLegal: false }),
      makeBall({ seq: 104, runs: 0, extras: 1, extraType: "legbye", isLegal: true }),
      makeBall({ seq: 105, runs: 0, isWicket: true, isLegal: true }),
    ]);

    // +4 +1 +2 +1 +0 = +8 runs -> 58; +3 legal balls -> 33 (5.3); +1 wicket -> 2
    assert.equal(next.runs, 58);
    assert.equal(next.wickets, 2);
    assert.equal(next.legalBalls, 33);
    assert.equal(next.overs, "5.3");
    assert.equal(next.runRate, Number(((58 * 6) / 33).toFixed(2)));
    assert.equal(next.lastSeq, 105);
  });

  it("handles out-of-order and duplicate balls within a single batch", () => {
    const base = makeScoreboard({ lastSeq: 100, runs: 50, legalBalls: 30 });
    const next = applyBallsToScoreboard(base, [
      makeBall({ seq: 102, runs: 6 }),
      makeBall({ seq: 101, runs: 1 }),
      makeBall({ seq: 102, runs: 6 }), // duplicate in batch
    ]);

    assert.equal(next.runs, 57);
    assert.equal(next.legalBalls, 32);
    assert.equal(next.overs, "5.2");
    assert.equal(next.lastSeq, 102);
  });

  it("resets scoreboard baseline on innings rollover and ignores older innings", () => {
    const base = makeScoreboard({
      innings: 1,
      runs: 185,
      wickets: 7,
      legalBalls: 120,
      overs: "20.0",
      lastSeq: 500,
    });

    const next = applyBallsToScoreboard(base, [
      makeBall({ seq: 501, innings: 2, runs: 4, isLegal: true }),
      makeBall({ seq: 502, innings: 2, runs: 0, isWicket: true, isLegal: true }),
      makeBall({ seq: 503, innings: 1, runs: 6, isLegal: true }), // stale innings ignored
    ]);

    assert.equal(next.innings, 2);
    assert.equal(next.runs, 4);
    assert.equal(next.wickets, 1);
    assert.equal(next.legalBalls, 2);
    assert.equal(next.overs, "0.2");
    assert.equal(next.runRate, 12);
    assert.equal(next.lastSeq, 503);
  });
});

describe("mergeBallsBounded", () => {
  it("appends in-order balls without losing ordering", () => {
    const prev = [makeBall({ seq: 10 }), makeBall({ seq: 11 })];
    const merged = mergeBallsBounded(prev, [makeBall({ seq: 12 }), makeBall({ seq: 13 })]);
    assert.deepEqual(
      merged.map((b) => b.seq),
      [10, 11, 12, 13],
    );
  });

  it("deduplicates out-of-order balls and preserves existing commentary", () => {
    const prev = [
      makeBall({ seq: 10, commentary: "Cracked through covers!" }),
      makeBall({ seq: 12 }),
    ];
    const merged = mergeBallsBounded(prev, [
      makeBall({ seq: 11 }),
      makeBall({ seq: 10, commentary: null }),
    ]);

    assert.deepEqual(
      merged.map((b) => b.seq),
      [10, 11, 12],
    );
    assert.equal(merged[0]?.commentary, "Cracked through covers!");
  });

  it("caps buffer length to maxSize keeping the newest balls", () => {
    const prev = Array.from({ length: MAX_BALLS_IN_MEMORY }, (_, i) =>
      makeBall({ seq: i + 1 }),
    );
    const merged = mergeBallsBounded(prev, [
      makeBall({ seq: MAX_BALLS_IN_MEMORY + 1 }),
      makeBall({ seq: MAX_BALLS_IN_MEMORY + 2 }),
    ]);

    assert.equal(merged.length, MAX_BALLS_IN_MEMORY);
    assert.equal(merged[0]?.seq, 3);
    assert.equal(merged[merged.length - 1]?.seq, MAX_BALLS_IN_MEMORY + 2);
  });
});
