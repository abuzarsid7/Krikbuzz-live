"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/api/client";
import {
  applyBallsToScoreboard,
  mergeBallsBounded,
  RECENT_BALL_WINDOW,
} from "@/lib/ballFeed";
import { buildMatchWsUrl } from "@/lib/socket";
import type {
  BallEvent,
  ChatMessageRecord,
  ConnectionStatus,
  MatchRealtimeEvent,
  MatchSummary,
  ScoreboardData,
} from "@/types";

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
  const [scoreboard, setScoreboard] = useState<ScoreboardData | null>(null);
  const [chatMessages, setChatMessages] = useState<ChatMessageRecord[]>([]);
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>("connecting");
  const [leaderboardVersion, setLeaderboardVersion] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  // Highest seq received (hydrated or via WebSocket); used for `since` on (re)connect.
  const lastSeqRef = useRef(0);
  // Highest seq known at hydration time; only balls after it count as "live" for alerts.
  const hydratedSeqRef = useRef(0);
  const gapRecoveryInFlightRef = useRef(false);
  const onLiveBallRef = useRef(onLiveBall);
  // Incoming balls are queued and applied once per animation frame so a long
  // reconnect replay costs one render instead of one render per ball.
  const pendingBallsRef = useRef<BallEvent[]>([]);
  const flushHandleRef = useRef<number | null>(null);

  useEffect(() => {
    onLiveBallRef.current = onLiveBall;
  }, [onLiveBall]);

  const flushPendingBalls = useCallback(() => {
    flushHandleRef.current = null;
    const batch = pendingBallsRef.current;
    if (batch.length === 0) return;
    pendingBallsRef.current = [];

    setBalls((prev) => mergeBallsBounded(prev, batch));
    setScoreboard((prev) => (prev ? applyBallsToScoreboard(prev, batch) : prev));
  }, []);

  const cancelScheduledFlush = useCallback(() => {
    if (flushHandleRef.current !== null) {
      cancelAnimationFrame(flushHandleRef.current);
      flushHandleRef.current = null;
    }
  }, []);

  const enqueueBalls = useCallback(
    (incoming: BallEvent[]) => {
      if (incoming.length === 0) return;
      for (const ball of incoming) {
        if (ball.seq > lastSeqRef.current) {
          lastSeqRef.current = ball.seq;
        }
      }
      pendingBallsRef.current.push(...incoming);
      if (flushHandleRef.current === null) {
        flushHandleRef.current = requestAnimationFrame(flushPendingBalls);
      }
    },
    [flushPendingBalls],
  );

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

  // 1. Initial REST hydration: authoritative snapshot (lastSeq + scoreboard) first,
  //    then only a bounded tail of recent balls instead of the full match history.
  useEffect(() => {
    let active = true;
    lastSeqRef.current = 0;
    hydratedSeqRef.current = 0;
    pendingBallsRef.current = [];
    cancelScheduledFlush();

    const loadSnapshotAndTail = async () => {
      const { match: snapshot } = await api.getMatch(matchId);
      const since = Math.max(0, snapshot.lastSeq - RECENT_BALL_WINDOW);
      const { balls: recentBalls } = await api.getBalls(matchId, since, RECENT_BALL_WINDOW);
      return { snapshot, recentBalls };
    };

    Promise.all([loadSnapshotAndTail(), api.getChatMessages(matchId, 50)])
      .then(([{ snapshot, recentBalls }, chatRes]) => {
        if (!active) return;
        const latestSeq = Math.max(
          snapshot.lastSeq,
          recentBalls[recentBalls.length - 1]?.seq ?? 0,
        );
        lastSeqRef.current = latestSeq;
        hydratedSeqRef.current = latestSeq;

        setError(null);
        setMatch(snapshot);
        setBalls(mergeBallsBounded([], recentBalls));
        setScoreboard(applyBallsToScoreboard(snapshot.scoreboard, recentBalls));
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
      cancelScheduledFlush();
    };
  }, [matchId, reloadKey, cancelScheduledFlush]);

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
          enqueueBalls(res.balls);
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
            enqueueBalls([payload]);
            // Alert immediately (even if the tab is hidden and rendering is deferred),
            // but never for historical balls that predate this page load.
            if (isNewBall && payload.seq > hydratedSeqRef.current) {
              onLiveBallRef.current?.(payload);
            }
          } else if (payload.type === "commentary") {
            const queued = pendingBallsRef.current.find((b) => b.seq === payload.ballSeq);
            if (queued) {
              queued.commentary = payload.text;
            }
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
  }, [matchId, token, isLoading, error, enqueueBalls, appendLocalChat]);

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
