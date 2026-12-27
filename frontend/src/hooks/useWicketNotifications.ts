"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { api } from "@/api/client";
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

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i++) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

async function getServiceWorkerRegistration(): Promise<ServiceWorkerRegistration | null> {
  if (typeof window === "undefined" || !("serviceWorker" in navigator)) {
    return null;
  }
  try {
    const existing = await navigator.serviceWorker.getRegistration("/sw.js");
    if (existing) {
      return existing;
    }
    const registered = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
    await navigator.serviceWorker.ready;
    return registered;
  } catch {
    return null;
  }
}

async function showBrowserNotification(
  title: string,
  body: string,
  tag: string,
  url: string,
): Promise<boolean> {
  if (
    typeof window === "undefined" ||
    !("Notification" in window) ||
    window.Notification.permission !== "granted"
  ) {
    return false;
  }

  // Prefer ServiceWorkerRegistration.showNotification (works reliably on desktop & mobile)
  const registration = await getServiceWorkerRegistration();
  if (registration && typeof registration.showNotification === "function") {
    try {
      await registration.showNotification(title, {
        body,
        tag,
        data: { url },
      });
      return true;
    } catch {
      // Fall through to window.Notification
    }
  }

  try {
    const notification = new window.Notification(title, { body, tag });
    notification.onclick = () => {
      window.focus();
      notification.close();
    };
    return true;
  } catch {
    return false;
  }
}

async function subscribeBackgroundPush(
  matchId: string,
  token?: string | null,
): Promise<{ subscribed: boolean; reason?: string }> {
  if (typeof window === "undefined" || !("PushManager" in window)) {
    return { subscribed: false, reason: "PushManager unsupported" };
  }

  const registration = await getServiceWorkerRegistration();
  if (!registration || !registration.pushManager) {
    return { subscribed: false, reason: "Service Worker unavailable" };
  }

  try {
    const { enabled, publicKey } = await api.getVapidPublicKey();
    if (!enabled || !publicKey) {
      return { subscribed: false, reason: "VAPID not configured" };
    }

    let subscription = await registration.pushManager.getSubscription();
    if (!subscription) {
      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey),
      });
    }

    const json = subscription.toJSON();
    if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) {
      return { subscribed: false, reason: "Invalid push subscription keys" };
    }

    await api.subscribePush(
      {
        matchId,
        subscription: {
          endpoint: json.endpoint,
          keys: {
            p256dh: json.keys.p256dh,
            auth: json.keys.auth,
          },
        },
      },
      token,
    );

    return { subscribed: true };
  } catch {
    return { subscribed: false, reason: "Subscription failed" };
  }
}

async function unsubscribeBackgroundPush(matchId: string): Promise<void> {
  if (typeof window === "undefined" || !("serviceWorker" in navigator)) {
    return;
  }
  try {
    const registration = await navigator.serviceWorker.getRegistration("/sw.js");
    const subscription = await registration?.pushManager?.getSubscription();
    if (subscription) {
      await api.unsubscribePush({ endpoint: subscription.endpoint, matchId }).catch(() => {});
      await subscription.unsubscribe().catch(() => {});
    }
  } catch {
    // Ignore cleanup errors
  }
}

export function useWicketNotifications(
  matchId: string,
  matchTitle?: string,
  token?: string | null,
) {
  const enabled = useSyncExternalStore(subscribe, getEnabledSnapshot, () => false);
  const permission = useSyncExternalStore<NotificationPermissionState>(
    subscribe,
    getPermissionSnapshot,
    () => "default",
  );

  const [activeAlert, setActiveAlert] = useState<WicketAlert | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [backgroundPushActive, setBackgroundPushActive] = useState(false);
  const lastNotifiedSeqRef = useRef<number>(0);
  const dismissTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // If user already had alerts enabled and permission granted, ensure background push subscription is registered for this match
  useEffect(() => {
    if (!enabled || permission !== "granted") {
      return;
    }
    let cancelled = false;
    void subscribeBackgroundPush(matchId, token).then((res) => {
      if (!cancelled) {
        setBackgroundPushActive(res.subscribed);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [enabled, permission, matchId, token]);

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
      setBackgroundPushActive(false);
      dismissAlert();
      await unsubscribeBackgroundPush(matchId);
      return;
    }

    if (typeof window === "undefined" || !("Notification" in window)) {
      setStoredEnabled(true);
      setStatusMessage("Browser push notifications are unavailable here; in-app wicket alerts are enabled.");
      return;
    }

    let currentPermission: NotificationPermission = window.Notification.permission;

    if (currentPermission === "denied") {
      setStoredEnabled(true);
      setStatusMessage(
        "Browser notifications are blocked in site settings; in-app wicket alerts are enabled instead.",
      );
      return;
    }

    if (currentPermission === "default") {
      try {
        currentPermission = await window.Notification.requestPermission();
        notifyListeners();
      } catch {
        setStoredEnabled(true);
        setStatusMessage("Could not request browser permission; in-app wicket alerts are enabled.");
        return;
      }
    }

    setStoredEnabled(true);

    if (currentPermission !== "granted") {
      setStatusMessage("Browser permission not granted; in-app wicket alerts are enabled instead.");
      return;
    }

    const pushRes = await subscribeBackgroundPush(matchId, token);
    setBackgroundPushActive(pushRes.subscribed);

    // Immediately show a confirmation notification so the user can verify OS/browser alerts are visible
    const confirmShown = await showBrowserNotification(
      "Wicket Alerts Enabled",
      matchTitle
        ? `You'll be alerted on every wicket in ${matchTitle}.`
        : "You'll be alerted whenever a wicket falls.",
      `krikbuzz-wicket-enabled-${matchId}`,
      `/match/${encodeURIComponent(matchId)}`,
    );

    if (pushRes.subscribed) {
      setStatusMessage(
        confirmShown
          ? "Background Web Push enabled — you'll receive wicket alerts even when this tab is closed."
          : "Background Web Push enabled. If you didn't see a banner, check your OS notification/Focus settings.",
      );
    } else if (pushRes.reason === "VAPID not configured") {
      setStatusMessage(
        "Browser & in-app wicket alerts enabled for open tabs. Configure VAPID keys on the backend for closed-tab background push.",
      );
    } else {
      setStatusMessage(
        "Browser & in-app wicket alerts enabled. If you didn't see a banner, check your OS notification/Focus settings.",
      );
    }
  }, [enabled, dismissAlert, matchId, matchTitle, token]);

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

      // Uses the same tag as the server Web Push payload so browsers deduplicate if both fire
      void showBrowserNotification(
        title,
        body,
        `krikbuzz-wicket-${matchId}-${ball.seq}`,
        `/match/${encodeURIComponent(matchId)}`,
      );
    },
    [enabled, matchId, matchTitle],
  );

  return {
    enabled,
    permission,
    backgroundPushActive,
    activeAlert,
    statusMessage,
    toggle,
    dismissAlert,
    notifyIfWicket,
  };
}
