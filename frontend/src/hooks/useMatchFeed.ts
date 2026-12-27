"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/api/client";
import { buildMatchWsUrl } from "@/lib/socket";
import type {
  BallEvent,
  ChatMessageRecord,
  ConnectionStatus,
  MatchRealtimeEvent,
  MatchSummary,
  ScoreboardData,
} from "@/types";

function computeScoreboardFromBalls(
  matchId: string,
  balls: BallEvent[],
  fallback?: ScoreboardData,
): ScoreboardData {
  if (balls.length === 0) {
    return (
      fallback ?? {
        matchId,
        innings: 1,
        runs: 0,
        wickets: 0,
        legalBalls: 0,
        overs: "0.0",
        runRate: 0,
        lastSeq: 0,
      }
    );
  }

  let latestInnings = 1;
  let lastSeq = 0;
  for (const ball of balls) {
    if (ball.innings > latestInnings) latestInnings = ball.innings;
    if (ball.seq > lastSeq) lastSeq = ball.seq;
  }

  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;

  for (const ball of balls) {
    if (ball.innings !== latestInnings) continue;
    runs += ball.runs + ball.extras;
    if (ball.isWicket) wickets += 1;
    if (ball.isLegal) legalBalls += 1;
  }

  const overs = `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
  const runRate = legalBalls > 0 ? Number(((runs * 6) / legalBalls).toFixed(2)) : 0;

  return {
    matchId,
    innings: latestInnings,
    runs,
    wickets,
    legalBalls,
    overs,
    runRate,
    lastSeq,
  };
}

interface UseMatchFeedResult {
  match: MatchSummary | null;
  balls: BallEvent[];
  scoreboard: ScoreboardData | null;
  chatMessages: ChatMessageRecord[];
  connectionStatus: ConnectionStatus;
  leaderboardVersion: number;
  isLoading: boolean;
  error: string | null;
  retry: () => void;
  appendLocalChat: (msg: ChatMessageRecord) => void;
}

export function useMatchFeed(
  matchId: string,
  token: string | null,
  onLiveBall?: (ball: BallEvent) => void,
): UseMatchFeedResult {
  const [match, setMatch] = useState<MatchSummary | null>(null);
  const [balls, setBalls] = useState<BallEvent[]>([]);
  const [chatMessages, setChatMessages] = useState<ChatMessageRecord[]>([]);
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>("connecting");
  const [leaderboardVersion, setLeaderboardVersion] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const lastSeqRef = useRef(0);
  const gapRecoveryInFlightRef = useRef(false);
  const onLiveBallRef = useRef(onLiveBall);

  useEffect(() => {
    onLiveBallRef.current = onLiveBall;
  }, [onLiveBall]);

  const mergeBalls = useCallback((incoming: BallEvent[]) => {
    if (incoming.length === 0) return;

    setBalls((prev) => {
      const bySeq = new Map<number, BallEvent>();
      for (const b of prev) {
        bySeq.set(b.seq, b);
      }
      for (const b of incoming) {
        const existing = bySeq.get(b.seq);
        bySeq.set(b.seq, {
          ...b,
          commentary: b.commentary ?? existing?.commentary ?? null,
        });
      }
      const sorted = Array.from(bySeq.values()).sort((a, b) => a.seq - b.seq);
      const latest = sorted[sorted.length - 1];
      if (latest && latest.seq > lastSeqRef.current) {
        lastSeqRef.current = latest.seq;
      }
      return sorted;
    });
  }, []);

  const appendLocalChat = useCallback((msg: ChatMessageRecord) => {
    setChatMessages((prev) => {
      if (prev.some((m) => m.id === msg.id)) {
        return prev;
      }
      return [...prev, msg].slice(-200);
    });
  }, []);

  const retry = useCallback(() => {
    setIsLoading(true);
    setError(null);
    setReloadKey((k) => k + 1);
  }, []);

  // 1. Initial REST hydration (match + balls + chat)
  useEffect(() => {
    let active = true;
    lastSeqRef.current = 0;

    Promise.all([
      api.getMatch(matchId),
      api.getBalls(matchId, 0, 500),
      api.getChatMessages(matchId, 50),
    ])
      .then(([matchRes, ballsRes, chatRes]) => {
        if (!active) return;
        setError(null);
        setMatch(matchRes.match);
        setBalls(ballsRes.balls);
        const latest = ballsRes.balls[ballsRes.balls.length - 1];
        lastSeqRef.current = latest?.seq ?? 0;
        setChatMessages(chatRes.messages);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : "Failed to load match data");
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });

    return () => {
      active = false;
    };
  }, [matchId, reloadKey]);

  // 2. WebSocket live subscription + sequence-aware reconnect recovery
  useEffect(() => {
    if (isLoading || error) {
      return;
    }

    let disposed = false;
    let ws: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let attempt = 0;

    const recoverGap = async (sinceSeq: number) => {
      if (gapRecoveryInFlightRef.current) return;
      gapRecoveryInFlightRef.current = true;
      try {
        const res = await api.getBalls(matchId, sinceSeq, 500);
        if (!disposed) {
          mergeBalls(res.balls);
        }
      } catch {
        // Next reconnect will replay any missed balls
      } finally {
        gapRecoveryInFlightRef.current = false;
      }
    };

    const connect = () => {
      if (disposed) return;

      if (typeof navigator !== "undefined" && !navigator.onLine) {
        setConnectionStatus("offline");
        return;
      }

      setConnectionStatus(attempt === 0 ? "connecting" : "reconnecting");
      const url = buildMatchWsUrl(matchId, lastSeqRef.current, token);
      const socket = new WebSocket(url);
      ws = socket;

      socket.onopen = () => {
        if (disposed) {
          socket.close();
          return;
        }
        attempt = 0;
        setConnectionStatus("connected");
      };

      socket.onmessage = (event) => {
        if (disposed) return;
        try {
          const payload = JSON.parse(String(event.data)) as MatchRealtimeEvent;

          if (payload.type === "ball") {
            const isNewBall = payload.seq > lastSeqRef.current;
            const expectedNext = lastSeqRef.current + 1;
            if (lastSeqRef.current > 0 && payload.seq > expectedNext) {
              void recoverGap(lastSeqRef.current);
            }
            mergeBalls([payload]);
            if (isNewBall) {
              onLiveBallRef.current?.(payload);
            }
          } else if (payload.type === "commentary") {
            setBalls((prev) =>
              prev.map((b) =>
                b.seq === payload.ballSeq ? { ...b, commentary: payload.text } : b,
              ),
            );
          } else if (payload.type === "chat") {
            appendLocalChat(payload.message);
          } else if (payload.type === "leaderboard") {
            setLeaderboardVersion((v) => v + 1);
          }
        } catch {
          // Ignore malformed non-JSON frames
        }
      };

      socket.onerror = () => {
        socket.close();
      };

      socket.onclose = () => {
        if (disposed) return;
        if (typeof navigator !== "undefined" && !navigator.onLine) {
          setConnectionStatus("offline");
          return;
        }
        attempt += 1;
        setConnectionStatus("reconnecting");
        const delayMs = Math.min(1000 * 2 ** Math.min(attempt - 1, 4), 10_000);
        reconnectTimer = setTimeout(connect, delayMs);
      };
    };

    const handleOnline = () => {
      if (!disposed) {
        attempt = 0;
        connect();
      }
    };

    const handleOffline = () => {
      if (!disposed) {
        setConnectionStatus("offline");
        ws?.close();
      }
    };

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    connect();

    return () => {
      disposed = true;
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      ws?.close();
    };
  }, [matchId, token, isLoading, error, mergeBalls, appendLocalChat]);

  const scoreboard = useMemo(
    () => (match ? computeScoreboardFromBalls(match.id, balls, match.scoreboard) : null),
    [match, balls],
  );

  return {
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
  };
}
