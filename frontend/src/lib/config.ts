const LOCAL_DEV_API_URL = "http://localhost:4000";

function normalizeBaseUrl(value?: string): string {
  return value ? value.trim().replace(/\/+$/, "") : "";
}

function isLocalhostUrl(value: string): boolean {
  try {
    const { hostname } = new URL(value);
    return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1" || hostname === "[::1]";
  } catch {
    return false;
  }
}

const isProduction = process.env.NODE_ENV === "production";

function resolveApiBaseUrl(): string {
  const configured = normalizeBaseUrl(process.env.NEXT_PUBLIC_API_URL);
  if (configured) {
    return configured;
  }

  if (!isProduction) {
    return LOCAL_DEV_API_URL;
  }

  return "";
}

export const API_BASE_URL = resolveApiBaseUrl();

export function getApiBaseUrl(): string {
  if (API_BASE_URL) {
    return API_BASE_URL;
  }

  throw new Error(
    "NEXT_PUBLIC_API_URL is not configured. Set NEXT_PUBLIC_API_URL to your deployed backend URL in production.",
  );
}

export function getWsBaseUrl(): string {
  const configuredWsUrl = normalizeBaseUrl(process.env.NEXT_PUBLIC_WS_URL);
  if (configuredWsUrl && (!isProduction || !isLocalhostUrl(configuredWsUrl))) {
    return configuredWsUrl;
  }

  const apiBaseUrl = getApiBaseUrl();
  return `${apiBaseUrl.replace(/^http(s?):\/\//i, "ws$1://")}/ws`;
}
