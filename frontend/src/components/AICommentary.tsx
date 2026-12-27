"use client";

import { useState } from "react";
import { ApiError, api } from "@/api/client";
import { useAuth } from "@/features/auth/AuthContext";
import {
  buildMatchReturnPath,
  consumePendingAction,
  savePendingAction,
} from "@/lib/authRedirect";
import type { BallEvent } from "@/types";
import { AuthPrompt } from "./AuthPrompt";
import { ErrorBanner } from "./StatusStates";

interface AICommentaryProps {
  matchId: string;
  balls: BallEvent[];
}

const SUGGESTED_QUESTIONS = [
  "Who is the top scorer?",
  "Who has the most wickets?",
  "What is the current score and run rate?",
];

export function AICommentary({ matchId, balls }: AICommentaryProps) {
  const { user, token } = useAuth();
  const [question, setQuestion] = useState(
    () => consumePendingAction(matchId, "ask")?.question ?? "",
  );
  const [showAuthPrompt, setShowAuthPrompt] = useState(false);
  const [answer, setAnswer] = useState<string | null>(null);
  const [lastAsked, setLastAsked] = useState<string | null>(null);
  const [isAsking, setIsAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const latestCommentaries = [...balls]
    .reverse()
    .filter((b) => Boolean(b.commentary))
    .slice(0, 5);

  const submitQuestion = async (q: string) => {
    const trimmed = q.trim();
    if (!trimmed) return;

    if (!user || !token) {
      setQuestion(trimmed);
      savePendingAction({ type: "ask", matchId, question: trimmed });
      setShowAuthPrompt(true);
      return;
    }

    setError(null);
    setIsAsking(true);
    setLastAsked(trimmed);
    try {
      const res = await api.askMatch(matchId, token, trimmed);
      setAnswer(res.answer);
      setQuestion("");
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError("AI assistant is temporarily unavailable. Live scores remain unaffected.");
      }
    } finally {
      setIsAsking(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void submitQuestion(question);
  };

  return (
    <section
      aria-label="AI commentary and Ask the Match"
      className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4"
    >
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-200">
          Ask the Match (AI)
        </h2>
        <span className="rounded-full border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 text-[10px] font-medium text-sky-300">
          Grounded in stored data
        </span>
      </div>

      <div className="space-y-3">
        <div className="flex flex-wrap gap-1.5">
          {SUGGESTED_QUESTIONS.map((q) => (
            <button
              key={q}
              type="button"
              disabled={isAsking}
              onClick={() => void submitQuestion(q)}
              className="rounded-full border border-slate-700 bg-slate-950/70 px-2.5 py-1 text-[11px] text-slate-300 transition-colors hover:border-emerald-500/50 hover:text-emerald-200 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400"
            >
              {q}
            </button>
          ))}
        </div>

        <form onSubmit={handleSubmit} className="flex gap-2">
          <label htmlFor="ask-match-input" className="sr-only">
            Ask a question about this match
          </label>
          <input
            id="ask-match-input"
            type="text"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            maxLength={500}
            placeholder="Ask e.g. Who is the top scorer?"
            className="min-w-0 flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:border-emerald-400 focus:outline-none"
          />
          <button
            type="submit"
            disabled={isAsking || !question.trim()}
            className="rounded-xl bg-sky-500 px-3.5 py-2 text-xs font-semibold text-slate-950 transition-colors hover:bg-sky-400 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300"
          >
            {isAsking ? "Asking..." : "Ask"}
          </button>
        </form>

        {(!user || !token) && (
          <AuthPrompt
            message={
              showAuthPrompt
                ? "Sign in or create an account to ask the AI assistant — your question is saved."
                : "Sign in or create an account to ask questions about stored match stats."
            }
            nextPath={buildMatchReturnPath(matchId, "ask")}
            onBeforeNavigate={() => {
              const trimmed = question.trim();
              if (trimmed) {
                savePendingAction({ type: "ask", matchId, question: trimmed });
              }
            }}
          />
        )}

        {error && <ErrorBanner message={error} onRetry={lastAsked ? () => void submitQuestion(lastAsked) : undefined} />}

        {answer && (
          <div
            role="status"
            aria-live="polite"
            className="rounded-xl border border-sky-500/30 bg-sky-500/10 p-3 text-xs text-sky-100"
          >
            {lastAsked && (
              <p className="mb-1 text-[11px] font-medium text-sky-300/80">
                Q: {lastAsked}
              </p>
            )}
            <p className="leading-relaxed">{answer}</p>
          </div>
        )}
      </div>

      <div className="mt-4 border-t border-slate-800 pt-3">
        <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
          Latest AI Commentary
        </h3>
        {latestCommentaries.length === 0 ? (
          <p className="text-xs text-slate-400">
            AI commentary lines will appear here asynchronously after each ball.
          </p>
        ) : (
          <ul className="space-y-1.5">
            {latestCommentaries.map((b) => (
              <li
                key={b.seq}
                className="rounded-lg border border-slate-800/80 bg-slate-950/50 px-3 py-2 text-xs text-slate-300"
              >
                <span className="mr-1.5 font-mono text-[11px] text-emerald-400">
                  {b.over}.{b.ballInOver}
                </span>
                <span>{b.commentary}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
