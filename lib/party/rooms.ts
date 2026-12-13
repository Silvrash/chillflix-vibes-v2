"use client";

import { partyClient } from "./client";
import { isFixtureSubject, type PartyRoom, type PartySubject } from "./types";
import type { MediaType } from "@/lib/tmdb/queries";

const TABLE = "watch_rooms";

/**
 * How long a room may go untouched before /together stops listing it.
 *
 * The host bumps `last_active_at` every half minute, so this is four missed
 * bumps — long enough to survive a reload or a tab the browser throttled in the
 * background, short enough that a listing is a list of rooms somebody is
 * actually in. Nothing deletes rows; they simply age out of the query, which
 * means a host who closes their laptop mid-episode cleans up after themselves.
 */
const LIVE_WINDOW_MS = 2 * 60 * 1000;

/** No vowels and no 0/1/I/O: this code is read aloud and typed in by hand. */
const CODE_ALPHABET = "23456789BCDFGHJKLMNPQRSTVWXYZ";

export function newRoomId(): string {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join("");
}

/**
 * One row of `watch_rooms`.
 *
 * `media_type` gained a third value and `tmdb_id` became nullable when football
 * arrived — see supabase/watch-party-sports.sql, which the deployment's owner
 * runs by hand. A deployment that has not run it yet still works for films and
 * series: nothing below writes the new columns unless the room is a match, and
 * a match room is the only thing the old schema would reject.
 */
interface RoomRow {
  id: string;
  host_name: string;
  media_type: MediaType | "match";
  tmdb_id: number | null;
  season: number | null;
  episode: number | null;
  fixture_id: number | null;
  competition_code: string | null;
  title: string;
  poster_path: string | null;
  is_public: boolean;
  created_at: string;
  last_active_at: string;
}

function toRoom(row: RoomRow): PartyRoom {
  const shared = {
    id: row.id,
    hostName: row.host_name,
    title: row.title,
    posterPath: row.poster_path,
    isPublic: row.is_public,
    createdAt: row.created_at,
    lastActiveAt: row.last_active_at,
  };

  if (row.media_type === "match") {
    return {
      ...shared,
      kind: "match",
      // Zero rather than null: the row is only written by `openRoom` below,
      // which always has a fixture, so a null here means somebody edited the
      // table by hand. A room pointing at fixture 0 404s visibly instead of
      // crashing the listing that drew it.
      fixtureId: row.fixture_id ?? 0,
      competitionCode: row.competition_code ?? "",
    };
  }

  return {
    ...shared,
    kind: "title",
    mediaType: row.media_type,
    tmdbId: row.tmdb_id ?? 0,
    season: row.season,
    episode: row.episode,
  };
}

/** The row fields that describe *what* a room is about, for insert and update alike. */
function subjectColumns(subject: PartySubject): Record<string, unknown> {
  if (isFixtureSubject(subject)) {
    return {
      media_type: "match",
      tmdb_id: null,
      season: null,
      episode: null,
      fixture_id: subject.fixtureId,
      competition_code: subject.competitionCode,
      title: subject.title,
      poster_path: subject.posterPath ?? null,
    };
  }
  // The two football columns are deliberately absent rather than sent as null.
  // A room about a film has nothing to say about a fixture, and naming a column
  // is what makes a statement depend on it: PostgREST rejects the whole insert
  // with 42703 when the column is not there, so writing `fixture_id: null` here
  // made every ordinary room — film, series and anime alike — fail on any
  // deployment that had not yet run supabase/watch-party-sports.sql. Football
  // may require its own migration; Watch Together must not be taken down by it.
  return {
    media_type: subject.mediaType,
    tmdb_id: subject.tmdbId,
    season: subject.season ?? null,
    episode: subject.episode ?? null,
    title: subject.title,
    poster_path: subject.posterPath ?? null,
  };
}

/** The rooms /together shows: public, and bumped inside the live window. */
export async function listLiveRooms(): Promise<PartyRoom[]> {
  const since = new Date(Date.now() - LIVE_WINDOW_MS).toISOString();
  const { data, error } = await partyClient()
    .from(TABLE)
    .select("*")
    .eq("is_public", true)
    .gte("last_active_at", since)
    .order("last_active_at", { ascending: false })
    .limit(50);

  if (error) throw error;
  return (data as RoomRow[]).map(toRoom);
}

export async function getRoom(id: string): Promise<PartyRoom | null> {
  const { data, error } = await partyClient().from(TABLE).select("*").eq("id", id).maybeSingle();
  if (error) throw error;
  return data ? toRoom(data as RoomRow) : null;
}

export async function openRoom(args: {
  id: string;
  hostName: string;
  isPublic: boolean;
  media: PartySubject;
}): Promise<PartyRoom> {
  const { data, error } = await partyClient()
    .from(TABLE)
    .insert({
      id: args.id,
      host_name: args.hostName,
      is_public: args.isPublic,
      ...subjectColumns(args.media),
    })
    .select()
    .single();

  if (error) throw error;
  return toRoom(data as RoomRow);
}

/**
 * The host's heartbeat: keeps the room listed, and carries the episode with it.
 *
 * Episode and title go along because the host can move the room mid-party, and
 * a listing that still advertises the episode they started on sends people to
 * the wrong place. Failures are swallowed by the caller — a missed bump costs
 * the room nothing until four of them in a row.
 */
export async function touchRoom(id: string, media?: PartySubject): Promise<void> {
  const patch: Record<string, unknown> = { last_active_at: new Date().toISOString() };
  if (media) Object.assign(patch, subjectColumns(media));
  const { error } = await partyClient().from(TABLE).update(patch).eq("id", id);
  if (error) throw error;
}

/**
 * The watch URL a room points at — what a listing card links to and what a guest
 * follows.
 *
 * Two shapes, because the two sections are two routes: a title is
 * `/watch/[type]/[id]` with the episode in the query string, and a match is
 * `/sports/[competition]/[fixture]`. Both carry `?party=` so that arriving by
 * the link is the same thing as joining.
 */
export function roomWatchHref(room: PartyRoom): string {
  if (room.kind === "match") {
    // A room written before the competition code was stored, or by hand, still
    // has to lead somewhere; "football" is a placeholder segment the fixture
    // page ignores, since the fixture id alone identifies the match.
    const code = room.competitionCode || "football";
    return `/sports/${encodeURIComponent(code)}/${room.fixtureId}?party=${room.id}`;
  }

  const params = new URLSearchParams();
  if (room.season != null) params.set("season", String(room.season));
  if (room.episode != null) params.set("episode", String(room.episode));
  params.set("party", room.id);
  return `/watch/${room.mediaType}/${room.tmdbId}?${params.toString()}`;
}
