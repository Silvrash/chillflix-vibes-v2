import "server-only";

import { isLive } from "./fixtures";
import type { Competition, Fixture, FixtureScore, FixtureTeam, MatchStatus, ScoreLine } from "./types";

/**
 * football-data.org v4, read from the server only.
 *
 * Mirrors lib/tmdb/server.ts: the token never leaves the server, and every
 * response goes through the Next Data Cache with its own revalidate window and
 * tags, so the cache is shared across requests, viewers and deploys.
 *
 * Caching is not an optimisation here, it is the whole reason this works. The
 * free plan allows **ten requests a minute for the entire deployment** — not per
 * viewer — so an uncached schedule would be rate-limited by the eleventh person
 * to open the page in the same minute. With `revalidate` the upstream call
 * happens once per window no matter how many people are reading, which is the
 * only arrangement that fits a 10/min budget into a public page.
 *
 * ## What was verified against the live API, and what was not
 *
 * The v4 documentation contradicts itself in four places that matter. Three
 * were settled by probing the API without a token, which is allowed for the
 * competition list (100 requests a day):
 *
 *  - **`dateTo` is exclusive.** `?date=2026-12-13` comes back with its filters
 *    echoed as `dateFrom=2026-12-13, dateTo=2026-12-14`. Since `date` means one
 *    day, a one-day window is `[X, X+1)`. The changelog was right and the filter
 *    table was wrong, so every range built below adds a day to the far end.
 *  - **The free tier is a field, not a list.** Each competition carries
 *    `plan`, and `TIER_ONE` is the free plan — twelve of them. Nothing here
 *    hardcodes competition codes; see `getFreeCompetitions`.
 *  - **`competitions` accepts codes and numeric ids alike**, both echoed back
 *    without complaint. Codes are used because the prose documents them and they
 *    are what this section's own URLs carry.
 *
 * The fourth could not be settled: an unauthenticated client gets
 * `permission: null` and `count: 0` for every match query, so no real match
 * object was ever seen. Two consequences are baked in below — `readScoreLine`
 * accepts either documented spelling of a scoreline, and nothing invents a
 * minute of play.
 *
 * How a token goes wrong was verified too, because none of it is documented and
 * the two failures look nothing alike:
 *
 *  - **An invalid token is a 400**, not a 401 or a 403, carrying
 *    `{"message":"Your API token is invalid."}`. It fails loudly, so this module
 *    throws and the route 5xxs — correct, since there is no honest page to
 *    render — and the message is read out of the body so the log says which of
 *    the many 400s it was.
 *  - **No token at all is a 200 with an empty list** on the cross-competition
 *    `/v4/matches`, and a 403 on `/v4/competitions/{code}/matches`. So an unset
 *    token is the failure that looks like a quiet evening with no football on,
 *    which is why `isSportsConfigured` gates the whole section rather than
 *    letting it render as empty.
 */
const BASE_URL = "https://api.football-data.org/v4";

const MINUTE = 60;
const HOUR = 3600;
const DAY = 86400;

/**
 * Live scores move, so they get the shortest window the budget tolerates.
 *
 * One minute, which with a 10/min ceiling leaves nine requests for everything
 * else the page does. Going faster would buy a fresher score than the free plan
 * even claims to provide — it advertises scores as delayed — so a shorter window
 * would spend the budget on a promise the upstream does not keep.
 */
const LIVE_REVALIDATE = MINUTE;
/** Fixture lists beyond today change when a match is moved: hours, not seconds. */
const SCHEDULE_REVALIDATE = HOUR;
/** The competition list and its emblems change a few times a year. */
const STATIC_REVALIDATE = DAY;

/**
 * Whether the section exists at all.
 *
 * The same switch the Watch Together feature uses (`isPartyConfigured` in
 * lib/party/client.ts): with no token the football section hides itself
 * completely and the rest of the site behaves exactly as it did before it
 * existed, so a clone of this repo is never showing a tab that leads to an
 * apology.
 *
 * **This cannot be called from a client component.** `FOOTBALL_DATA_TOKEN` has
 * no `NEXT_PUBLIC_` prefix, so Next does not substitute it into browser
 * bundles and the expression evaluates to `undefined` there — a client
 * component asking this question would be told "no" on a perfectly configured
 * deployment. The root layout reads it on the server and passes the answer down
 * to the navbar as a prop, which is why Navbar takes `sportsEnabled`.
 */
export function isSportsConfigured(): boolean {
  return Boolean(process.env.FOOTBALL_DATA_TOKEN);
}

type Params = Record<string, string | number | undefined | null>;

