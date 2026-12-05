"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { partyClient } from "./client";
import { usePartyIdentity } from "./identity";
import type { PlayerLink } from "./player-link";
import { touchRoom } from "./rooms";
import type { ChatMessage, HostState, PartyMedia, PartyMember } from "./types";

/** How far out of step before a guest is pulled back. Below this, leave it alone. */
const DRIFT_LIMIT_S = 2.5;
/** After a correction, time for the player to buffer before it is judged again. */
const SEEK_COOLDOWN_MS = 5000;
/** How often a guest compares itself to the host. */
const SYNC_INTERVAL_MS = 2000;
/** The host's idle heartbeat. Everything interesting is sent on the event instead. */
const HOST_HEARTBEAT_MS = 15000;
/** How often the host bumps the row so the room stays listed on /together. */
const ROOM_TOUCH_MS = 30000;
/** Enough chat to scroll back through, not enough to grow without bound. */
const CHAT_LIMIT = 100;

export type SyncState =
  | "connecting"
  | "waiting-for-play" // Everything is ready; this viewer has not pressed play.
  | "synced"
  | "catching-up" // A correction was just sent; the player is seeking.
  | "unsteerable" // This provider ignores seek — the guest must scrub by hand.
  | "host-silent" // The host's provider reports no position, so there is nothing to follow.
  | "host"; // You are the one everyone else is following.

export interface WatchPartyOptions {
  roomId: string | null;
  isHost: boolean;
  /** What this tab is playing, so the host can tell the room and a guest can be checked against it. */
  media: PartyMedia;
  player: PlayerLink;
  /** Called when the host moves to another episode and this guest should follow. */
  onFollow?: (media: PartyMedia) => void;
}

export interface WatchParty {
  ready: boolean;
  state: SyncState;
  members: PartyMember[];
  messages: ChatMessage[];
  /** How far behind (negative) or ahead (positive) of the host this viewer is. */
  drift: number | null;
  /**
   * Where the host is now, in seconds — the host's last word plus the time
   * since it landed. Null until they report one. Exposed because on a player
   * that ignores seek this number *is* the feature: it is what a viewer scrubs
   * to by hand.
   */
  hostPosition: number | null;
  /**
   * Whether this viewer's own player has ever said where it is. False on a
   * provider that posts nothing — which, for a host, means the room has no
   * clock and the panel has to say so.
   */
  reporting: boolean;
  me: { id: string | null; name: string };
  rename: (name: string) => void;
  say: (body: string) => void;
  /** Pull myself to the host's position now, for the button that offers it. */
  resync: () => void;
}

/**
 * A watch party, over one Supabase Realtime channel.
 *
 * The protocol is shaped by what the players allow (see ./player-link.ts): a
 * guest's position can be read and set, but playback cannot be started. So the
 * host is a clock the room follows, and following means seeking — never
 * playing. A guest who has not pressed play is simply not yet participating,
 * and the panel says so rather than pretending.
 *
 * The clocks are the subtle part. Two machines disagree about what time it is
 * by an unknown amount, so the host's `sentAt` is never subtracted from the
 * guest's `Date.now()`. Instead each guest notes when the message *arrived* by
 * its own clock and measures elapsed time from there: the only error left is
 * one network hop, tens of milliseconds, against a tolerance of two and a half
 * seconds. That is why there is no clock-offset handshake here — the problem is
 * avoided rather than estimated.
 *
 * Nothing is persisted. Position, chat and presence live for as long as the
 * channel does; the database row exists only so the room can be found.
 */
