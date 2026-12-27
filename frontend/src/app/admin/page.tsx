"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { ApiError, api } from "@/api/client";
import { ErrorBanner, LoadingCard } from "@/components/StatusStates";
import { useAuth } from "@/features/auth/AuthContext";
import type { MatchSummary, PublicUser, UserRole } from "@/types";

type MatchStatus = "upcoming" | "live" | "completed";

export default function AdminPage() {
  const { user, token, isLoading: authLoading } = useAuth();
  const [matches, setMatches] = useState<MatchSummary[]>([]);
  const [users, setUsers] = useState<PublicUser[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const [newMatchId, setNewMatchId] = useState("");
  const [newMatchTitle, setNewMatchTitle] = useState("");
  const [newMatchStatus, setNewMatchStatus] = useState<MatchStatus>("live");

  const isAdmin = Boolean(user && token && user.role === "admin");

  const refreshData = useCallback(async () => {
    if (!token) return;
    setIsLoading(true);
    setError(null);
    try {
      const [matchesRes, usersRes] = await Promise.all([
        api.listMatches(),
        api.adminListUsers(token),
      ]);
      setMatches(matchesRes.matches);
      setUsers(usersRes.users);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load admin data");
    } finally {
      setIsLoading(false);
    }
  }, [token]);

  useEffect(() => {
    if (!isAdmin || !token) {
      return;
    }

    let active = true;
    Promise.all([api.listMatches(), api.adminListUsers(token)])
      .then(([matchesRes, usersRes]) => {
        if (!active) return;
        setMatches(matchesRes.matches);
        setUsers(usersRes.users);
        setError(null);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : "Failed to load admin data");
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });

    return () => {
      active = false;
    };
  }, [isAdmin, token]);

  const handleCreateMatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    setBusyKey("create-match");
    setError(null);
    setNotice(null);

    try {
      const res = await api.adminCreateMatch(token, {
        id: newMatchId.trim().toLowerCase(),
        title: newMatchTitle.trim(),
        status: newMatchStatus,
      });
      setMatches((prev) => [res.match, ...prev]);
      setNewMatchId("");
      setNewMatchTitle("");
      setNewMatchStatus("live");
      setNotice(`Created match "${res.match.title}" (${res.match.id}).`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to create match");
    } finally {
      setBusyKey(null);
    }
  };

  const handleStatusChange = async (matchId: string, status: MatchStatus) => {
    if (!token) return;
    setBusyKey(`status-${matchId}`);
    setError(null);
    setNotice(null);
    try {
      const res = await api.adminUpdateMatch(token, matchId, { status });
      setMatches((prev) => prev.map((m) => (m.id === matchId ? res.match : m)));
      setNotice(`Updated "${res.match.title}" status to ${status}.`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to update match status");
    } finally {
      setBusyKey(null);
    }
  };

  const handleSimulate = async (matchId: string, action: "once" | "start" | "stop") => {
    if (!token) return;
    setBusyKey(`sim-${matchId}-${action}`);
    setError(null);
    setNotice(null);
    try {
      const res = await api.simulateMatch(matchId, token, action);
      setNotice(`Match ${matchId}: simulator ${res.status}.`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Simulator action failed");
    } finally {
      setBusyKey(null);
    }
  };

  const handleDeleteMatch = async (matchId: string) => {
    if (!token) return;
    setBusyKey(`delete-${matchId}`);
    setError(null);
    setNotice(null);
    try {
      await api.adminDeleteMatch(token, matchId);
      setMatches((prev) => prev.filter((m) => m.id !== matchId));
      setNotice(`Deleted match "${matchId}".`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to delete match");
    } finally {
      setBusyKey(null);
    }
  };

  const handleRoleToggle = async (target: PublicUser) => {
    if (!token) return;
    const nextRole: UserRole = target.role === "admin" ? "fan" : "admin";
    setBusyKey(`role-${target.id}`);
    setError(null);
    setNotice(null);
    try {
      const res = await api.adminUpdateUserRole(token, target.id, nextRole);
      setUsers((prev) => prev.map((u) => (u.id === target.id ? res.user : u)));
      setNotice(`Updated ${res.user.email} to ${res.user.role}.`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to update user role");
    } finally {
      setBusyKey(null);
    }
  };

  if (authLoading) {
    return <LoadingCard label="Checking admin permissions..." />;
  }

  if (!isAdmin) {
    return (
      <section className="mx-auto max-w-lg rounded-2xl border border-slate-800 bg-slate-900/70 p-6 text-center">
        <h1 className="text-xl font-bold text-white">Admin Access Required</h1>
        <p className="mt-2 text-xs text-slate-400">
          Sign in with an administrator account to manage matches, simulators, and user roles.
        </p>
        <div className="mt-5 flex items-center justify-center gap-3">
          {!user && (
            <Link
              href="/login"
              className="rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
            >
              Log in
            </Link>
          )}
          <Link
            href="/matches"
            className="rounded-lg border border-slate-700 bg-slate-900 px-4 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800"
          >
            Back to Matches
          </Link>
        </div>
      </section>
    );
  }

  return (
    <section aria-label="Admin dashboard" className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white">Admin Dashboard</h1>
          <p className="text-xs text-slate-400">
            Manage matches, ball simulators, and user roles. All actions are enforced on the server.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void refreshData()}
          className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800"
        >
          Refresh
        </button>
      </div>

      {error && <ErrorBanner message={error} />}
      {notice && (
        <p
          role="status"
          className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-200"
        >
          {notice}
        </p>
      )}

      {/* Create Match */}
      <form
        onSubmit={handleCreateMatch}
        className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 space-y-3"
      >
        <h2 className="text-sm font-semibold uppercase tracking-wider text-amber-300">
          Create Match
        </h2>
        <div className="grid gap-3 sm:grid-cols-4">
          <input
            type="text"
            required
            placeholder="Match ID (e.g. ind-vs-eng)"
            value={newMatchId}
            onChange={(e) => setNewMatchId(e.target.value)}
            className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
          />
          <input
            type="text"
            required
            placeholder="Match title"
            value={newMatchTitle}
            onChange={(e) => setNewMatchTitle(e.target.value)}
            className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:border-amber-400 focus:outline-none sm:col-span-2"
          />
          <div className="flex gap-2">
            <select
              aria-label="Initial match status"
              value={newMatchStatus}
              onChange={(e) => setNewMatchStatus(e.target.value as MatchStatus)}
              className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs text-white focus:border-amber-400 focus:outline-none"
            >
              <option value="live">Live</option>
              <option value="upcoming">Upcoming</option>
              <option value="completed">Completed</option>
            </select>
            <button
              type="submit"
              disabled={busyKey === "create-match"}
              className="rounded-lg bg-amber-400 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-amber-300 disabled:opacity-50"
            >
              {busyKey === "create-match" ? "Creating..." : "Create"}
            </button>
          </div>
        </div>
      </form>

      {isLoading ? (
        <LoadingCard label="Loading matches and users..." />
      ) : (
        <div className="grid gap-6 lg:grid-cols-12">
          {/* Matches Management */}
          <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 lg:col-span-7">
            <h2 className="mb-3 text-sm font-semibold uppercase tracking-wider text-slate-200">
              Matches ({matches.length})
            </h2>
            <ul className="space-y-2.5">
              {matches.map((match) => (
                <li
                  key={match.id}
                  className="rounded-xl border border-slate-800 bg-slate-950/60 p-3 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <Link
                        href={`/match/${encodeURIComponent(match.id)}`}
                        className="font-semibold text-white hover:text-emerald-300"
                      >
                        {match.title}
                      </Link>
                      <p className="mt-0.5 font-mono text-[11px] text-slate-400">
                        ID: {match.id} · {match.scoreboard.runs}/{match.scoreboard.wickets} (
                        {match.scoreboard.overs} ov)
                      </p>
                    </div>
                    <select
                      aria-label={`Status for ${match.title}`}
                      value={match.status}
                      disabled={busyKey === `status-${match.id}`}
                      onChange={(e) =>
                        void handleStatusChange(match.id, e.target.value as MatchStatus)
                      }
                      className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-200"
                    >
                      <option value="upcoming">upcoming</option>
                      <option value="live">live</option>
                      <option value="completed">completed</option>
                    </select>
                  </div>

                  <div className="mt-2.5 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={busyKey !== null}
                      onClick={() => void handleSimulate(match.id, "once")}
                      className="rounded-md bg-amber-400 px-2.5 py-1 font-semibold text-slate-950 hover:bg-amber-300 disabled:opacity-50"
                    >
                      Bowl 1 Ball
                    </button>
                    <button
                      type="button"
                      disabled={busyKey !== null}
                      onClick={() => void handleSimulate(match.id, "start")}
                      className="rounded-md border border-amber-400/40 px-2.5 py-1 text-amber-100 hover:bg-amber-500/20 disabled:opacity-50"
                    >
                      Start Loop
                    </button>
                    <button
                      type="button"
                      disabled={busyKey !== null}
                      onClick={() => void handleSimulate(match.id, "stop")}
                      className="rounded-md border border-slate-700 px-2.5 py-1 text-slate-200 hover:bg-slate-800 disabled:opacity-50"
                    >
                      Stop
                    </button>
                    {match.id !== "demo" && (
                      <button
                        type="button"
                        disabled={busyKey !== null}
                        onClick={() => void handleDeleteMatch(match.id)}
                        className="ml-auto rounded-md border border-rose-500/40 px-2.5 py-1 text-rose-200 hover:bg-rose-500/20 disabled:opacity-50"
                      >
                        Delete
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </div>

          {/* Users & Roles */}
          <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 lg:col-span-5">
            <h2 className="mb-3 text-sm font-semibold uppercase tracking-wider text-slate-200">
              Users &amp; Roles ({users.length})
            </h2>
            <ul className="space-y-2">
              {users.map((entry) => {
                const isSelf = entry.id === user?.id;
                return (
                  <li
                    key={entry.id}
                    className="flex items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-white">
                        {entry.name}{" "}
                        {isSelf && <span className="text-emerald-300">(You)</span>}
                      </p>
                      <p className="truncate text-[11px] text-slate-400">{entry.email}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                          entry.role === "admin"
                            ? "bg-amber-500/20 text-amber-300"
                            : "bg-slate-800 text-slate-300"
                        }`}
                      >
                        {entry.role}
                      </span>
                      <button
                        type="button"
                        disabled={isSelf || busyKey === `role-${entry.id}`}
                        onClick={() => void handleRoleToggle(entry)}
                        className="rounded-md border border-slate-700 px-2 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        {entry.role === "admin" ? "Demote" : "Make Admin"}
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        </div>
      )}
    </section>
  );
}