class FootballDataError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function footballFetch<T>(path: string, params: Params, opts: { revalidate: number; tags: string[] }): Promise<T> {
  const token = process.env.FOOTBALL_DATA_TOKEN;
  if (!token) throw new Error("FOOTBALL_DATA_TOKEN is not configured on the server.");

  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === "") continue;
    search.set(key, String(value));
  }
  const qs = search.toString();
  const url = `${BASE_URL}/${path}${qs ? `?${qs}` : ""}`;

  const res = await fetch(url, {
    headers: { "X-Auth-Token": token, accept: "application/json" },
    next: { revalidate: opts.revalidate, tags: opts.tags },
  });

  if (!res.ok) {
    // The API puts a plain-English reason in `message`, and it is worth more
    // than the status it arrives with. An invalid token answers **400** — not
    // 401, not 403 — with "Your API token is invalid.", which is unguessable
    // from the number alone and is the single most likely thing to be wrong on
    // a first run. Read it out so it reaches the log.
    const reason = await res
      .json()
      .then((body: unknown) => {
        const message = (body as { message?: unknown } | null)?.message;
        return typeof message === "string" && message ? `: ${message}` : "";
      })
      .catch(() => "");
    // 429 is the one worth annotating: it is self-inflicted and tells whoever is
    // reading the logs that a revalidate window above is too short, not that
    // the upstream is down.
    const hint = res.status === 429 ? " — the free plan allows 10 requests a minute" : "";
    throw new FootballDataError(res.status, `football-data request failed (${res.status}) for ${path}${reason}${hint}`);
  }
  return res.json() as Promise<T>;
}

/* ---- normalising what comes back --------------------------------------- */

function readNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function readString(value: unknown): string | null {
  return typeof value === "string" && value ? value : null;
}

/**
 * A scoreline, however this response happens to spell it.
 *
 * `match.html` and the v4 changelog say the keys are `home` and `away`;
 * `overtime.html`'s own sample shows `homeTeam` and `awayTeam`. Both were
 * documented by the same people about the same field, and no live match object
 * was reachable without a paid token to break the tie, so both are accepted. The
 * cost is four lines; the cost of guessing wrong is a scoreboard that renders
 * every match 0–0 forever, which looks like working software.
 */
function readScoreLine(raw: unknown): ScoreLine {
  if (!raw || typeof raw !== "object") return { home: null, away: null };
  const side = raw as Record<string, unknown>;
  return {
    home: readNumber(side.home ?? side.homeTeam),
    away: readNumber(side.away ?? side.awayTeam),
  };
}

function readScore(raw: unknown): FixtureScore {
  const score = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const winner = readString(score.winner);
  return {
    winner: winner === "HOME_TEAM" || winner === "AWAY_TEAM" || winner === "DRAW" ? winner : null,
    duration: readString(score.duration),
    fullTime: readScoreLine(score.fullTime),
    halfTime: readScoreLine(score.halfTime),
  };
}

function readTeam(raw: unknown): FixtureTeam {
  const team = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    id: readNumber(team.id),
    // A fixture whose teams are not drawn yet is a real thing in a cup — the
    // quarter-final exists before anyone has qualified for it.
    name: readString(team.name) ?? "TBC",
    shortName: readString(team.shortName),
    tla: readString(team.tla),
    crest: readString(team.crest),
  };
}

function readFixture(raw: unknown): Fixture | null {
  if (!raw || typeof raw !== "object") return null;
  const match = raw as Record<string, unknown>;
  const id = readNumber(match.id);
  const utcDate = readString(match.utcDate);
  // Without these two there is nothing to draw and nothing to link to, so the
  // fixture is dropped rather than rendered as a blank row.
  if (id === null || !utcDate) return null;

  const competition = (match.competition && typeof match.competition === "object" ? match.competition : {}) as Record<
    string,
    unknown
  >;

  return {
    id,
    utcDate,
    status: (readString(match.status) ?? "SCHEDULED") as MatchStatus,
    minute: readNumber(match.minute),
    injuryTime: readNumber(match.injuryTime),
    matchday: readNumber(match.matchday),
    stage: readString(match.stage),
    group: readString(match.group),
    lastUpdated: readString(match.lastUpdated),
    competition: {
      id: readNumber(competition.id),
      name: readString(competition.name) ?? "Football",
      code: readString(competition.code) ?? "",
      type: readString(competition.type),
      emblem: readString(competition.emblem),
    },
    homeTeam: readTeam(match.homeTeam),
    awayTeam: readTeam(match.awayTeam),
    score: readScore(match.score),
  };
}

