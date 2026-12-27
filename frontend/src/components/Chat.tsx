"use client";

import { useState } from "react";
import { ApiError, api } from "@/api/client";
import { useAuth } from "@/features/auth/AuthContext";
import {
  buildMatchReturnPath,
  consumePendingAction,
  savePendingAction,
} from "@/lib/authRedirect";
import type { ChatMessageRecord } from "@/types";
import { AuthPrompt } from "./AuthPrompt";
import { EmptyState, ErrorBanner } from "./StatusStates";

interface ChatProps {
  matchId: string;
  messages: ChatMessageRecord[];
  onMessageSent: (msg: ChatMessageRecord) => void;
}

export function Chat({ matchId, messages, onMessageSent }: ChatProps) {
  const { user, token } = useAuth();
  const [text, setText] = useState(
    () => consumePendingAction(matchId, "chat")?.text ?? "",
  );
  const [showAuthPrompt, setShowAuthPrompt] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = text.trim();
    if (!trimmed) return;

    if (!user || !token) {
      savePendingAction({ type: "chat", matchId, text: trimmed });
      setShowAuthPrompt(true);
      return;
    }

    setError(null);
    setIsSending(true);
    try {
      const res = await api.postChatMessage(matchId, token, trimmed);
      onMessageSent(res.message);
      setText("");
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 422) {
          setError("Message blocked by moderation. Please keep chat respectful.");
        } else if (err.status === 429) {
          setError("Slow down — max 5 messages per 10 seconds.");
        } else {
          setError(err.message);
        }
      } else {
        setError("Failed to send message. Please try again.");
      }
    } finally {
      setIsSending(false);
    }
  };

  return (
    <section
      aria-label="Live fan chat"
      className="flex flex-col rounded-2xl border border-slate-800 bg-slate-900/70 p-4"
    >
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-200">
          Fan Chat
        </h2>
        <span className="text-[11px] text-slate-400">Moderated · 5 msgs / 10s</span>
      </div>

      <div
        aria-live="polite"
        className="mb-3 max-h-72 space-y-2 overflow-y-auto pr-1"
      >
        {messages.length === 0 ? (
          <EmptyState
            title="No messages yet"
            description="Start the conversation about the match!"
          />
        ) : (
          messages.map((msg) => (
            <div
              key={msg.id}
              className="rounded-xl border border-slate-800/80 bg-slate-950/60 px-3 py-2 text-xs"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-emerald-300">{msg.userName}</span>
                <time
                  dateTime={msg.createdAt}
                  className="font-mono text-[10px] text-slate-500"
                >
                  {new Date(msg.createdAt).toLocaleTimeString([], {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </time>
              </div>
              <p className="mt-1 break-words text-slate-200">{msg.text}</p>
            </div>
          ))
        )}
      </div>

      {error && (
        <div className="mb-2">
          <ErrorBanner message={error} />
        </div>
      )}

      <form onSubmit={handleSend} className="flex gap-2">
        <label htmlFor="chat-input" className="sr-only">
          Chat message
        </label>
        <input
          id="chat-input"
          type="text"
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={500}
          placeholder={
            user && token
              ? "Say something about the match..."
              : "Write a message (sign in to send)..."
          }
          className="min-w-0 flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:border-emerald-400 focus:outline-none"
        />
        <button
          type="submit"
          disabled={isSending || !text.trim()}
          className="rounded-xl bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-slate-950 transition-colors hover:bg-emerald-400 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-300"
        >
          {isSending ? "..." : "Send"}
        </button>
      </form>

      {(!user || !token) && (
        <div className="mt-2.5">
          <AuthPrompt
            message={
              showAuthPrompt
                ? "Sign in or create an account to send your message — we'll keep your draft ready."
                : "Sign in or create an account to join the live fan chat."
            }
            nextPath={buildMatchReturnPath(matchId, "chat")}
            onBeforeNavigate={() => {
              const trimmed = text.trim();
              if (trimmed) {
                savePendingAction({ type: "chat", matchId, text: trimmed });
              }
            }}
          />
        </div>
      )}
    </section>
  );
}
