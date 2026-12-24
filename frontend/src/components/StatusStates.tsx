"use client";

import type { ConnectionStatus } from "@/types";

export function ConnectionBadge({ status }: { status: ConnectionStatus }) {
  const styles: Record<ConnectionStatus, { dot: string; bg: string; label: string }> = {
    connected: {
      dot: "bg-emerald-400 animate-pulse",
      bg: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300",
      label: "Live Connected",
    },
    connecting: {
      dot: "bg-sky-400 animate-pulse",
      bg: "border-sky-500/30 bg-sky-500/10 text-sky-300",
      label: "Connecting...",
    },
    reconnecting: {
      dot: "bg-amber-400 animate-pulse",
      bg: "border-amber-500/30 bg-amber-500/10 text-amber-300",
      label: "Reconnecting...",
    },
    offline: {
      dot: "bg-rose-500",
      bg: "border-rose-500/30 bg-rose-500/10 text-rose-300",
      label: "Offline",
    },
  };

  const current = styles[status];

  return (
    <span
      role="status"
      aria-live="polite"
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium ${current.bg}`}
    >
      <span aria-hidden="true" className={`h-2 w-2 rounded-full ${current.dot}`} />
      <span>{current.label}</span>
    </span>
  );
}

export function LoadingCard({ label = "Loading..." }: { label?: string }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex items-center justify-center gap-3 rounded-xl border border-slate-800 bg-slate-900/70 p-8 text-sm text-slate-300"
    >
      <span
        aria-hidden="true"
        className="h-4 w-4 animate-spin rounded-full border-2 border-slate-600 border-t-emerald-400"
      />
      <span>{label}</span>
    </div>
  );
}

export function EmptyState({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  return (
    <div className="rounded-xl border border-dashed border-slate-800 bg-slate-900/40 p-6 text-center">
      <p className="text-sm font-medium text-slate-200">{title}</p>
      <p className="mt-1 text-xs text-slate-400">{description}</p>
    </div>
  );
}

export function ErrorBanner({
  message,
  onRetry,
}: {
  message: string;
  onRetry?: () => void;
}) {
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200"
    >
      <span>{message}</span>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="rounded-lg border border-rose-400/40 bg-rose-500/20 px-3 py-1 text-xs font-semibold text-rose-100 hover:bg-rose-500/30 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-300"
        >
          Retry
        </button>
      )}
    </div>
  );
}
