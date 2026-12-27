"use client";

import { useCallback, useEffect, useState } from "react";
import { api } from "@/api/client";
import { useAuth } from "@/features/auth/AuthContext";
import type { LeaderboardEntry } from "@/types";
import { EmptyState, ErrorBanner, LoadingCard } from "./StatusStates";

interface LeaderboardProps {
  matchId: string;
  refreshVersion: number;
}

export function Leaderboard({ matchId, refreshVersion }: LeaderboardProps) {
  const { user } = useAuth();
  const [entries, setEntries] = useState<LeaderboardEntry[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchLeaderboard = useCallback(async () => {
    setError(null);
    try {
      const res = await api.getLeaderboard(matchId);
      setEntries(res.leaderboard);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load leaderboard");
    } finally {
      setIsLoading(false);
    }
  }, [matchId]);

  useEffect(() => {
    let active = true;
    api
      .getLeaderboard(matchId)
      .then((res) => {
        if (active) {
          setEntries(res.leaderboard);
          setError(null);
        }
      })
      .catch((err: unknown) => {
        if (active) {
          setError(err instanceof Error ? err.message : "Failed to load leaderboard");
        }
      })
      .finally(() => {
        if (active) {
          setIsLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, [matchId, refreshVersion]);

  return (
    <section
      aria-label="Prediction leaderboard"
      className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4"
    >
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-200">
          Leaderboard
        </h2>
        <button
          type="button"
          onClick={() => void fetchLeaderboard()}
          className="rounded-md px-2 py-1 text-xs text-slate-400 hover:bg-slate-800 hover:text-slate-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400"
        >
          Refresh
        </button>
      </div>

      {isLoading ? (
        <LoadingCard label="Loading leaderboard..." />
      ) : error ? (
        <ErrorBanner message={error} onRetry={() => void fetchLeaderboard()} />
      ) : entries.length === 0 ? (
        <EmptyState
          title="No rankings yet"
          description="Submit over predictions to appear on the match leaderboard."
        />
      ) : (
        <ol className="space-y-1.5">
          {entries.map((entry) => {
            const isCurrentUser = user?.id === entry.userId;
            return (
              <li
                key={entry.userId}
                className={`flex items-center justify-between rounded-xl border px-3 py-2 text-xs ${
                  isCurrentUser
                    ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-100"
                    : "border-slate-800/80 bg-slate-950/60 text-slate-200"
                }`}
              >
                <div className="flex items-center gap-2.5">
                  <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-slate-800 font-mono text-[11px] font-bold text-slate-300 tabular-nums">
                    {entry.rank}
                  </span>
                  <div>
                    <p className="font-semibold">
                      {entry.name} {isCurrentUser && <span className="text-emerald-300">(You)</span>}
                    </p>
                    <p className="text-[11px] text-slate-400">
                      {entry.scoredPredictions} scored{" "}
                      {entry.scoredPredictions === 1 ? "over" : "overs"}
                    </p>
                  </div>
                </div>
                <span className="font-mono text-sm font-bold text-emerald-300 tabular-nums">
                  {entry.points} pts
                </span>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
