"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ApiError, api } from "@/api/client";
import { useAuth } from "@/features/auth/AuthContext";
import {
  buildMatchReturnPath,
  consumePendingAction,
  savePendingAction,
} from "@/lib/authRedirect";
import type { PredictionBucket, PredictionRecord, ScoreboardData } from "@/types";
import { AuthPrompt } from "./AuthPrompt";
import { EmptyState, ErrorBanner } from "./StatusStates";

interface PredictionProps {
  matchId: string;
  scoreboard: ScoreboardData;
  leaderboardVersion: number;
}

const BUCKETS: Array<{ value: PredictionBucket; label: string; hint: string }> = [
  { value: "0-5", label: "0–5 runs", hint: "Tight over" },
  { value: "6-10", label: "6–10 runs", hint: "Steady scoring" },
  { value: "11+", label: "11+ runs", hint: "Big over" },
];

export function Prediction({ matchId, scoreboard, leaderboardVersion }: PredictionProps) {
  const { user, token } = useAuth();
  const [predictions, setPredictions] = useState<PredictionRecord[]>([]);
  const [selectedBucket, setSelectedBucket] = useState<PredictionBucket>(
    () => consumePendingAction(matchId, "predict")?.bucket ?? "6-10",
  );
  const [showAuthPrompt, setShowAuthPrompt] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const currentCompletedOvers = Math.floor(scoreboard.legalBalls / 6);
  const targetInnings = scoreboard.innings;
  // Next unstarted over: if current over has balls bowled (or match has started), predict the next over
  const targetOver = scoreboard.lastSeq === 0 ? 0 : currentCompletedOvers + 1;

  const loadMyPredictions = useCallback(async () => {
    if (!token) {
      setPredictions([]);
      setLoadError(null);
      return;
    }
    setIsLoading(true);
    setLoadError(null);
    try {
      const res = await api.getMyPredictions(matchId, token);
      setPredictions(res.predictions);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Could not load your predictions.");
    } finally {
      setIsLoading(false);
    }
  }, [matchId, token]);

  useEffect(() => {
    if (!token) {
      return;
    }

    let active = true;
    api
      .getMyPredictions(matchId, token)
      .then((res) => {
        if (active) {
          setPredictions(res.predictions);
          setLoadError(null);
        }
      })
      .catch((err: unknown) => {
        if (active) {
          setLoadError(err instanceof Error ? err.message : "Could not load your predictions.");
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
  }, [matchId, token, leaderboardVersion, targetOver]);

  const visiblePredictions = useMemo(
    () => (token ? predictions : []),
    [token, predictions],
  );

  const existingForTarget = useMemo(
    () =>
      visiblePredictions.find(
        (p) => p.innings === targetInnings && p.over === targetOver,
      ) ?? null,
    [visiblePredictions, targetInnings, targetOver],
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !token) {
      savePendingAction({ type: "predict", matchId, bucket: selectedBucket });
      setShowAuthPrompt(true);
      return;
    }
    setError(null);
    setSuccessMsg(null);
    setIsSubmitting(true);

    try {
      const res = await api.createPrediction(matchId, token, {
        innings: targetInnings,
        over: targetOver,
        bucket: selectedBucket,
      });
      setPredictions((prev) => [res.prediction, ...prev]);
      setSuccessMsg(`Prediction locked in for Over ${targetOver + 1} (${selectedBucket} runs)!`);
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError("Could not submit prediction. Please try again.");
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <section
      aria-label="Over predictions"
      className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4"
    >
      <div className="mb-3 flex items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-200">
            Predict Next Over
          </h2>
          <p className="text-xs text-slate-400">
            10 pts exact bucket · 3 pts adjacent bucket
          </p>
        </div>
        <span className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 font-mono text-xs font-semibold text-emerald-300">
          Innings {targetInnings} · Over {targetOver + 1}
        </span>
      </div>

      {!user || !token ? (
        <div className="space-y-3">
          <form onSubmit={handleSubmit} className="space-y-3">
            <fieldset>
              <legend className="sr-only">Choose runs bucket for next over</legend>
              <div className="grid grid-cols-3 gap-2">
                {BUCKETS.map((bucket) => {
                  const active = selectedBucket === bucket.value;
                  return (
                    <button
                      key={bucket.value}
                      type="button"
                      onClick={() => setSelectedBucket(bucket.value)}
                      aria-pressed={active}
                      className={`rounded-xl border p-2.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 ${
                        active
                          ? "border-emerald-400 bg-emerald-500/15 text-white"
                          : "border-slate-800 bg-slate-950/60 text-slate-300 hover:border-slate-700"
                      }`}
                    >
                      <div className="font-mono text-xs font-bold">{bucket.label}</div>
                      <div className="mt-0.5 text-[11px] text-slate-400">{bucket.hint}</div>
                    </button>
                  );
                })}
              </div>
            </fieldset>

            <button
              type="submit"
              className="w-full rounded-xl bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 transition-colors hover:bg-emerald-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-300"
            >
              Lock In {selectedBucket} Runs
            </button>
          </form>

          {showAuthPrompt ? (
            <AuthPrompt
              message={`Sign in or create an account to lock in your ${selectedBucket} runs prediction for Over ${targetOver + 1}.`}
              nextPath={buildMatchReturnPath(matchId, "predict")}
              onBeforeNavigate={() =>
                savePendingAction({ type: "predict", matchId, bucket: selectedBucket })
              }
            />
          ) : (
            <AuthPrompt
              message="Sign in to submit one prediction per over and climb the leaderboard."
              nextPath={buildMatchReturnPath(matchId, "predict")}
              onBeforeNavigate={() =>
                savePendingAction({ type: "predict", matchId, bucket: selectedBucket })
              }
            />
          )}
        </div>
      ) : (
        <>
          {error && (
            <div className="mb-3">
              <ErrorBanner message={error} />
            </div>
          )}

          {successMsg && (
            <p
              role="status"
              className="mb-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200"
            >
              {successMsg}
            </p>
          )}

          {existingForTarget ? (
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-100">
              <p className="font-semibold">
                Submitted for Over {existingForTarget.over + 1}:{" "}
                <span className="font-mono">{existingForTarget.bucket}</span> runs
              </p>
              <p className="mt-1 text-emerald-200/80">
                Status: <span className="capitalize">{existingForTarget.status}</span> · Locks automatically when the over starts.
              </p>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-3">
              <fieldset>
                <legend className="sr-only">Choose runs bucket for next over</legend>
                <div className="grid grid-cols-3 gap-2">
                  {BUCKETS.map((bucket) => {
                    const active = selectedBucket === bucket.value;
                    return (
                      <button
                        key={bucket.value}
                        type="button"
                        onClick={() => setSelectedBucket(bucket.value)}
                        aria-pressed={active}
                        className={`rounded-xl border p-2.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 ${
                          active
                            ? "border-emerald-400 bg-emerald-500/15 text-white"
                            : "border-slate-800 bg-slate-950/60 text-slate-300 hover:border-slate-700"
                        }`}
                      >
                        <div className="font-mono text-xs font-bold">{bucket.label}</div>
                        <div className="mt-0.5 text-[11px] text-slate-400">{bucket.hint}</div>
                      </button>
                    );
                  })}
                </div>
              </fieldset>

              <button
                type="submit"
                disabled={isSubmitting}
                className="w-full rounded-xl bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 transition-colors hover:bg-emerald-400 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-300"
              >
                {isSubmitting ? "Submitting..." : `Lock In ${selectedBucket} Runs`}
              </button>
            </form>
          )}

          <div className="mt-4 border-t border-slate-800 pt-3">
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
              Your Predictions
            </h3>
            {isLoading && visiblePredictions.length === 0 ? (
              <p className="text-xs text-slate-400">Loading predictions...</p>
            ) : loadError ? (
              <ErrorBanner message={loadError} onRetry={() => void loadMyPredictions()} />
            ) : visiblePredictions.length === 0 ? (
              <EmptyState
                title="No predictions yet"
                description="Pick a runs bucket above before the next over begins."
              />
            ) : (
              <ul className="max-h-48 space-y-1.5 overflow-y-auto pr-1">
                {visiblePredictions.map((p) => (
                  <li
                    key={p.id}
                    className="flex items-center justify-between rounded-lg border border-slate-800/80 bg-slate-950/50 px-3 py-2 text-xs"
                  >
                    <span className="font-mono text-slate-200">
                      Inn {p.innings} · Ov {p.over + 1} · <strong>{p.bucket}</strong>
                    </span>
                    <span className="flex items-center gap-2">
                      <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-medium uppercase text-slate-300">
                        {p.status}
                      </span>
                      {p.status === "scored" && (
                        <span className="font-mono font-semibold text-emerald-300">
                          +{p.points} pts
                        </span>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
    </section>
  );
}
