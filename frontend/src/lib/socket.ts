import { getWsBaseUrl } from "@/lib/config";

export function buildMatchWsUrl(matchId: string, since: number, token?: string | null): string {
  const baseWsUrl = getWsBaseUrl();

  const url = new URL(baseWsUrl);
  url.searchParams.set("matchId", matchId);
  url.searchParams.set("since", String(Math.max(0, Math.floor(since))));
  if (token) {
    url.searchParams.set("token", token);
  }
  return url.toString();
}
