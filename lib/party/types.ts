import type { MediaType } from "@/lib/tmdb/queries";

/** What is being watched: enough to rebuild the watch URL and draw a card for it. */
export interface PartyMedia {
  /**
   * Which arm of `PartySubject` this is. Optional, and optional on purpose: a
   * title is the original and overwhelmingly common case, every existing caller
   * builds one without naming a kind, and widening the type was not worth
   * editing all of them. Absent means "title".
   */
  kind?: "title";
  mediaType: MediaType;
  tmdbId: number;
  season?: number | null;
  episode?: number | null;
  title: string;
  posterPath?: string | null;
}

/**
 * A live football match, as a room can be about one.
 *
 * A separate arm rather than a widened `PartyMedia` because none of that
 * interface's identifying fields apply: there is no TMDB id, no season and no
 * episode, and the thing that names a match is its fixture id inside a
 * competition. Forcing it into `tmdbId` would have been one fewer type and a
 * column that lies about what it holds.
 */
export interface PartyFixture {
  kind: "match";
  /** The football-data.org match id — what /sports/[competition]/[fixture] carries. */
  fixtureId: number;
  /** "PL", "CL" — kept so a room can be linked back without a second lookup. */
  competitionCode: string;
  title: string;
  posterPath?: string | null;
  /**
   * Never set for a match, and declared anyway so that the /together listing can
   * read `room.season` across both arms without narrowing first. The alternative
   * was a type guard in RoomBrowser for a field that is simply absent here.
   */
  season?: null;
  episode?: null;
}

/** Whatever a room is about: a title or a fixture. */
export type PartySubject = PartyMedia | PartyFixture;

export function isFixtureSubject(subject: PartySubject): subject is PartyFixture {
  return subject.kind === "match";
}

/** A room as the listing on /together knows it — one row of `watch_rooms`. */
export type PartyRoom = PartySubject & {
  id: string;
  hostName: string;
  isPublic: boolean;
  createdAt: string;
  lastActiveAt: string;
};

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
  /**
   * What the host is on, so a guest follows when the host moves.
   *
   * A fixture arm never moves — a match is one continuous thing and there is no
   * next episode to be carried to — so for a live room this field only ever
   * confirms that both sides are talking about the same match.
   */
  media: PartySubject;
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
