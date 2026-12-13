import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/**
 * The Supabase connection, and the switch that turns the whole feature off.
 *
 * Watch Together is the one part of this site that needs a service behind it,
 * and it is optional: a clone of this repo with no Supabase project should
 * build, run and behave exactly as it did before the feature existed. So every
 * entry point asks `isPartyConfigured()` first and renders nothing when the
 * answer is no, rather than throwing on a missing key or showing a button that
 * fails when pressed.
 *
 * The keys are NEXT_PUBLIC_* because the browser holds the realtime connection
 * itself. That is the point of choosing Supabase over a socket server of our
 * own: this app deploys as a container, as a Mac, iOS and Windows build, and as
 * a page on a television, and all of them can open a websocket to Supabase
 * without this project running or proxying anything. The key is designed to be
 * public; what it may do is fixed by the row-level security policies in
 * supabase/watch-party.sql.
 *
 * Two names for that key, because Supabase renamed it. New projects issue a
 * "publishable" key (`sb_publishable_…`) where older ones issued an "anon" key
 * (a JWT), and both are the same thing as far as this app is concerned: the
 * public identity that RLS judges. The publishable name is read first, since
 * that is what the console hands out now, and the older name still works so
 * that an existing deployment does not break on upgrade.
 *
 * Both are spelled out in full rather than looked up from a list: Next inlines
 * NEXT_PUBLIC_* by substituting the literal `process.env.X` it finds in the
 * source, so a name assembled at runtime is a name that is never replaced, and
 * the value would arrive as undefined in the browser.
 */
const URL_ENV = process.env.NEXT_PUBLIC_SUPABASE_URL;
const KEY_ENV = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

export function isPartyConfigured(): boolean {
  return Boolean(URL_ENV && KEY_ENV);
}

let cached: SupabaseClient | null = null;

/**
 * One client for the tab, made on first use.
 *
 * Shared because each client opens its own websocket, and a second connection
 * would spend one of the 200 the free plan allows to do a job the first is
 * already doing. Made lazily because this module is imported by components that
 * render whether or not the feature is configured.
 */
export function partyClient(): SupabaseClient {
  if (!URL_ENV || !KEY_ENV) throw new Error("Watch Together is not configured.");
  cached ??= createClient(URL_ENV, KEY_ENV, {
    auth: { persistSession: false },
    // The ceiling the free plan starts refusing at is 100 messages a second
    // across the project. This app sends a handful a minute per room, so the
    // cap is really a guard against a bug — a sync loop that broadcasts on
    // every tick would otherwise take the whole project's realtime down.
    realtime: { params: { eventsPerSecond: 10 } },
  });
  return cached;
}

/**
 * A readable message out of whatever Supabase threw.
 *
 * Its query errors are PostgrestError objects — `{ message, code, details,
 * hint }` — and not instances of Error, so the usual `cause instanceof Error`
 * check misses them and reports a generic failure instead of the one line that
 * says what is actually wrong. That matters most on the very first run, where
 * the likely causes (the table has not been created, or the key is wrong) are
 * told apart only by this text.
 */
export function partyErrorMessage(cause: unknown): string {
  if (typeof cause === "object" && cause !== null) {
    const { message, code, hint } = cause as { message?: unknown; code?: unknown; hint?: unknown };
    if (typeof message === "string" && message) {
      // The one failure with a known cure, named because the error itself does
      // not name it. Opening a room on a football match needs the columns added
      // by supabase/watch-party-sports.sql, and a project that has only ever run
      // the original watch-party.sql answers with PostgREST's schema-cache
      // complaint — "Could not find the 'competition_code' column … (PGRST204)"
      // — which is accurate and tells nobody what to do about it. Films and
      // series are unaffected, so this is the first and only time it appears.
      if (/fixture_id|competition_code/.test(message) || code === "PGRST204") {
        return `${message} — run supabase/watch-party-sports.sql in your Supabase SQL editor to add the columns a match room needs.`;
      }
      const suffix = [typeof code === "string" && code ? `(${code})` : "", typeof hint === "string" ? hint : ""]
        .filter(Boolean)
        .join(" ");
      return suffix ? `${message} ${suffix}` : message;
    }
  }
  if (typeof cause === "string" && cause) return cause;
  return "Could not reach the party service.";
}
