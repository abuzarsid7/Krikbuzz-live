"use client";

import type { NotificationPermissionState, WicketAlert } from "@/hooks/useWicketNotifications";

interface WicketAlertToggleProps {
  enabled: boolean;
  permission: NotificationPermissionState;
  onToggle: () => void;
}

export function WicketAlertToggle({
  enabled,
  permission,
  onToggle,
}: WicketAlertToggleProps) {
  const pushActive = enabled && permission === "granted";

  return (
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={enabled}
      title={
        pushActive
          ? "Browser & in-app wicket notifications enabled"
          : enabled
            ? "In-app wicket alerts enabled"
            : "Enable push notifications for wickets"
      }
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-400 ${
        enabled
          ? "border-rose-500/40 bg-rose-500/15 text-rose-200 hover:bg-rose-500/25"
          : "border-slate-700 bg-slate-900 text-slate-300 hover:border-slate-600 hover:text-white"
      }`}
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 20 20"
        fill="currentColor"
        className="h-3.5 w-3.5"
      >
        <path
          fillRule="evenodd"
          d="M10 2a6 6 0 0 0-6 6c0 1.887-.454 3.665-1.257 5.234a.75.75 0 0 0 .515 1.076 32.91 32.91 0 0 0 3.256.508 3.5 3.5 0 0 0 6.972 0 32.903 32.903 0 0 0 3.256-.508.75.75 0 0 0 .515-1.076A11.448 11.448 0 0 1 16 8a6 6 0 0 0-6-6Zm0 14.5a2 2 0 0 1-1.95-1.557 33.54 33.54 0 0 0 3.9 0A2 2 0 0 1 10 16.5Z"
          clipRule="evenodd"
        />
      </svg>
      <span>{enabled ? "Wicket Alerts On" : "Wicket Alerts"}</span>
    </button>
  );
}

interface WicketToastProps {
  alert: WicketAlert;
  onDismiss: () => void;
}

export function WicketToast({ alert, onDismiss }: WicketToastProps) {
  return (
    <div
      role="alert"
      aria-live="assertive"
      className="flex items-start justify-between gap-3 rounded-xl border border-rose-500/50 bg-rose-500/15 px-4 py-3 text-xs text-rose-100 shadow-lg"
    >
      <div className="flex items-start gap-2.5">
        <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-rose-500 font-mono text-[11px] font-bold text-white">
          W
        </span>
        <div>
          <p className="font-bold text-white">{alert.title}</p>
          <p className="mt-0.5 text-rose-100/90">{alert.body}</p>
        </div>
      </div>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss wicket alert"
        className="rounded-md px-1.5 py-0.5 text-rose-200 hover:bg-rose-500/20 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-300"
      >
        ✕
      </button>
    </div>
  );
}