export function useWatchParty({ roomId, isHost, media, player, onFollow }: WatchPartyOptions): WatchParty {
  const { id: myId, name, rename } = usePartyIdentity();

  const [ready, setReady] = useState(false);
  const [members, setMembers] = useState<PartyMember[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [drift, setDrift] = useState<number | null>(null);
  const [hostPosition, setHostPosition] = useState<number | null>(null);
  const [catchingUp, setCatchingUp] = useState(false);
  // Whether this viewer's own player is running. Kept as state, not read from
  // the player on demand, because what the panel shows has to change when it
  // changes — and the player reports through a ref that no render watches.
  const [playing, setPlaying] = useState(false);
  // Separate from `playing`, which lapses after a few seconds of silence:
  // "has never said anything" and "is paused" are different problems with
  // different things to tell the viewer. Mirrored from the player rather than
  // latched here, so that switching source mid-room asks the question again —
  // the latch that matters already lives in the link, and it is reset there
  // when the frame changes.
  const [reporting, setReporting] = useState(false);
  // Guest-side: whether the host's broadcasts carry a position at all.
  const [hostClock, setHostClock] = useState(true);

  const channelRef = useRef<RealtimeChannel | null>(null);
  // The host's last word, stamped with *our* arrival time — see the note above.
  const hostAt = useRef<{ position: number | null; paused: boolean; receivedAt: number } | null>(null);
  const lastSeekAt = useRef(0);
  /** Who the host has already greeted, so only genuine arrivals get an answer. */
  const knownMembers = useRef<Set<string>>(new Set());

  // Read inside intervals and channel callbacks that must not be torn down and
  // rebuilt every time the episode or the player changes.
  const mediaRef = useRef(media);
  const playerRef = useRef(player);
  const followRef = useRef(onFollow);
  const nameRef = useRef(name);
  useEffect(() => {
    mediaRef.current = media;
    playerRef.current = player;
    followRef.current = onFollow;
    nameRef.current = name;
  });

  const sameEpisode = (a: PartyMedia, b: PartyMedia) =>
    a.mediaType === b.mediaType &&
    a.tmdbId === b.tmdbId &&
    (a.season ?? null) === (b.season ?? null) &&
    (a.episode ?? null) === (b.episode ?? null);

  /* ---- the channel ------------------------------------------------------ */

  useEffect(() => {
    if (!roomId || !myId) return;

    const channel = partyClient().channel(`party:${roomId}`, {
      config: {
        // We never need our own messages back; the host already knows its state
        // and echoing chat would double every line we send.
        broadcast: { self: false },
        presence: { key: myId },
      },
    });
    channelRef.current = channel;

    channel
      .on("presence", { event: "sync" }, () => {
        const raw = channel.presenceState<{ name: string; isHost: boolean; playing: boolean }>();
        const next: PartyMember[] = Object.entries(raw).map(([id, entries]) => {
          const latest = entries[entries.length - 1];
          return { id, name: latest?.name ?? "Someone", isHost: Boolean(latest?.isHost), playing: Boolean(latest?.playing) };
        });
        // Host first, then alphabetical: a stable order, so the list does not
        // reshuffle itself every time somebody's heartbeat lands.
        next.sort((a, b) => Number(b.isHost) - Number(a.isHost) || a.name.localeCompare(b.name));
        setMembers(next);
      })
      .on("broadcast", { event: "host" }, ({ payload }) => {
        const state = payload as HostState;
        hostAt.current = { position: state.position, paused: state.paused, receivedAt: Date.now() };
        // The host changed episode: leave the sync alone and let the page move.
        if (state.media && !sameEpisode(state.media, mediaRef.current)) followRef.current?.(state.media);
      })
      .on("broadcast", { event: "chat" }, ({ payload }) => {
        setMessages((prev) => [...prev, payload as ChatMessage].slice(-CHAT_LIMIT));
      })
      .subscribe((status) => {
        if (status !== "SUBSCRIBED") return;
        setReady(true);
        void channel.track({ name: nameRef.current, isHost, playing: false });
      });

    return () => {
      setReady(false);
      hostAt.current = null;
      channelRef.current = null;
      void partyClient().removeChannel(channel);
    };
    // `isHost` and the room are what define the channel. Name changes and
    // episode moves are pushed through `track` and `broadcast` below instead of
    // rebuilding it, which would drop everyone's chat scrollback.
  }, [roomId, myId, isHost]);

  /* ---- presence upkeep --------------------------------------------------- */

  // Whether this viewer has actually started watching is the single most useful
  // thing to show in a room where playback cannot be started for anyone, so it
  // is pushed into presence rather than inferred.
  useEffect(() => {
    if (!ready) return;
    let wasPlaying: boolean | null = null;
    const tick = () => {
      setReporting(playerRef.current.hasReported());
      const next = playerRef.current.isPlaying();
      if (next === wasPlaying) return;
      wasPlaying = next;
      setPlaying(next);
      void channelRef.current?.track({ name: nameRef.current, isHost, playing: next });
    };
    const timer = window.setInterval(tick, 2000);
    tick();
    return () => window.clearInterval(timer);
  }, [ready, isHost]);

  useEffect(() => {
    if (!ready) return;
    void channelRef.current?.track({ name, isHost, playing: playerRef.current.isPlaying() });
  }, [name, ready, isHost]);

  /* ---- the host: broadcast, and keep the room listed --------------------- */

  /**
   * Sent even when there is no position to send.
   *
   * It used to bail on a null, which looked thrifty and meant a host whose
   * provider reports nothing said nothing at all — leaving every guest unable
   * to tell that host from one who had simply not arrived yet, and leaving the
   * "host has no clock" warning unreachable, because it is a null position
   * that triggers it and no message ever carried one.
   */
  const sendHostState = useCallback(() => {
    const state: HostState = {
      position: playerRef.current.getPosition(),
      paused: !playerRef.current.isPlaying(),
      sentAt: Date.now(),
      media: mediaRef.current,
    };
    void channelRef.current?.send({ type: "broadcast", event: "host", payload: state });
  }, []);

  useEffect(() => {
    if (!ready || !isHost) return;

    const send = sendHostState;

    // A heartbeat rather than a stream. At two seconds this would be ~700
    // messages an episode per room; at fifteen it is fifty, and a guest's own
    // clock covers the gaps between them. That is the difference between the
    // free plan's two million messages a month being a limit and being
    // irrelevant.
    send();
    const beat = window.setInterval(send, HOST_HEARTBEAT_MS);
    return () => window.clearInterval(beat);
  }, [ready, isHost, sendHostState]);

  // A move to another episode is news, so it goes out at once instead of
  // waiting up to fifteen seconds for the next beat.
  useEffect(() => {
    if (!ready || !isHost) return;
    sendHostState();
  }, [ready, isHost, media, sendHostState]);

  /**
   * Somebody new is here, so say where we are.
   *
   * Without this a guest learns nothing until the host's next heartbeat — up
   * to fifteen seconds of a panel with no position in it, which reads as the
   * room being broken at the exact moment someone is deciding whether it
   * works. Only on arrivals: presence also fires when a member's own state
   * changes, and answering all of those would turn the heartbeat back into a
   * stream.
   */
  useEffect(() => {
    if (!ready || !isHost) return;
    const known = knownMembers.current;
    const arrived = members.some((member) => member.id !== myId && !known.has(member.id));
    knownMembers.current = new Set(members.map((member) => member.id));
    if (arrived) sendHostState();
  }, [ready, isHost, members, myId, sendHostState]);

  useEffect(() => {
    if (!isHost || !roomId) return;
    const bump = () => {
      // Swallowed: a failed bump costs nothing until four in a row, and there is
      // nothing useful to tell the viewer about it.
      void touchRoom(roomId, mediaRef.current).catch(() => {});
    };
    bump();
    const timer = window.setInterval(bump, ROOM_TOUCH_MS);
    return () => window.clearInterval(timer);
  }, [isHost, roomId, media]);

  /* ---- the guest: stay with the host ------------------------------------- */

  const expectedPosition = useCallback((): number | null => {
    const host = hostAt.current;
    if (!host || host.position === null) return null;
    if (host.paused) return host.position;
    return host.position + (Date.now() - host.receivedAt) / 1000;
  }, []);

  useEffect(() => {
    if (!ready || isHost) return;

    const compare = () => {
      const expected = expectedPosition();
      // A host who has spoken without ever naming a position is a host nobody
      // can follow. Told apart from one who has not spoken yet, which is just
      // the first few seconds of every room.
      setHostClock(hostAt.current === null || hostAt.current.position !== null);
      // Set before the bail-outs below: where the host is does not depend on
      // whether this viewer has pressed play, and it is the one thing worth
      // showing someone who has not.
      setHostPosition(expected);
      const mine = playerRef.current.getPosition();
      if (expected === null || mine === null || !playerRef.current.isPlaying()) {
        setDrift(null);
        return;
      }
      const off = mine - expected;
      setDrift(off);

      if (Math.abs(off) <= DRIFT_LIMIT_S) {
        setCatchingUp(false);
        return;
      }
      // Still settling from the last correction. Seeking again now would fight
      // the player's own buffering and leave it stuttering between two points.
      if (Date.now() - lastSeekAt.current < SEEK_COOLDOWN_MS) return;
      if (playerRef.current.seek(expected)) {
        lastSeekAt.current = Date.now();
        setCatchingUp(true);
      }
    };

    const timer = window.setInterval(compare, SYNC_INTERVAL_MS);
    compare();
    return () => window.clearInterval(timer);
  }, [ready, isHost, expectedPosition]);

  /* ---- what the panel renders -------------------------------------------- */

  /**
   * Asked for by a person, so it may cost a reload — which is the only way to
   * move vidlink, and therefore the only way a film or series room has of
   * catching anyone up. The automatic loop above deliberately does not come
   * here: it only ever uses the cheap move.
   */
  const resync = useCallback(() => {
    const expected = expectedPosition();
    if (expected === null) return;
    const moved = playerRef.current.seek(expected) || playerRef.current.jump(expected);
    if (!moved) return;
    lastSeekAt.current = Date.now();
    setCatchingUp(true);
  }, [expectedPosition]);

  const say = useCallback(
    (body: string) => {
      const trimmed = body.trim().slice(0, 300);
      if (!trimmed || !myId) return;
      const message: ChatMessage = { id: `${myId}:${Date.now()}`, name: nameRef.current, body: trimmed, at: Date.now() };
      // Added locally because the channel is set to not echo our own messages.
      setMessages((prev) => [...prev, message].slice(-CHAT_LIMIT));
      void channelRef.current?.send({ type: "broadcast", event: "chat", payload: message });
    },
    [myId],
  );

  const state: SyncState = useMemo(() => {
    if (!ready) return "connecting";
    if (isHost) return "host";
    if (!playing) return "waiting-for-play";
    // Asked before the steering question, because it outranks it: a player that
    // could be steered is no better off than one that cannot when there is
    // nothing to steer it towards.
    if (!hostClock) return "host-silent";
    // A player that can only be moved by reloading is not kept in step by
    // itself, so it says so — the difference is that here the button works.
    if (!player.canSteer) return "unsteerable";
    if (catchingUp) return "catching-up";
    return "synced";
  }, [ready, isHost, playing, hostClock, player.canSteer, catchingUp]);

  return { ready, state, members, messages, drift, hostPosition, reporting, me: { id: myId, name }, rename, say, resync };
}
