"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { cn } from "@/lib/utils";
import { fixtureClock, fixturePhase, formatKickoff, teamLabel, timeUntilKickoff } from "@/lib/sports/fixtures";
import type { Fixture, FixtureTeam } from "@/lib/sports/types";

/**
 * One fixture, as a row you can click.
 *
 * A row rather than a poster, because the shape of the information is different
 * from a title's: there is no artwork, the two teams are the subject, and the
 * score is the thing the eye goes to. A 2:3 card with a crest floating in it
 * would be a poster-shaped hole. The density follows the recent pass over this
 * repo — 13px for names, 11px for everything around them, `rounded-xl`, tight
 * gaps — so a matchday does not need a page of scrolling per competition.
 */

/** A crest, or the three-letter code where there is no crest to draw. */
function Crest({ team }: { team: FixtureTeam }) {
  if (!team.crest) {
    return (
      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-white/10 text-[9px] font-bold text-muted">
        {team.tla ?? "—"}
      </span>
    );
  }
  return (
    // Not next/image: these are a mix of PNG and SVG on a host that is not in
    // next.config's remotePatterns, and a crest is 6KB — the optimiser has
    // nothing to win here and would need the host allow-listed to try.
    <img src={team.crest} alt="" aria-hidden="true" loading="lazy" className="h-6 w-6 shrink-0 object-contain" />
  );
}

/**
 * Kick-off on the viewer's clock, and how long until it.
 *
 * Both are rendered only after mount, and the gap is held by a placeholder of
 * the same width. The server has its own timezone and no idea what the reader's
 * is, so a server-rendered "20:00" is wrong for most of the world and — worse —
 * differs from what the browser draws a moment later, which React reports as a
 * hydration mismatch and repairs by throwing the server's markup away. Waiting a
 * tick costs one frame and removes the whole class of problem.
 *
 * The relative part re-renders on a timer because a schedule is read while it
 * moves: "in 2h" has to become "in 1h 59m" without a reload, or the page is a
 * photograph of when it was opened. Thirty seconds, which is fine for a label
 * whose smallest unit is a minute.
 */
function KickoffTime({ utcDate }: { utcDate: string }) {
  const [now, setNow] = useState<number | null>(null);

  useEffect(() => {
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  if (now === null) {
    return <span aria-hidden="true" className="inline-block h-[13px] w-12 rounded bg-white/10 align-middle" />;
  }

  const until = timeUntilKickoff(utcDate, now);
  return (
    <span className="tabular-nums">
      {formatKickoff(utcDate)}
      {until && <span className="ml-1.5 text-muted">{until}</span>}
    </span>
  );
}

export interface FixtureCardProps {
  fixture: Fixture;
  /** Where clicking goes. Omitted for a fixture nobody can watch — see below. */
  href?: string;
}

export function FixtureCard({ fixture, href }: FixtureCardProps) {
  const phase = fixturePhase(fixture.status);
  const { home, away } = fixture.score.fullTime;
  // A score is shown from kick-off onwards, including the 0–0 that a match
  // genuinely starts at; before kick-off there is no score to show and a pair of
  // dashes would read as one.
  const hasScore = phase !== "upcoming" && phase !== "off" && (home !== null || away !== null);

  const body = (
    <div
      className={cn(
        "flex items-center gap-2.5 rounded-xl border p-2 transition-colors",
        phase === "live" ? "border-emerald-400/30 bg-emerald-500/[0.07]" : "border-white/10 bg-white/[0.04]",
        href && "group-hover:border-white/25 group-hover:bg-white/[0.08]",
        phase === "off" && "opacity-60",
      )}
    >
      <div className="min-w-0 flex-1 space-y-1">
        {([fixture.homeTeam, fixture.awayTeam] as const).map((team, index) => {
          const goals = index === 0 ? home : away;
          // Bold the side that is winning, so a glance at the row says who is
          // ahead without reading the numbers in order.
          const leading = hasScore && home !== null && away !== null && (index === 0 ? home > away : away > home);
          return (
            // Keyed by position, not by team id. There are exactly two rows and
            // the home/away order is fixed, so the index is both stable and
            // guaranteed unique — whereas ids are not: an undrawn cup tie has
            // two placeholder sides, and React warned about the collision.
            <div key={index} className="flex items-center gap-2">
              <Crest team={team} />
              <span className={cn("min-w-0 flex-1 truncate text-[13px] leading-tight", leading ? "font-bold" : "font-medium")}>
                {teamLabel(team)}
              </span>
              {hasScore && (
                <span className={cn("shrink-0 text-[13px] tabular-nums", leading ? "font-bold" : "font-semibold text-white/80")}>
                  {goals ?? 0}
                </span>
              )}
            </div>
          );
        })}
      </div>

      <div className="flex w-[84px] shrink-0 flex-col items-end gap-1 text-[11px] leading-tight">
        {phase === "live" && (
          <span className="flex items-center gap-1 rounded-full bg-emerald-500/20 px-1.5 py-px font-bold uppercase tracking-wide text-emerald-300">
            <span aria-hidden="true" className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
            {fixtureClock(fixture)}
          </span>
        )}
        {phase === "finished" && <span className="font-semibold text-muted">{fixtureClock(fixture)}</span>}
        {phase === "off" && <span className="font-semibold text-amber-300/80">{fixtureClock(fixture)}</span>}
        {phase === "upcoming" && <KickoffTime utcDate={fixture.utcDate} />}
      </div>
    </div>
  );

  // A postponed or finished match has nothing to watch, so it is not a link.
  // Rendering it as one and letting the fixture page explain would be a click
  // that costs a navigation to say "no".
  if (!href) return body;

  return (
    <Link
      href={href}
      prefetch={false}
      className="group block rounded-xl focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/40"
    >
      {body}
    </Link>
  );
}
