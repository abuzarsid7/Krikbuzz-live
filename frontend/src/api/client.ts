import { API_BASE_URL, getApiBaseUrl } from "@/lib/config";
import type {
  BallEvent,
  ChatMessageRecord,
  LeaderboardEntry,
  MatchSummary,
  PredictionBucket,
  PredictionRecord,
  PublicUser,
  UserRole,
} from "@/types";

export { API_BASE_URL };

export class ApiError extends Error {
  public readonly status: number;
  public readonly code?: string;
  public readonly details?: unknown;

  constructor(status: number, message: string, code?: string, details?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

interface RequestOptions {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  token?: string | null;
  signal?: AbortSignal;
}

async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const headers: Record<string, string> = {
    Accept: "application/json",
  };

  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }

  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }

  const baseUrl = getApiBaseUrl();
  const response = await fetch(`${baseUrl}${path}`, {
    method: options.method ?? "GET",
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    signal: options.signal,
  });

  const contentType = response.headers.get("content-type") ?? "";
  const isJson = contentType.includes("application/json");
  const payload = isJson ? await response.json() : null;

  if (!response.ok) {
    const errPayload = payload as { error?: string; code?: string; details?: unknown } | null;
    throw new ApiError(
      response.status,
      errPayload?.error || `Request failed (${response.status})`,
      errPayload?.code,
      errPayload?.details,
    );
  }

  return payload as T;
}

export const api = {
  health: () => apiRequest<{ status: string }>("/api/health"),

  signup: (data: { name: string; email: string; password: string }) =>
    apiRequest<{ token: string; user: PublicUser }>("/api/auth/signup", {
      method: "POST",
      body: data,
    }),

  login: (data: { email: string; password: string }) =>
    apiRequest<{ token: string; user: PublicUser }>("/api/auth/login", {
      method: "POST",
      body: data,
    }),

  me: (token: string) =>
    apiRequest<{ user: PublicUser }>("/api/auth/me", { token }),

  listMatches: () => apiRequest<{ matches: MatchSummary[] }>("/api/matches"),

  getMatch: (matchId: string) =>
    apiRequest<{ match: MatchSummary }>(`/api/matches/${encodeURIComponent(matchId)}`),

  getBalls: (matchId: string, since = 0, limit = 500) =>
    apiRequest<{ balls: BallEvent[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/balls?since=${since}&limit=${limit}`,
    ),

  createPrediction: (
    matchId: string,
    token: string,
    data: { innings: number; over: number; bucket: PredictionBucket },
  ) =>
    apiRequest<{ prediction: PredictionRecord }>(
      `/api/matches/${encodeURIComponent(matchId)}/predictions`,
      { method: "POST", token, body: data },
    ),

  getMyPredictions: (matchId: string, token: string) =>
    apiRequest<{ predictions: PredictionRecord[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/predictions/me`,
      { token },
    ),

  getLeaderboard: (matchId: string) =>
    apiRequest<{ leaderboard: LeaderboardEntry[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/leaderboard`,
    ),

  getChatMessages: (matchId: string, limit = 50) =>
    apiRequest<{ messages: ChatMessageRecord[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/chat?limit=${limit}`,
    ),

  postChatMessage: (matchId: string, token: string, text: string) =>
    apiRequest<{ message: ChatMessageRecord }>(
      `/api/matches/${encodeURIComponent(matchId)}/chat`,
      { method: "POST", token, body: { text } },
    ),

  askMatch: (matchId: string, token: string, question: string) =>
    apiRequest<{ answer: string }>(
      `/api/matches/${encodeURIComponent(matchId)}/ask`,
      { method: "POST", token, body: { question } },
    ),

  simulateMatch: (
    matchId: string,
    token: string,
    action: "start" | "stop" | "once" = "once",
  ) =>
    apiRequest<{ status: string; matchId: string; ball?: BallEvent | null }>(
      `/api/matches/${encodeURIComponent(matchId)}/simulate`,
      { method: "POST", token, body: { action } },
    ),

  adminListUsers: (token: string) =>
    apiRequest<{ users: PublicUser[] }>("/api/admin/users", { token }),

  adminUpdateUserRole: (token: string, userId: string, role: UserRole) =>
    apiRequest<{ user: PublicUser }>(
      `/api/admin/users/${encodeURIComponent(userId)}/role`,
      { method: "PATCH", token, body: { role } },
    ),

  adminCreateMatch: (
    token: string,
    data: { id: string; title: string; status: "upcoming" | "live" | "completed" },
  ) =>
    apiRequest<{ match: MatchSummary }>("/api/admin/matches", {
      method: "POST",
      token,
      body: data,
    }),

  adminUpdateMatch: (
    token: string,
    matchId: string,
    data: { title?: string; status?: "upcoming" | "live" | "completed" },
  ) =>
    apiRequest<{ match: MatchSummary }>(
      `/api/admin/matches/${encodeURIComponent(matchId)}`,
      { method: "PATCH", token, body: data },
    ),

  adminDeleteMatch: (token: string, matchId: string) =>
    apiRequest<{ deleted: boolean; matchId: string }>(
      `/api/admin/matches/${encodeURIComponent(matchId)}`,
      { method: "DELETE", token },
    ),

  getVapidPublicKey: () =>
    apiRequest<{ enabled: boolean; publicKey: string | null }>("/api/push/vapid-public-key"),

  subscribePush: (
    data: {
      matchId: string;
      subscription: {
        endpoint: string;
        keys: { p256dh: string; auth: string };
      };
    },
    token?: string | null,
  ) =>
    apiRequest<{ subscribed: boolean; matchId: string; webPushEnabled: boolean }>(
      "/api/push/subscribe",
      { method: "POST", token, body: data },
    ),

  unsubscribePush: (data: { endpoint: string; matchId?: string }) =>
    apiRequest<{ unsubscribed: boolean }>("/api/push/unsubscribe", {
      method: "POST",
      body: data,
    }),
};
