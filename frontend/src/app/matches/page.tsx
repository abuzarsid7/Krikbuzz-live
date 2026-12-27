"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/api/client";
import { EmptyState, ErrorBanner, LoadingCard } from "@/components/StatusStates";
import type { MatchSummary } from "@/types";

export default function MatchesPage() {
  const [matches, setMatches] = useState<MatchSummary[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadMatches = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const res = await api.listMatches();
      setMatches(res.matches);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load matches");
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    api
      .listMatches()
      .then((res) => {
        if (active) {
          setMatches(res.matches);
          setError(null);
        }
      })
      .catch((err: unknown) => {
        if (active) {
          setError(err instanceof Error ? err.message : "Failed to load matches");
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
  }, []);

  return (
    <section aria-label="Live matches" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white">Live Matches</h1>
          <p className="text-xs text-slate-400">
            Select a match to open the real-time match centre.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadMatches()}
          className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400"
        >
          Refresh
        </button>
      </div>

      {isLoading ? (
        <LoadingCard label="Loading matches..." />
      ) : error ? (
        <ErrorBanner message={error} onRetry={() => void loadMatches()} />
      ) : matches.length === 0 ? (
        <EmptyState
          title="No matches available"
          description="Matches will appear here once scheduled or started."
        />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          {matches.map((match) => (
            <Link
              key={match.id}
              href={`/match/${encodeURIComponent(match.id)}`}
              className="group rounded-2xl border border-slate-800 bg-slate-900/70 p-5 transition-colors hover:border-emerald-500/50 hover:bg-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-semibold uppercase text-emerald-300">
                  <span aria-hidden="true" className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
                  {match.status}
                </span>
                <span className="font-mono text-xs text-slate-400">ID: {match.id}</span>
              </div>

              <h2 className="mt-3 text-base font-bold text-white group-hover:text-emerald-300">
                {match.title}
              </h2>

              <div className="mt-4 flex items-baseline justify-between border-t border-slate-800 pt-3">
                <div>
                  <span className="font-mono text-2xl font-extrabold text-white tabular-nums">
                    {match.scoreboard.runs}/{match.scoreboard.wickets}
                  </span>
                  <span className="ml-2 font-mono text-xs text-slate-400 tabular-nums">
                    ({match.scoreboard.overs} ov)
                  </span>
                </div>
                <span className="font-mono text-xs text-emerald-300 tabular-nums">
                  CRR {match.scoreboard.runRate.toFixed(2)}
                </span>
              </div>
            </Link>
          ))}
        </div>
      )}
    </section>
  );
}
