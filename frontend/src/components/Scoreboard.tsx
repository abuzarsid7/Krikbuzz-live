"use client";

import type { ReactNode } from "react";
import type { BallEvent, ConnectionStatus, MatchSummary, ScoreboardData } from "@/types";
import { ConnectionBadge } from "./StatusStates";

interface ScoreboardProps {
  match: MatchSummary;
  scoreboard: ScoreboardData;
  balls: BallEvent[];
  connectionStatus: ConnectionStatus;
  actions?: ReactNode;
}

function getBallChip(ball: BallEvent): { text: string; className: string } {
  if (ball.isWicket) {
    return {
      text: "W",
      className: "bg-rose-500 text-white border-rose-400",
    };
  }
  if (ball.extraType === "wide") {
    return {
      text: `${ball.runs + ball.extras}Wd`,
      className: "bg-slate-800 text-amber-300 border-amber-500/40",
    };
  }
  if (ball.extraType === "noball") {
    return {
      text: `${ball.runs + ball.extras}Nb`,
      className: "bg-slate-800 text-amber-300 border-amber-500/40",
    };
  }
  if (ball.runs === 6) {
    return {
      text: "6",
      className: "bg-violet-500 text-white border-violet-400",
    };
  }
  if (ball.runs === 4) {
    return {
      text: "4",
      className: "bg-emerald-500 text-slate-950 border-emerald-400",
    };
  }
  if (ball.extraType === "bye" || ball.extraType === "legbye") {
    return {
      text: `${ball.extras}${ball.extraType === "bye" ? "B" : "Lb"}`,
      className: "bg-slate-800 text-sky-300 border-sky-500/30",
    };
  }
  return {
    text: String(ball.runs),
    className:
      ball.runs === 0
        ? "bg-slate-800/80 text-slate-400 border-slate-700"
        : "bg-slate-800 text-slate-100 border-slate-700",
  };
}

export function Scoreboard({ match, scoreboard, balls, connectionStatus, actions }: ScoreboardProps) {
  const latestBall = balls[balls.length - 1] ?? null;
  const recentBalls = balls.slice(-12);

  return (
    <section
      aria-label="Live scoreboard"
      className="rounded-2xl border border-slate-800 bg-gradient-to-br from-slate-900 via-slate-900 to-emerald-950/40 p-4 shadow-lg sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-xs font-medium uppercase tracking-wider text-emerald-400">
            Innings {scoreboard.innings} · {match.status}
          </p>
          <h1 className="mt-0.5 text-lg font-bold tracking-tight text-white sm:text-xl">
            {match.title}
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {actions}
          <ConnectionBadge status={connectionStatus} />
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-end justify-between gap-4">
        <div className="flex items-baseline gap-3">
          <p
            aria-live="polite"
            className="font-mono text-4xl font-extrabold tracking-tight text-white tabular-nums sm:text-5xl"
          >
            {scoreboard.runs}/{scoreboard.wickets}
          </p>
          <p className="font-mono text-base font-semibold text-slate-300 tabular-nums sm:text-lg">
            ({scoreboard.overs} ov)
          </p>
        </div>

        <div className="flex items-center gap-4 text-xs sm:text-sm">
          <div className="rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-1.5">
            <span className="text-slate-400">CRR </span>
            <span className="font-mono font-semibold text-emerald-300 tabular-nums">
              {scoreboard.runRate.toFixed(2)}
            </span>
          </div>
          <div className="rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-1.5">
            <span className="text-slate-400">Seq </span>
            <span className="font-mono font-semibold text-slate-200 tabular-nums">
              #{scoreboard.lastSeq}
            </span>
          </div>
        </div>
      </div>

      {latestBall && (
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-300">
          <span>
            <span className="text-slate-400">Batter:</span>{" "}
            <strong className="font-semibold text-white">{latestBall.batter}</strong>
          </span>
          <span>
            <span className="text-slate-400">Bowler:</span>{" "}
            <strong className="font-semibold text-white">{latestBall.bowler}</strong>
          </span>
        </div>
      )}

      <div className="mt-4 border-t border-slate-800/80 pt-3">
        <p className="mb-2 text-[11px] font-medium uppercase tracking-wider text-slate-400">
          Recent deliveries
        </p>
        {recentBalls.length === 0 ? (
          <p className="text-xs text-slate-400">Waiting for first delivery...</p>
        ) : (
          <div className="flex flex-wrap items-center gap-1.5">
            {recentBalls.map((ball) => {
              const chip = getBallChip(ball);
              return (
                <span
                  key={ball.seq}
                  title={`Over ${ball.over}.${ball.ballInOver} — ${ball.batter} vs ${ball.bowler}`}
                  className={`inline-flex h-7 min-w-7 items-center justify-center rounded-full border px-1.5 font-mono text-xs font-bold tabular-nums ${chip.className}`}
                >
                  {chip.text}
                </span>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
