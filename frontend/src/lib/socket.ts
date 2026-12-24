import { API_BASE_URL } from "@/api/client";

export function buildMatchWsUrl(matchId: string, since: number, token?: string | null): string {
  const configured = process.env.NEXT_PUBLIC_WS_URL?.trim();
  const baseWsUrl =
    configured ||
    `${API_BASE_URL.replace(/^http/, "ws")}/ws`;

  const url = new URL(baseWsUrl);
  url.searchParams.set("matchId", matchId);
  url.searchParams.set("since", String(Math.max(0, Math.floor(since))));
  if (token) {
    url.searchParams.set("token", token);
  }
  return url.toString();
}
