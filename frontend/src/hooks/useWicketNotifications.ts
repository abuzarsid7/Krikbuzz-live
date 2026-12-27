"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { BallEvent } from "@/types";

const STORAGE_KEY = "krikbuzz_wicket_alerts_enabled";
const TOAST_DURATION_MS = 6_000;

export type NotificationPermissionState = NotificationPermission | "unsupported";

export interface WicketAlert {
  seq: number;
  title: string;
  body: string;
}

const listeners = new Set<() => void>();

function notifyListeners(): void {
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (e: StorageEvent) => {
    if (e.key === STORAGE_KEY) {
      listener();
    }
  };
  if (typeof window !== "undefined") {
    window.addEventListener("storage", onStorage);
  }
  return () => {
    listeners.delete(listener);
    if (typeof window !== "undefined") {
      window.removeEventListener("storage", onStorage);
    }
  };
}

function getEnabledSnapshot(): boolean {
  if (typeof window === "undefined") {
    return false;
  }
  try {
    return window.localStorage.getItem(STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

function getPermissionSnapshot(): NotificationPermissionState {
  if (typeof window === "undefined" || !("Notification" in window)) {
    return "unsupported";
  }
  return window.Notification.permission;
}

function setStoredEnabled(next: boolean): void {
  if (typeof window === "undefined") {
    return;
  }
  try {
    window.localStorage.setItem(STORAGE_KEY, next ? "true" : "false");
  } catch {
    // Ignore storage quota / privacy mode errors
  }
  notifyListeners();
}

export function useWicketNotifications(matchId: string, matchTitle?: string) {
  const enabled = useSyncExternalStore(subscribe, getEnabledSnapshot, () => false);
  const permission = useSyncExternalStore<NotificationPermissionState>(
    subscribe,
    getPermissionSnapshot,
    () => "default",
  );

  const [activeAlert, setActiveAlert] = useState<WicketAlert | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const lastNotifiedSeqRef = useRef<number>(0);
  const dismissTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (dismissTimerRef.current) {
        clearTimeout(dismissTimerRef.current);
      }
    };
  }, []);

  const dismissAlert = useCallback(() => {
    setActiveAlert(null);
    if (dismissTimerRef.current) {
      clearTimeout(dismissTimerRef.current);
      dismissTimerRef.current = null;
    }
  }, []);

  const toggle = useCallback(async () => {
    setStatusMessage(null);

    if (enabled) {
      setStoredEnabled(false);
      dismissAlert();
      return;
    }

    if (typeof window === "undefined" || !("Notification" in window)) {
      setStoredEnabled(true);
      setStatusMessage("Browser push notifications are unavailable here; in-app wicket alerts are enabled.");
      return;
    }

    if (window.Notification.permission === "granted") {
      setStoredEnabled(true);
      return;
    }

    if (window.Notification.permission === "denied") {
      setStoredEnabled(true);
      setStatusMessage(
        "Browser notifications are blocked in site settings; in-app wicket alerts are enabled instead.",
      );
      return;
    }

    try {
      const result = await window.Notification.requestPermission();
      notifyListeners();
      setStoredEnabled(true);
      if (result !== "granted") {
        setStatusMessage("Browser permission not granted; in-app wicket alerts are enabled instead.");
      }
    } catch {
      setStoredEnabled(true);
      setStatusMessage("Could not request browser permission; in-app wicket alerts are enabled.");
    }
  }, [enabled, dismissAlert]);

  const notifyIfWicket = useCallback(
    (ball: BallEvent) => {
      if (!enabled || !ball.isWicket) {
        return;
      }
      if (ball.seq <= lastNotifiedSeqRef.current) {
        return;
      }
      lastNotifiedSeqRef.current = ball.seq;

      const title = matchTitle ? `WICKET! ${matchTitle}` : "WICKET!";
      const body = `${ball.batter} dismissed by ${ball.bowler} (${ball.over}.${ball.ballInOver} ov)`;

      setActiveAlert({ seq: ball.seq, title, body });
      if (dismissTimerRef.current) {
        clearTimeout(dismissTimerRef.current);
      }
      dismissTimerRef.current = setTimeout(() => {
        setActiveAlert(null);
        dismissTimerRef.current = null;
      }, TOAST_DURATION_MS);

      if (
        typeof window !== "undefined" &&
        "Notification" in window &&
        window.Notification.permission === "granted"
      ) {
        try {
          const notification = new window.Notification(title, {
            body,
            tag: `krikbuzz-wicket-${matchId}-${ball.seq}`,
          });
          notification.onclick = () => {
            window.focus();
            notification.close();
          };
        } catch {
          // Fallback to in-app toast if Notification constructor throws
        }
      }
    },
    [enabled, matchId, matchTitle],
  );

  return {
    enabled,
    permission,
    activeAlert,
    statusMessage,
    toggle,
    dismissAlert,
    notifyIfWicket,
  };
}
