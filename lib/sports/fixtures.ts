import type { Fixture, FixturePhase, FixtureTeam, MatchStatus } from "./types";

/**
 * The pure half of the football section: everything that reads a fixture
 * without fetching one.
 *
 * Separate from ./client.ts because that module is `server-only` — it holds the
 * API token — and these helpers are needed in the browser too, by the cards that
 * tick their own clocks. Importing the client from a client component would pull
 * `server-only` into the bundle and fail the build, which is the whole point of
 * that package.
 */

const LIVE_STATUSES = new Set<MatchStatus>(["IN_PLAY", "PAUSED", "EXTRA_TIME", "PENALTY_SHOOTOUT"]);
const FINISHED_STATUSES = new Set<MatchStatus>(["FINISHED", "AWARDED"]);
const OFF_STATUSES = new Set<MatchStatus>(["POSTPONED", "CANCELLED", "SUSPENDED"]);

/**
 * Which of the four states a viewer cares about this fixture is in.
 *
 * The default arm is not defensive padding: v4's own pages disagree about the
 * status list, so an unrecognised value is a thing that can really arrive. It
 * is treated as upcoming rather than dropped, because a fixture rendered with a
 * kick-off time is still useful and a fixture silently missing from the
 * schedule is not.
 */
export function fixturePhase(status: MatchStatus): FixturePhase {
  if (LIVE_STATUSES.has(status)) return "live";
  if (FINISHED_STATUSES.has(status)) return "finished";
  if (OFF_STATUSES.has(status)) return "off";
  return "upcoming";
}

export function isLive(fixture: Fixture): boolean {
  return fixturePhase(fixture.status) === "live";
}

/** Half time and the two breaks either side of extra time, said plainly. */
const PHASE_WORD: Partial<Record<MatchStatus, string>> = {
  PAUSED: "Half time",
  EXTRA_TIME: "Extra time",
  PENALTY_SHOOTOUT: "Penalties",
  FINISHED: "Full time",
  AWARDED: "Awarded",
  POSTPONED: "Postponed",
  CANCELLED: "Cancelled",
  SUSPENDED: "Suspended",
};

/**
 * What to print where a broadcast would show the clock.
 *
 * `minute` is undocumented and the free plan delays scores, so this never
 * invents one: a live match with no minute reads "Live", not "0'". Printing a
 * minute the API did not send would be the one kind of wrong that a viewer
 * cannot detect — a stopped clock looks exactly like a running one.
 */
export function fixtureClock(fixture: Fixture): string {
  const word = PHASE_WORD[fixture.status];
  if (fixture.status === "IN_PLAY") {
    if (fixture.minute === null) return "Live";
    const injury = fixture.injuryTime ? `+${fixture.injuryTime}` : "";
    return `${fixture.minute}${injury}'`;
  }
  return word ?? "Live";
}

/**
 * The shortest name that still names the club.
 *
 * `shortName` is the one written for this job ("Man City"), `name` is the legal
 * one ("Manchester City FC"), and `tla` is three letters. Cards are tight — the
 * recent pass over this repo cut everything to 13px and 11px — so the short name
 * wins wherever there is one.
 */
export function teamLabel(team: FixtureTeam): string {
  return team.shortName || team.name || team.tla || "TBC";
}

/**
 * How long until kick-off, in the coarsest unit that is still true.
 *
 * Coarse on purpose. This is rendered in the browser against a clock that ticks,
 * and a label precise to the second would redraw every card every second to say
 * something nobody reads. Minutes below an hour, hours below a day, and a plain
 * date beyond that.
 *
 * Returns null once kick-off has passed, because "0 minutes ago" is not what a
 * viewer wants to be told about a match that is underway — `fixtureClock`
 * answers for those.
 */
export function timeUntilKickoff(utcDate: string, now: number = Date.now()): string | null {
  const kickoff = new Date(utcDate).getTime();
  if (!Number.isFinite(kickoff)) return null;
  const seconds = Math.round((kickoff - now) / 1000);
  if (seconds <= 0) return null;

  const minutes = Math.round(seconds / 60);
  if (minutes < 1) return "in under a minute";
  if (minutes < 60) return `in ${minutes} min`;

  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    const rest = minutes % 60;
    return rest ? `in ${hours}h ${rest}m` : `in ${hours}h`;
  }

  // Counted in the viewer's calendar days, not in blocks of 24 hours: 37 hours
  // from Monday morning is still tomorrow evening.
  const days = Math.round((startOfDay(kickoff) - startOfDay(now)) / 86_400_000);
  // Only on the night the clocks go back, when a day is 25 hours long.
  if (days < 1) return `in ${hours}h`;
  return days === 1 ? "tomorrow" : `in ${days} days`;
}

/** Local midnight of the day a moment falls on. */
function startOfDay(time: number): number {
  return new Date(time).setHours(0, 0, 0, 0);
}

/**
 * Kick-off on the viewer's own clock.
 *
 * Rendered only in the browser. The server has a timezone of its own and would
 * stamp every card with it, so a server-rendered local time is wrong for almost
 * everyone who reads it and — worse — disagrees with what the client renders a
 * moment later, which React reports as a hydration mismatch. The cards therefore
 * hold a placeholder until they mount; see KickoffTime.
 */
export function formatKickoff(utcDate: string): string {
  const date = new Date(utcDate);
  if (!Number.isFinite(date.getTime())) return "";
  return date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
}

/** The day a fixture belongs to, for grouping a multi-day schedule. */
export function fixtureDayKey(utcDate: string): string {
  return utcDate.slice(0, 10);
}

/**
 * Fixtures grouped by competition, each group's matches in kick-off order.
 *
 * Competitions are ordered by their earliest remaining kick-off rather than
 * alphabetically or by the API's order, so whatever is closest to starting — or
 * already running — is nearest the top of the page. A schedule sorted by name
 * puts the Bundesliga above a Champions League tie that kicks off in ten
 * minutes, which is the wrong way round for the one decision this page exists
 * to support.
 */
export function groupByCompetition(fixtures: Fixture[]): Array<{ competition: Fixture["competition"]; fixtures: Fixture[] }> {
  const groups = new Map<string, { competition: Fixture["competition"]; fixtures: Fixture[] }>();

  for (const fixture of fixtures) {
    const key = fixture.competition.code || String(fixture.competition.id ?? fixture.competition.name);
    const group = groups.get(key) ?? { competition: fixture.competition, fixtures: [] };
    group.fixtures.push(fixture);
    groups.set(key, group);
  }

  for (const group of groups.values()) {
    group.fixtures.sort((a, b) => a.utcDate.localeCompare(b.utcDate));
  }

  return Array.from(groups.values()).sort((a, b) => {
    // A live match outranks everything: it is the only thing on the page that
    // can be watched this second.
    const aLive = a.fixtures.some(isLive) ? 0 : 1;
    const bLive = b.fixtures.some(isLive) ? 0 : 1;
    if (aLive !== bLive) return aLive - bLive;
    return a.fixtures[0].utcDate.localeCompare(b.fixtures[0].utcDate);
  });
}
