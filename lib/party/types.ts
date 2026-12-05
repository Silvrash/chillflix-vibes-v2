import type { MediaType } from "@/lib/tmdb/queries";

/** What is being watched: enough to rebuild the watch URL and draw a card for it. */
export interface PartyMedia {
  mediaType: MediaType;
  tmdbId: number;
  season?: number | null;
  episode?: number | null;
  title: string;
  posterPath?: string | null;
}

/** A room as the listing on /together knows it — one row of `watch_rooms`. */
export interface PartyRoom extends PartyMedia {
  id: string;
  hostName: string;
  isPublic: boolean;
  createdAt: string;
  lastActiveAt: string;
}

/**
 * The host's playback state, as broadcast.
 *
 * `position` is where the host was at the instant they sent this, and
 * `sentAt` is the host's own clock at that instant — which is useless for
 * arithmetic, because the two machines' clocks disagree by an unknown amount.
 * Guests therefore measure elapsed time from when the message *arrived* on
 * their own clock (see `useWatchParty`), and `sentAt` is kept only so the newest
 * of two messages that cross can be told from the older one.
 */
export interface HostState {
  /**
   * Null when the host's provider does not report a position at all. Sending
   * zero instead would be a lie the room cannot detect: guests would measure
   * their drift against a clock stuck at the opening titles and, on a player
   * that can be steered, obediently seek back to it.
   */
  position: number | null;
  paused: boolean;
  sentAt: number;
  /** Which episode the host is on, so a guest follows when the host moves. */
  media: PartyMedia;
}

export interface ChatMessage {
  id: string;
  name: string;
  body: string;
  at: number;
}

/** Who is in the room, from Supabase Presence. */
export interface PartyMember {
  id: string;
  name: string;
  isHost: boolean;
  /** False until their player has reported a position — i.e. until they pressed play. */
  playing: boolean;
}
