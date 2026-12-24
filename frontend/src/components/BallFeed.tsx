"use client";

import type { BallEvent } from "@/types";
import { EmptyState } from "./StatusStates";

interface BallFeedProps {
  balls: BallEvent[];
}

function getOutcomeBadge(ball: BallEvent): { label: string; style: string } {
  if (ball.isWicket) {
    return { label: "OUT", style: "bg-rose-500/20 text-rose-300 border-rose-500/40" };
  }
  if (ball.extraType === "wide") {
    return {
      label: `${ball.runs + ball.extras} WD`,
      style: "bg-amber-500/15 text-amber-300 border-amber-500/30",
    };
  }
  if (ball.extraType === "noball") {
    return {
      label: `${ball.runs + ball.extras} NB`,
      style: "bg-amber-500/15 text-amber-300 border-amber-500/30",
    };
  }
  if (ball.runs === 6) {
    return { label: "6", style: "bg-violet-500/20 text-violet-300 border-violet-500/40" };
  }
  if (ball.runs === 4) {
    return { label: "4", style: "bg-emerald-500/20 text-emerald-300 border-emerald-500/40" };
  }
  if (ball.extraType === "bye" || ball.extraType === "legbye") {
    return {
      label: `${ball.extras} ${ball.extraType === "bye" ? "B" : "LB"}`,
      style: "bg-sky-500/15 text-sky-300 border-sky-500/30",
    };
  }
  return {
    label: String(ball.runs),
    style: "bg-slate-800 text-slate-200 border-slate-700",
  };
}

export function BallFeed({ balls }: BallFeedProps) {
  const orderedLatestFirst = [...balls].reverse().slice(0, 60);

  return (
    <section
      aria-label="Ball-by-ball feed"
      className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4"
    >
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-200">
          Ball-by-Ball Feed
        </h2>
        <span className="font-mono text-xs text-slate-400 tabular-nums">
          {balls.length} {balls.length === 1 ? "ball" : "balls"}
        </span>
      </div>

      {orderedLatestFirst.length === 0 ? (
        <EmptyState
          title="No deliveries bowled yet"
          description="Live ball-by-ball updates will appear here automatically as deliveries arrive."
        />
      ) : (
        <ol className="max-h-[480px] space-y-2 overflow-y-auto pr-1">
          {orderedLatestFirst.map((ball) => {
            const badge = getOutcomeBadge(ball);
            return (
              <li
                key={ball.seq}
                className="flex items-start gap-3 rounded-xl border border-slate-800/90 bg-slate-950/60 p-3"
              >
                <div className="flex flex-col items-center gap-1 pt-0.5">
                  <span
                    className={`inline-flex min-w-11 items-center justify-center rounded-lg border px-2 py-0.5 font-mono text-xs font-bold tabular-nums ${badge.style}`}
                  >
                    {badge.label}
                  </span>
                  <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                    {ball.over}.{ball.ballInOver}
                  </span>
                </div>

                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-medium text-slate-100">
                      {ball.bowler} <span className="text-slate-500">to</span> {ball.batter}
                    </span>
                    <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                      seq #{ball.seq}
                    </span>
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-slate-300">
                    {ball.commentary ??
                      (ball.isWicket
                        ? `Wicket! ${ball.batter} dismissed by ${ball.bowler}.`
                        : `${ball.runs + ball.extras} ${ball.runs + ball.extras === 1 ? "run" : "runs"} scored.`)}
                  </p>
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
