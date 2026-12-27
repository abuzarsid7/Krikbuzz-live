"use client";

import Link from "next/link";
import { buildAuthUrl } from "@/lib/authRedirect";

interface AuthPromptProps {
  message: string;
  nextPath: string;
  onBeforeNavigate?: () => void;
}

export function AuthPrompt({ message, nextPath, onBeforeNavigate }: AuthPromptProps) {
  const loginHref = buildAuthUrl("login", nextPath);
  const signupHref = buildAuthUrl("signup", nextPath);

  return (
    <div
      role="status"
      className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-center text-xs text-slate-200"
    >
      <p>{message}</p>
      <div className="mt-2.5 flex flex-wrap items-center justify-center gap-2">
        <Link
          href={loginHref}
          onClick={onBeforeNavigate}
          className="rounded-lg bg-emerald-500 px-3 py-1.5 font-semibold text-slate-950 transition-colors hover:bg-emerald-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-300"
        >
          Log in
        </Link>
        <Link
          href={signupHref}
          onClick={onBeforeNavigate}
          className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 font-medium text-slate-100 transition-colors hover:border-slate-600 hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400"
        >
          Create account
        </Link>
      </div>
    </div>
  );
}
