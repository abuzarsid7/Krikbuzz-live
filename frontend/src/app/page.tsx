import Link from "next/link";

export default function HomePage() {
  return (
    <section className="mx-auto flex max-w-3xl flex-1 flex-col items-center justify-center py-12 text-center">
      <span className="inline-flex items-center gap-2 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-xs font-semibold text-emerald-300">
        <span aria-hidden="true" className="h-2 w-2 animate-pulse rounded-full bg-emerald-400" />
        Always-Live Demo Match Running
      </span>

      <h1 className="mt-5 text-3xl font-extrabold tracking-tight text-white sm:text-5xl">
        Real-Time Cricket Match Centre with Grounded AI
      </h1>

      <p className="mt-4 max-w-xl text-sm leading-relaxed text-slate-300 sm:text-base">
        Follow every delivery in sequence with instant reconnect recovery, predict the next over to
        climb the leaderboard, chat with fans, and ask grounded AI questions about stored match data.
      </p>

      <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
        <Link
          href="/match/demo"
          className="rounded-xl bg-emerald-500 px-5 py-3 text-sm font-semibold text-slate-950 transition-colors hover:bg-emerald-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-300"
        >
          Open Live Demo Match
        </Link>
        <Link
          href="/matches"
          className="rounded-xl border border-slate-700 bg-slate-900 px-5 py-3 text-sm font-semibold text-slate-100 transition-colors hover:border-slate-600 hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400"
        >
          Browse Matches
        </Link>
      </div>

      <div className="mt-12 grid w-full gap-3 text-left sm:grid-cols-3">
        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
          <h2 className="text-sm font-semibold text-white">Zero-Gap Live Feed</h2>
          <p className="mt-1 text-xs leading-relaxed text-slate-400">
            Sequence-numbered WebSocket delivery replays missed balls in order after any drop.
          </p>
        </div>
        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
          <h2 className="text-sm font-semibold text-white">Over Predictions</h2>
          <p className="mt-1 text-xs leading-relaxed text-slate-400">
            Pick 0–5, 6–10, or 11+ runs before an over starts and earn points on the live leaderboard.
          </p>
        </div>
        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
          <h2 className="text-sm font-semibold text-white">Grounded AI &amp; Chat</h2>
          <p className="mt-1 text-xs leading-relaxed text-slate-400">
            Async ball commentary, Ask-the-Match backed strictly by DB stats, and moderated fan chat.
          </p>
        </div>
      </div>
    </section>
  );
}
