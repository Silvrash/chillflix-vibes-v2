"use client";

import { partyClient } from "./client";
import type { PartyMedia, PartyRoom } from "./types";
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

interface RoomRow {
  id: string;
  host_name: string;
  media_type: MediaType;
  tmdb_id: number;
  season: number | null;
  episode: number | null;
  title: string;
  poster_path: string | null;
  is_public: boolean;
  created_at: string;
  last_active_at: string;
}

function toRoom(row: RoomRow): PartyRoom {
  return {
    id: row.id,
    hostName: row.host_name,
    mediaType: row.media_type,
    tmdbId: row.tmdb_id,
    season: row.season,
    episode: row.episode,
    title: row.title,
    posterPath: row.poster_path,
    isPublic: row.is_public,
    createdAt: row.created_at,
    lastActiveAt: row.last_active_at,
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

export async function openRoom(args: { id: string; hostName: string; isPublic: boolean; media: PartyMedia }): Promise<PartyRoom> {
  const { data, error } = await partyClient()
    .from(TABLE)
    .insert({
      id: args.id,
      host_name: args.hostName,
      is_public: args.isPublic,
      media_type: args.media.mediaType,
      tmdb_id: args.media.tmdbId,
      season: args.media.season ?? null,
      episode: args.media.episode ?? null,
      title: args.media.title,
      poster_path: args.media.posterPath ?? null,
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
export async function touchRoom(id: string, media?: PartyMedia): Promise<void> {
  const patch: Record<string, unknown> = { last_active_at: new Date().toISOString() };
  if (media) {
    patch.media_type = media.mediaType;
    patch.tmdb_id = media.tmdbId;
    patch.season = media.season ?? null;
    patch.episode = media.episode ?? null;
    patch.title = media.title;
    patch.poster_path = media.posterPath ?? null;
  }
  const { error } = await partyClient().from(TABLE).update(patch).eq("id", id);
  if (error) throw error;
}

/** The watch URL a room points at — what a listing card links to and what a guest follows. */
export function roomWatchHref(room: Pick<PartyRoom, "id" | "mediaType" | "tmdbId" | "season" | "episode">): string {
  const params = new URLSearchParams();
  if (room.season != null) params.set("season", String(room.season));
  if (room.episode != null) params.set("episode", String(room.episode));
  params.set("party", room.id);
  return `/watch/${room.mediaType}/${room.tmdbId}?${params.toString()}`;
}
