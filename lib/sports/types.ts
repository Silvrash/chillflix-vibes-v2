/**
 * The football section's own domain types.
 *
 * Deliberately not TMDB-shaped and deliberately not the API's own shape.
 *
 * Not TMDB-shaped, because a match is nothing like a title: it has no id in
 * TMDB, no season, no episode, and the thing that identifies it is a fixture in
 * a competition at a kick-off time. `StreamServer` in lib/streaming/vidsrc.ts is
 * `getMovieLink(tmdbId)` and `getEpisodeLink(tmdbId, season, episode)` and
 * nothing else, so a football provider could never be an entry in
 * STREAM_SERVERS — these types are the parallel vocabulary that replaces it.
 *
 * Not the API's own shape, because football-data.org's v4 responses are
 * ambiguous in ways that should not be allowed to leak into components. Its own
 * policy page says the API "embraces null as a valid value", and two of its
 * documentation pages disagree about how a score is keyed. So the client
 * normalises at the boundary (see ./client.ts) and everything above it reads
 * these types, where a null means "not known" and a score is keyed one way.
 */

/**
 * Every phase v4 can report, as its lookup table lists them.
 *
 * `match.html` omits EXTRA_TIME and PENALTY_SHOOTOUT where the lookup table
 * includes them, so this list is the union of both rather than either — a status
 * we fail to recognise would otherwise fall through the groupings below and
 * render as nothing at all. For the same reason nothing here is exhaustive by
 * assumption: `fixturePhase` has a default arm.
 */
export const MATCH_STATUSES = [
  "SCHEDULED",
  "TIMED",
  "IN_PLAY",
  "PAUSED",
  "EXTRA_TIME",
  "PENALTY_SHOOTOUT",
  "FINISHED",
  "SUSPENDED",
  "POSTPONED",
  "CANCELLED",
  "AWARDED",
] as const;

export type MatchStatus = (typeof MATCH_STATUSES)[number];

/**
 * The four states a viewer actually distinguishes, which is far fewer than
 * eleven. A schedule needs to answer "can I watch this now, is it later, or did
 * I miss it" — the difference between PAUSED and EXTRA_TIME matters to the
 * scoreboard, not to the decision to click.
 */
export type FixturePhase = "upcoming" | "live" | "finished" | "off";

export interface FixtureTeam {
  id: number | null;
  name: string;
  /** "Man City" where `name` is "Manchester City FC". Often null. */
  shortName: string | null;
  /** The three-letter code, for when there is no room for a name at all. */
  tla: string | null;
  crest: string | null;
}

export interface FixtureCompetition {
  id: number | null;
  name: string;
  /** "PL", "BL1" — the code that appears in this section's own URLs. */
  code: string;
  type: string | null;
  emblem: string | null;
}

/** One side of a scoreline. Null until the match has produced it. */
export interface ScoreLine {
  home: number | null;
  away: number | null;
}

export interface FixtureScore {
  winner: "HOME_TEAM" | "AWAY_TEAM" | "DRAW" | null;
  duration: string | null;
  fullTime: ScoreLine;
  halfTime: ScoreLine;
}

export interface Fixture {
  id: number;
  /** ISO 8601, always UTC — the API's `utcDate`. Rendered in the viewer's zone. */
  utcDate: string;
  status: MatchStatus;
  /**
   * Minute of play, when the API bothers to send one.
   *
   * Undocumented in v4: the field appears in the example response but no page
   * says whether it advances during IN_PLAY, and the free plan advertises
   * "scores delayed". So nothing in this section promises a minute. It is
   * rendered when it is populated and ignored when it is not, and the phase is
   * carried by `status` alone — see `fixtureClock`.
   */
  minute: number | null;
  injuryTime: number | null;
  matchday: number | null;
  stage: string | null;
  group: string | null;
  lastUpdated: string | null;
  competition: FixtureCompetition;
  homeTeam: FixtureTeam;
  awayTeam: FixtureTeam;
  score: FixtureScore;
}

/** A competition as the free tier exposes it, with the tier it sits in. */
export interface Competition extends FixtureCompetition {
  /** TIER_ONE is the free plan. Read from the API, never guessed from a name. */
  plan: string | null;
}
