import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { CalendarDays } from "lucide-react";
import { FixtureCard } from "@/components/sports/FixtureCard";
import { ScheduleRefresh } from "@/components/sports/ScheduleRefresh";
import { getFixtures, isSportsConfigured } from "@/lib/sports/client";
import { fixturePhase, groupByCompetition } from "@/lib/sports/fixtures";
import type { Fixture } from "@/lib/sports/types";
import { pageMetadata } from "@/lib/seo";

export const metadata: Metadata = pageMetadata({
  title: "Football",
  description: "Today's fixtures, live scores and kick-off times across Europe's main leagues and the Champions League.",
  path: "/sports",
});

/**
 * A schedule is live by nature: scores move, matches start, and a stored copy of
 * this page is wrong within the minute. Rendering per request keeps it honest,
 * and the data layer keeps it cheap — every fetch carries its own revalidate
 * window, so the upstream is called once a minute however many people are here.
 */
export const dynamic = "force-dynamic";

/** How many days ahead the schedule reaches. Two, so a late Sunday still shows Monday. */
const DAYS_AHEAD = 2;

/**
 * Whether this fixture can be opened.
 *
 * A match that has been postponed or cancelled has nothing behind it, and a
 * finished one has nothing live behind it either — this section streams live
 * football, not highlights. Both still appear on the schedule, because "that
 * game was called off" is information somebody came here for; they just are not
 * links. See FixtureCard, which renders a plain row when no href is given.
 */
function fixtureHref(fixture: Fixture): string | undefined {
  const phase = fixturePhase(fixture.status);
  if (phase === "off" || phase === "finished") return undefined;
  const code = fixture.competition.code || "football";
  return `/sports/${encodeURIComponent(code)}/${fixture.id}`;
}

export default async function SportsPage() {
  // No token, no section — the same rule Watch Together follows. The navbar
  // hides the tab, so anyone reaching this URL has typed it, and the site's own
  // 404 is a better answer than a page apologising for a configuration they
  // cannot see.
  if (!isSportsConfigured()) notFound();

  const fixtures = await getFixtures(DAYS_AHEAD);
  const groups = groupByCompetition(fixtures);
  const liveCount = fixtures.filter((fixture) => fixturePhase(fixture.status) === "live").length;

  return (
    <div className="mx-auto max-w-[1600px] px-4 pb-16 pt-24 sm:px-6 lg:px-10">
      <ScheduleRefresh />

      <header className="mb-8">
        <h1 className="text-2xl font-extrabold tracking-tight sm:text-3xl">Football</h1>
        <p className="mt-2 max-w-xl text-sm leading-relaxed text-muted">
          {liveCount > 0
            ? `${liveCount} ${liveCount === 1 ? "match is" : "matches are"} being played right now. Scores refresh on their own.`
            : "Fixtures for today and tomorrow, with scores as they come in."}
        </p>
      </header>

      {groups.length === 0 ? (
        /* Not an error, and said as such. A Tuesday in an international break
           really does have no football on it, and the schedule being empty is
           the correct answer rather than a failure to report. */
        <div className="rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-10 text-center">
          <CalendarDays className="mx-auto h-6 w-6 text-muted" />
          <p className="mt-3 text-sm font-semibold">Nothing on today</p>
          <p className="mx-auto mt-1 max-w-sm text-[13px] leading-relaxed text-muted">
            No fixtures in the next couple of days across the competitions this deployment can read.
          </p>
        </div>
      ) : (
        <div className="space-y-7">
          {groups.map((group) => (
            <section key={group.competition.code || group.competition.name}>
              <h2 className="mb-2.5 flex items-center gap-2">
                {group.competition.emblem && (
                  <img
                    src={group.competition.emblem}
                    alt=""
                    aria-hidden="true"
                    loading="lazy"
                    className="h-5 w-5 shrink-0 object-contain"
                  />
                )}
                <span className="truncate text-[13px] font-bold tracking-tight">{group.competition.name}</span>
                <span className="shrink-0 text-[11px] font-medium text-muted">{group.fixtures.length}</span>
              </h2>

              {/* Two columns from `lg` and three from `2xl`: a fixture row is
                  wide but short, so one column per screen wastes most of a
                  desktop and makes a full matchday a scroll. */}
              <ul className="grid gap-1.5 lg:grid-cols-2 2xl:grid-cols-3">
                {group.fixtures.map((fixture) => (
                  <li key={fixture.id}>
                    <FixtureCard fixture={fixture} href={fixtureHref(fixture)} />
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
