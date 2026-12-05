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
 * without this project running or proxying anything. The anon key is designed
 * to be public; what it may do is fixed by the row-level security policies in
 * supabase/watch-party.sql.
 */
const URL_ENV = process.env.NEXT_PUBLIC_SUPABASE_URL;
const KEY_ENV = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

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
