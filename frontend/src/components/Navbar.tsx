"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAuth } from "@/features/auth/AuthContext";
import { buildAuthUrl } from "@/lib/authRedirect";

export function Navbar() {
  const pathname = usePathname();
  const { user, logout, isLoading } = useAuth();
  const loginHref = buildAuthUrl("login", pathname || "/match/demo");
  const signupHref = buildAuthUrl("signup", pathname || "/match/demo");

  return (
    <header className="sticky top-0 z-40 border-b border-slate-800/90 bg-slate-950/90 backdrop-blur">
      <nav
        aria-label="Primary navigation"
        className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3"
      >
        <div className="flex items-center gap-4">
          <Link
            href="/matches"
            className="flex items-center gap-2 rounded-md text-base font-bold tracking-tight text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400"
          >
            <span
              aria-hidden="true"
              className="inline-flex h-2.5 w-2.5 rounded-full bg-emerald-400 shadow-[0_0_10px_#34d399]"
            />
            <span>Krikbuzz Live</span>
          </Link>

          <div className="flex items-center gap-1">
            <Link
              href="/matches"
              aria-current={pathname === "/matches" ? "page" : undefined}
              className={`rounded-md px-2 py-1.5 text-xs font-medium transition-colors sm:px-2.5 sm:text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 ${
                pathname === "/matches"
                  ? "bg-slate-800 text-white"
                  : "text-slate-300 hover:bg-slate-900 hover:text-white"
              }`}
            >
              Matches
            </Link>
            <Link
              href="/match/demo"
              aria-current={pathname === "/match/demo" ? "page" : undefined}
              className={`rounded-md px-2 py-1.5 text-xs font-medium transition-colors sm:px-2.5 sm:text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 ${
                pathname === "/match/demo"
                  ? "bg-emerald-500/15 text-emerald-300"
                  : "text-slate-300 hover:bg-slate-900 hover:text-white"
              }`}
            >
              Live Demo
            </Link>
            {user?.role === "admin" && (
              <Link
                href="/admin"
                aria-current={pathname === "/admin" ? "page" : undefined}
                className={`rounded-md px-2 py-1.5 text-xs font-medium transition-colors sm:px-2.5 sm:text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-300 ${
                  pathname === "/admin"
                    ? "bg-amber-500/15 text-amber-300"
                    : "text-amber-200/80 hover:bg-slate-900 hover:text-amber-200"
                }`}
              >
                Admin
              </Link>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2">
          {isLoading ? (
            <span className="text-xs text-slate-400">Checking session...</span>
          ) : user ? (
            <>
              <span className="hidden items-center gap-1.5 rounded-full border border-slate-800 bg-slate-900 px-3 py-1 text-xs text-slate-200 sm:inline-flex">
                <span>{user.name}</span>
                {user.role === "admin" && (
                  <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-300">
                    Admin
                  </span>
                )}
              </span>
              <button
                type="button"
                onClick={logout}
                className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:border-slate-600 hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400"
              >
                Log out
              </button>
            </>
          ) : (
            <>
              <Link
                href={loginHref}
                className="rounded-lg px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:bg-slate-900 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400"
              >
                Log in
              </Link>
              <Link
                href={signupHref}
                className="rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950 transition-colors hover:bg-emerald-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-300"
              >
                Sign up
              </Link>
            </>
          )}
        </div>
      </nav>
    </header>
  );
}
