import type { PredictionBucket } from "@/types";

const PENDING_ACTION_STORAGE_KEY = "krikbuzz_pending_action";

export type PendingActionType = "predict" | "chat" | "ask";

export type PendingMatchAction =
  | { type: "predict"; matchId: string; bucket: PredictionBucket }
  | { type: "chat"; matchId: string; text: string }
  | { type: "ask"; matchId: string; question: string };

export function sanitizeRedirectPath(
  raw: string | null | undefined,
  fallback = "/match/demo",
): string {
  if (!raw) {
    return fallback;
  }

  const trimmed = raw.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) {
    return fallback;
  }

  if (trimmed === "/login" || trimmed.startsWith("/login?") || trimmed === "/signup" || trimmed.startsWith("/signup?")) {
    return fallback;
  }

  return trimmed;
}

export function buildMatchReturnPath(matchId: string, action?: PendingActionType): string {
  const base = `/match/${encodeURIComponent(matchId)}`;
  return action ? `${base}?action=${encodeURIComponent(action)}` : base;
}

export function buildAuthUrl(mode: "login" | "signup", nextPath: string): string {
  const safeNext = sanitizeRedirectPath(nextPath);
  const params = new URLSearchParams({ next: safeNext });
  return `/${mode}?${params.toString()}`;
}

export function savePendingAction(action: PendingMatchAction): void {
  if (typeof window === "undefined") {
    return;
  }
  try {
    window.sessionStorage.setItem(PENDING_ACTION_STORAGE_KEY, JSON.stringify(action));
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export function consumePendingAction<T extends PendingActionType>(
  matchId: string,
  type: T,
): Extract<PendingMatchAction, { type: T }> | null {
  if (typeof window === "undefined") {
    return null;
  }
  try {
    const raw = window.sessionStorage.getItem(PENDING_ACTION_STORAGE_KEY);
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw) as PendingMatchAction;
    if (parsed && parsed.matchId === matchId && parsed.type === type) {
      window.sessionStorage.removeItem(PENDING_ACTION_STORAGE_KEY);
      return parsed as Extract<PendingMatchAction, { type: T }>;
    }
  } catch {
    // Ignore malformed storage entries
  }
  return null;
}
