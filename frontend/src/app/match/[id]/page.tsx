"use client";

import { useParams, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, api } from "@/api/client";
import { AICommentary } from "@/components/AICommentary";
import { BallFeed } from "@/components/BallFeed";
import { Chat } from "@/components/Chat";
import { Leaderboard } from "@/components/Leaderboard";
import { Prediction } from "@/components/Prediction";
import { Scoreboard } from "@/components/Scoreboard";
import { ErrorBanner, LoadingCard } from "@/components/StatusStates";
import { WicketAlertToggle, WicketToast } from "@/components/WicketAlerts";
import { useAuth } from "@/features/auth/AuthContext";
import { useMatchFeed } from "@/hooks/useMatchFeed";
import { useWicketNotifications } from "@/hooks/useWicketNotifications";
import type { BallEvent } from "@/types";

type MobileTab = "feed" | "predict" | "chat" | "ai" | "ranks";

const MOBILE_TABS: Array<{ id: MobileTab; label: string }> = [
  { id: "feed", label: "Feed" },
  { id: "predict", label: "Predict" },
  { id: "chat", label: "Chat" },
  { id: "ai", label: "Ask AI" },
  { id: "ranks", label: "Ranks" },
];

export default function MatchCentrePage() {
  const params = useParams<{ id: string }>();
  const searchParams = useSearchParams();
  const matchId = params?.id ?? "demo";
  const initialAction = searchParams.get("action");
  const initialTab: MobileTab =
    initialAction === "predict" || initialAction === "chat"
      ? initialAction
      : initialAction === "ask"
        ? "ai"
        : "feed";
  const { user, token } = useAuth();
  const notifyWicketRef = useRef<(ball: BallEvent) => void>(() => {});
  const handleLiveBall = useCallback((ball: BallEvent) => {
    notifyWicketRef.current(ball);
  }, []);

  const {
    match,
    balls,
    scoreboard,
    chatMessages,
    connectionStatus,
    leaderboardVersion,
    isLoading,
    error,
    retry,
    appendLocalChat,
  } = useMatchFeed(matchId, token, handleLiveBall);

  const wicketAlerts = useWicketNotifications(matchId, match?.title, token);

  useEffect(() => {
    notifyWicketRef.current = wicketAlerts.notifyIfWicket;
  }, [wicketAlerts.notifyIfWicket]);

  const [activeTab, setActiveTab] = useState<MobileTab>(initialTab);
  const [simStatus, setSimStatus] = useState<string | null>(null);
  const [simError, setSimError] = useState<string | null>(null);
  const [simBusy, setSimBusy] = useState(false);

  const handleSimulate = async (action: "start" | "stop" | "once") => {
    if (!token) return;
    setSimBusy(true);
    setSimError(null);
    setSimStatus(null);
    try {
      const res = await api.simulateMatch(matchId, token, action);
      setSimStatus(`Simulator: ${res.status}`);
    } catch (err) {
      setSimError(err instanceof ApiError ? err.message : "Simulator action failed");
    } finally {
      setSimBusy(false);
    }
  };

  if (isLoading) {
    return <LoadingCard label="Loading live match centre..." />;
  }

  if (error || !match || !scoreboard) {
    return (
      <ErrorBanner
        message={error ?? "Match could not be loaded."}
        onRetry={retry}
      />
    );
  }

  return (
    <div className="space-y-4">
      <Scoreboard
        match={match}
        scoreboard={scoreboard}
        balls={balls}
        connectionStatus={connectionStatus}
        actions={
          <WicketAlertToggle
            enabled={wicketAlerts.enabled}
            permission={wicketAlerts.permission}
            onToggle={() => void wicketAlerts.toggle()}
          />
        }
      />

      {wicketAlerts.statusMessage && (
        <p
          role="status"
          className="rounded-xl border border-slate-800 bg-slate-900/70 px-4 py-2 text-xs text-slate-300"
        >
          {wicketAlerts.statusMessage}
        </p>
      )}

      {wicketAlerts.activeAlert && (
        <WicketToast
          alert={wicketAlerts.activeAlert}
          onDismiss={wicketAlerts.dismissAlert}
        />
      )}

      {connectionStatus === "offline" && (
        <ErrorBanner
          message="Live connection lost. Scores will resync automatically once reconnected."
          onRetry={retry}
        />
      )}

      {user?.role === "admin" && (
        <section
          aria-label="Admin simulator controls"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs"
        >
          <div className="flex items-center gap-2 text-amber-200">
            <span className="font-semibold uppercase tracking-wider">Admin Controls</span>
            {simStatus && <span className="text-emerald-300">· {simStatus}</span>}
            {simError && <span className="text-rose-300">· {simError}</span>}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={simBusy}
              onClick={() => void handleSimulate("once")}
              className="rounded-lg bg-amber-400 px-2.5 py-1 font-semibold text-slate-950 hover:bg-amber-300 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-200"
            >
              Bowl 1 Ball
            </button>
            <button
              type="button"
              disabled={simBusy}
              onClick={() => void handleSimulate("start")}
              className="rounded-lg border border-amber-400/40 px-2.5 py-1 font-medium text-amber-100 hover:bg-amber-500/20 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-200"
            >
              Start Loop
            </button>
            <button
              type="button"
              disabled={simBusy}
              onClick={() => void handleSimulate("stop")}
              className="rounded-lg border border-rose-400/40 px-2.5 py-1 font-medium text-rose-200 hover:bg-rose-500/20 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-300"
            >
              Stop
            </button>
          </div>
        </section>
      )}

      {/* Mobile-first tab bar with keyboard arrow navigation */}
      <div
        role="tablist"
        aria-label="Match centre sections"
        className="grid grid-cols-5 gap-1 rounded-xl border border-slate-800 bg-slate-900 p-1 lg:hidden"
      >
        {MOBILE_TABS.map((tab, idx) => {
          const selected = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              id={`tab-${tab.id}`}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls={`panel-${tab.id}`}
              tabIndex={selected ? 0 : -1}
              onClick={() => setActiveTab(tab.id)}
              onKeyDown={(e) => {
                if (e.key === "ArrowRight") {
                  e.preventDefault();
                  const next = MOBILE_TABS[(idx + 1) % MOBILE_TABS.length]!;
                  setActiveTab(next.id);
                  document.getElementById(`tab-${next.id}`)?.focus();
                } else if (e.key === "ArrowLeft") {
                  e.preventDefault();
                  const prev = MOBILE_TABS[(idx - 1 + MOBILE_TABS.length) % MOBILE_TABS.length]!;
                  setActiveTab(prev.id);
                  document.getElementById(`tab-${prev.id}`)?.focus();
                }
              }}
              className={`rounded-lg py-2 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 ${
                selected
                  ? "bg-emerald-500 text-slate-950"
                  : "text-slate-300 hover:bg-slate-800 hover:text-white"
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Responsive layout: single active tab on mobile/tablet, 2-column grid on desktop */}
      <div className="grid gap-4 lg:grid-cols-12">
        <div
          className={`space-y-4 lg:col-span-7 ${
            activeTab === "feed" || activeTab === "ai" ? "block" : "hidden lg:block"
          }`}
        >
          <div
            id="panel-feed"
            aria-labelledby="tab-feed"
            className={activeTab === "feed" ? "block" : "hidden lg:block"}
          >
            <BallFeed balls={balls} />
          </div>
          <div
            id="panel-ai"
            aria-labelledby="tab-ai"
            className={activeTab === "ai" ? "block" : "hidden lg:block"}
          >
            <AICommentary matchId={matchId} balls={balls} />
          </div>
        </div>

        <div
          className={`space-y-4 lg:col-span-5 ${
            activeTab === "predict" || activeTab === "chat" || activeTab === "ranks"
              ? "block"
              : "hidden lg:block"
          }`}
        >
          <div
            id="panel-predict"
            aria-labelledby="tab-predict"
            className={activeTab === "predict" ? "block" : "hidden lg:block"}
          >
            <Prediction
              matchId={matchId}
              scoreboard={scoreboard}
              leaderboardVersion={leaderboardVersion}
            />
          </div>
          <div
            id="panel-chat"
            aria-labelledby="tab-chat"
            className={activeTab === "chat" ? "block" : "hidden lg:block"}
          >
            <Chat
              matchId={matchId}
              messages={chatMessages}
              onMessageSent={appendLocalChat}
            />
          </div>
          <div
            id="panel-ranks"
            aria-labelledby="tab-ranks"
            className={activeTab === "ranks" ? "block" : "hidden lg:block"}
          >
            <Leaderboard
              matchId={matchId}
              refreshVersion={leaderboardVersion}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
