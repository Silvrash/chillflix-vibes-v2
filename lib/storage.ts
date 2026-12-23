import { MediaType } from "./tmdb/queries";

/**
 * Persists the last-watched season/episode per title in localStorage so the
 * watch page resumes where the user left off (replaces the native AsyncStorage).
 */

function seasonKey(type: MediaType | string, id: string | number) {
  return `${type}-${id}-season`;
}

function episodeKey(type: MediaType | string, id: string | number) {
  return `${type}-${id}-episode`;
}

/**
 * Every access is guarded. Reaching for `localStorage` throws outright in some
 * browsers — private modes, storage disabled, and several smart-TV browsers —
 * and this module is imported at the top of the watch page, so an exception
 * here takes the whole bundle down and the page renders nothing at all.
 * Losing a resume position is survivable; losing the page is not.
 */
function store(): Storage | undefined {
  if (typeof window === "undefined") return undefined;
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

/**
 * Bump this whenever the shape of anything stored here changes: state written
 * under an older version stops being readable at once, and is cleared out the
 * next time anything is written.
 *
 * Version 3 is where the player preference stopped being a position in the
 * lineup and became a provider id, which is why it no longer has to be bumped
 * for a reorder — a position meant a different provider after one, a provider
 * id does not.
 */
const SCHEMA_VERSION = "3";
const SCHEMA_KEY = "storage-schema";

/**
 * The keys this module writes, or once wrote. Local storage is shared with the
 * watch party's identity and hosting notes (lib/party), so a schema change may
 * only take these: clearing the whole store took a host's own room from them.
 */
const OWN_KEY = /^((movie|tv)-.+-(season|episode|player|watched)|preferred-player)$/;

let schemaChecked = false;

/**
 * Runs on the first write rather than at import time — module-level side
 * effects run during bundle evaluation, where a throw is fatal to the entire
 * page — and never on a read, because reads happen during render.
 */
function ensureSchema() {
  if (schemaChecked) return;
  schemaChecked = true;
  const storage = store();
  if (!storage) return;
  try {
    if (storage.getItem(SCHEMA_KEY) !== SCHEMA_VERSION) {
      // Collected before any is removed: removing shifts the indices under the walk.
      const keys = Array.from({ length: storage.length }, (_, index) => storage.key(index));
      keys.forEach((key) => key && OWN_KEY.test(key) && storage.removeItem(key));
      storage.setItem(SCHEMA_KEY, SCHEMA_VERSION);
    }
  } catch {
    // Nothing to migrate if we can't reach storage.
  }
}

/**
 * Reading never writes. These reads are the snapshot behind a
 * `useSyncExternalStore`, and React calls a snapshot *during render* and
 * documents it as pure — so a read that ran the schema wipe would mean that
 * merely rendering the watch page cleared the viewer's resume points, on the
 * one visit where arriving is meant to touch nothing at all.
 *
 * State written under an older schema therefore reads as absent, which is the
 * answer the wipe would give anyway; the wipe itself waits for the next write.
 */
function read(key: string): string | undefined {
  try {
    const storage = store();
    if (!storage || storage.getItem(SCHEMA_KEY) !== SCHEMA_VERSION) return undefined;
    return storage.getItem(key) ?? undefined;
  } catch {
    return undefined;
  }
}

/**
 * The positions are numbers and the player preference is not, so parsing is the
 * caller's business rather than every read's. It used to be every read's, which
 * a string value would have come back from as `undefined` — a stored provider
 * id parses as `NaN`.
 */
function readNumber(key: string): number | undefined {
  const value = read(key);
  if (!value) return undefined;
  const parsed = parseInt(value, 10);
  return Number.isNaN(parsed) ? undefined : parsed;
}

function write(key: string, value: string | number) {
  try {
    ensureSchema();
    store()?.setItem(key, String(value));
  } catch {
    // Quota, private mode, or storage disabled — not worth breaking playback.
  }
}

export function getLastWatched(type: MediaType | string, id: string | number) {
  return {
    season: readNumber(seasonKey(type, id)),
    episode: readNumber(episodeKey(type, id)),
  };
}

export function setLastWatched(type: MediaType | string, id: string | number, season: number, episode: number) {
  write(seasonKey(type, id), season);
  write(episodeKey(type, id), episode);
}

/**
 * The episodes of a series watched on this browser, as `{ "<season>": [1, 2, …] }`.
 *
 * One key per series, and a new one, so SCHEMA_VERSION stays where it is — see
 * the note on the player preference below for why bumping it is expensive.
 */
function watchedKey(id: string | number) {
  return `tv-${id}-watched`;
}

function readWatched(id: string | number): Record<string, number[]> {
  try {
    const parsed: unknown = JSON.parse(read(watchedKey(id)) ?? "{}");
    return parsed && typeof parsed === "object" ? (parsed as Record<string, number[]>) : {};
  } catch {
    return {};
  }
}

export function getWatchedEpisodes(id: string | number, season: number): number[] {
  const episodes = readWatched(id)[season];
  return Array.isArray(episodes) ? episodes : [];
}

export function addWatchedEpisode(id: string | number, season: number, episode: number) {
  const episodes = getWatchedEpisodes(id, season);
  if (episodes.includes(episode)) return;
  write(watchedKey(id), JSON.stringify({ ...readWatched(id), [season]: [...episodes, episode].sort((a, b) => a - b) }));
}

/**
 * Remembers the player the viewer picked FOR ONE TITLE, for 28 days.
 *
 * It used to be a single global key, which quietly made one title's answer
 * every title's question. Picking the Backup Player because one show's main
 * provider was broken moved every other show onto Backup too, including the
 * ones whose main player was fine — and because the lineups differ, an id that
 * named a sensible provider on an anime title could land anywhere on a film.
 * The thing a viewer actually learns is "this show plays on that one", which is
 * per title, so that is what is kept now.
 *
 * Still by provider id rather than by position in the lineup: a position means
 * "whatever leads here", and what leads differs between lineups and now moves
 * within one (see `getAnimeServers`). The caller resolves the id against the
 * lineup in front of it (`serverIndexById`), and one that is not in it falls
 * back to the main player.
 *
 * 28 days because this is a note about which provider currently holds a title,
 * not a preference about how the viewer likes to watch. Provider coverage
 * changes under us — a mapping is added, a library is reshuffled — so an answer
 * that is a month old has stopped being evidence, and keeping it forever would
 * pin someone to a workaround for a problem that had since been fixed.
 *
 * Remembering only: which player is playing right now is the watch page's own
 * state, because this can silently fail and a viewer whose provider is broken
 * still has to be able to switch.
 *
 * SCHEMA_VERSION is deliberately NOT bumped for this. Bumping clears everything
 * kept here, which would take every resume position with it, and there is nothing
 * here to protect against: the old value lived under a key nothing reads any
 * more, and the new values live under keys that have never existed, so no old
 * data can be read as new. The orphan is swept below instead.
 */
const LEGACY_PREFERRED_SERVER_KEY = "preferred-player";
const PLAYER_KEY_SUFFIX = "-player";
const PLAYER_TTL_MS = 28 * 24 * 60 * 60 * 1000;

function playerKey(type: MediaType | string, id: string | number) {
  return `${type}-${id}${PLAYER_KEY_SUFFIX}`;
}

/** `{ id, at }`, or undefined if absent, unreadable or past its 28 days. */
function readPlayerEntry(raw: string | undefined, now: number): string | undefined {
  if (!raw) return undefined;
  try {
    const parsed = JSON.parse(raw) as { id?: unknown; at?: unknown };
    if (typeof parsed.id !== "string" || typeof parsed.at !== "number") return undefined;
    return now - parsed.at > PLAYER_TTL_MS ? undefined : parsed.id;
  } catch {
    return undefined;
  }
}

export function getPreferredServer(type: MediaType | string, id: string | number): string | undefined {
  // Expired entries are reported absent but not deleted here: this runs during
  // render, where writing to storage would be a side effect in the middle of
  // one. `sweep` reclaims them on the next write instead.
  return readPlayerEntry(read(playerKey(type, id)), Date.now());
}

export function setPreferredServer(type: MediaType | string, id: string | number, serverId: string) {
  write(playerKey(type, id), JSON.stringify({ id: serverId, at: Date.now() }));
  sweepExpiredPlayers();
}

/**
 * Drops every player note that has outlived its 28 days, and the old global key.
 *
 * Per-title keys are the one thing here that grows with how much someone
 * watches, so unlike the resume positions beside them they are swept. It runs
 * on write, which only happens when a viewer picks a player — rare, and already
 * a moment where touching storage is expected. Keys are collected before any
 * are removed, because removing during the walk shifts the indices under it.
 */
function sweepExpiredPlayers() {
  const storage = store();
  if (!storage) return;
  try {
    const now = Date.now();
    const doomed: string[] = [];
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index);
      if (key === LEGACY_PREFERRED_SERVER_KEY) {
        doomed.push(key);
        continue;
      }
      if (!key?.endsWith(PLAYER_KEY_SUFFIX)) continue;
      if (readPlayerEntry(storage.getItem(key) ?? undefined, now) === undefined) doomed.push(key);
    }
    doomed.forEach((key) => storage.removeItem(key));
  } catch {
    // Same bargain as everywhere else here: never break playback over storage.
  }
}
