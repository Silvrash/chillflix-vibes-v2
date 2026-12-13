import type { Fixture } from "./types";
import { teamLabel } from "./fixtures";

/**
 * The player slot, and the one thing this repo deliberately does not fill in.
 *
 * Films, series and anime have their providers wired in (lib/streaming/vidsrc.ts)
 * because those are long-settled embeds with documented contracts. Live football
 * has no equivalent: the feeds are broadcast rights, nothing publishes a stable
 * embed contract to build against, and whatever did work would be a different
 * hostname within the month. So this section ships the whole schedule and leaves
 * the video to one configuration value that the deployment's owner sets.
 *
 * Unset, the fixture page renders an honest empty state saying the slot is
 * unconfigured. It does not render an iframe pointed at nothing, and it does not
 * guess — a broken frame on a page that otherwise works is worse than a page
 * that says what is missing.
 *
 * ## Writing a template
 *
 * `NEXT_PUBLIC_SPORTS_EMBED_TEMPLATE` is a URL with placeholders in braces:
 *
 *     https://example.invalid/embed?match={fixture}
 *     https://example.invalid/{competition}/{home}-vs-{away}
 *
 * Every placeholder is URL-encoded on substitution. `NEXT_PUBLIC_` because the
 * fixture page builds the src in the browser, which also means the template is
 * visible to anyone reading the page — it is a URL shape, not a secret, and
 * anything that needs to stay private does not belong in it.
 */
const TEMPLATE = process.env.NEXT_PUBLIC_SPORTS_EMBED_TEMPLATE;

export function isSportsEmbedConfigured(): boolean {
  return Boolean(TEMPLATE);
}

/**
 * Which placeholders a template may use.
 *
 * `{fixture}` is the football-data match id and the only one guaranteed to
 * identify the match on its own; the rest are conveniences for providers that
 * address a match by its teams. `{home}` and `{away}` are the short names, which
 * is what such URLs are usually built from — the legal name with "FC" on the end
 * matches nothing.
 */
function substitutions(fixture: Fixture): Record<string, string> {
  return {
    fixture: String(fixture.id),
    competition: fixture.competition.code,
    home: teamLabel(fixture.homeTeam),
    away: teamLabel(fixture.awayTeam),
    homeId: fixture.homeTeam.id === null ? "" : String(fixture.homeTeam.id),
    awayId: fixture.awayTeam.id === null ? "" : String(fixture.awayTeam.id),
  };
}

/**
 * The embed URL for a fixture, or null when no template is configured.
 *
 * Returns null rather than throwing: an unconfigured slot is the expected state
 * of a fresh clone, not an error, and the page it renders on has a sensible
 * thing to show instead.
 */
export function sportsEmbedUrl(fixture: Fixture): string | null {
  if (!TEMPLATE) return null;

  const values = substitutions(fixture);
  return TEMPLATE.replace(/\{(\w+)\}/g, (whole, key: string) => {
    const value = values[key];
    // An unknown placeholder is left exactly as written. Replacing it with an
    // empty string would quietly produce a URL that looks plausible and points
    // nowhere; leaving `{foo}` in place makes the typo visible in the address.
    return value === undefined ? whole : encodeURIComponent(value);
  });
}