function readFixtures(raw: unknown): Fixture[] {
  const body = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const matches = Array.isArray(body.matches) ? body.matches : [];
  return matches.map(readFixture).filter((fixture): fixture is Fixture => fixture !== null);
}

/* ---- dates -------------------------------------------------------------- */

/** `yyyy-MM-dd` in UTC, which is the only calendar the API speaks. */
function isoDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function addDays(date: Date, days: number): Date {
  const next = new Date(date);
  next.setUTCDate(next.getUTCDate() + days);
  return next;
}

/* ---- the queries -------------------------------------------------------- */

/**
 * Every match in a window, across the competitions this token can see.
 *
 * `days` counts whole UTC days starting today, and the far end of the range is
 * one day past that because `dateTo` is exclusive — verified, see the note at
 * the top of this file. Getting that wrong by one is invisible on a Tuesday and
 * loses a whole matchday on a Saturday.
 *
 * The request starts a day earlier than that: a match that kicked off at 23:00
 * UTC is still being played after midnight, under yesterday's date. Of
 * yesterday's matches only the ones still running are kept.
 */
export async function getFixtures(days = 1): Promise<Fixture[]> {
  const now = new Date();
  const today = isoDay(now);

  const raw = await footballFetch<unknown>(
    "matches",
    { dateFrom: isoDay(addDays(now, -1)), dateTo: isoDay(addDays(now, days)) },
    {
      revalidate: LIVE_REVALIDATE,
      // Tagged by day rather than by range so that /api/revalidate can drop a
      // day's schedule without knowing which window produced it.
      tags: ["football", "football-matches", `football-day-${today}`],
    },
  );
  return readFixtures(raw).filter((fixture) => fixture.utcDate.slice(0, 10) >= today || isLive(fixture));
}

/** One fixture, by the id that appears in this section's URLs, or null when there is no such match. */
export async function getFixture(id: number): Promise<Fixture | null> {
  const raw = await footballFetch<unknown>(
    `matches/${id}`,
    {},
    {
      // A single match is read while it is being watched, so it follows the live
      // window rather than the schedule one.
      revalidate: LIVE_REVALIDATE,
      tags: ["football", `football-match-${id}`],
    },
  ).catch((error: unknown) => {
    if (error instanceof FootballDataError && error.status === 404) return null;
    throw error;
  });
  return readFixture(raw);
}

/**
 * The competitions this token may read, newest season data included.
 *
 * v4 filters this list for the authenticated client, so with a token it is
 * already "what you can see" and needs no tier filtering. Without one it is all
 * 192, which is why `plan` is kept on the type: the schedule page can still say
 * which of them are free.
 */
export async function getCompetitions(): Promise<Competition[]> {
  const raw = await footballFetch<unknown>(
    "competitions",
    {},
    { revalidate: STATIC_REVALIDATE, tags: ["football", "football-competitions"] },
  );
  const body = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const list = Array.isArray(body.competitions) ? body.competitions : [];

  return list
    .map((entry) => {
      const competition = (entry && typeof entry === "object" ? entry : {}) as Record<string, unknown>;
      const code = readString(competition.code);
      // A competition with no code cannot appear in a URL in this section, and
      // roughly a quarter of the full list has none.
      if (!code) return null;
      return {
        id: readNumber(competition.id),
        name: readString(competition.name) ?? code,
        code,
        type: readString(competition.type),
        emblem: readString(competition.emblem),
        plan: readString(competition.plan),
      } satisfies Competition;
    })
    .filter((competition): competition is Competition => competition !== null);
}

/** Just the free ones — `plan: "TIER_ONE"`, read from the API rather than listed here. */
export async function getFreeCompetitions(): Promise<Competition[]> {
  const all = await getCompetitions();
  return all.filter((competition) => competition.plan === "TIER_ONE");
}

/**
 * Fixtures for one competition.
 *
 * Note this is the endpoint that answers **403** rather than an empty list when
 * the token cannot reach it, so a competition outside the plan fails loudly
 * here while the cross-competition query above simply omits it.
 */
export function getCompetitionFixtures(code: string, days = 7): Promise<Fixture[]> {
  const today = new Date();
  const dateFrom = isoDay(today);
  const dateTo = isoDay(addDays(today, days));

  return footballFetch<unknown>(
    `competitions/${encodeURIComponent(code)}/matches`,
    { dateFrom, dateTo },
    { revalidate: SCHEDULE_REVALIDATE, tags: ["football", `football-competition-${code}`] },
  ).then(readFixtures);
}
