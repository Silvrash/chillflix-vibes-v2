"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { partyClient } from "./client";
import { usePartyIdentity } from "./identity";
import type { PlayerLink } from "./player-link";
import { touchRoom } from "./rooms";
import {
  isFixtureSubject,
  type ChatMessage,
  type HostState,
  type PartyMedia,
  type PartyMember,
  type PartySubject,
} from "./types";

/** How far out of step before a guest is pulled back. Below this, leave it alone. */
const DRIFT_LIMIT_S = 2.5;
/** After a correction, time for the player to buffer before it is judged again. */
const SEEK_COOLDOWN_MS = 5000;
/** How often a guest compares itself to the host. */
const SYNC_INTERVAL_MS = 2000;
/** The host's idle heartbeat. Everything interesting is sent on the event instead. */
const HOST_HEARTBEAT_MS = 15000;
/** How often the host's own player is checked for a pause or a jump worth telling the room at once. */
const HOST_WATCH_MS = 1000;
/** How far from where it should be the host's position has to land to count as a jump and not as a late report. */
const HOST_JUMP_S = 3;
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
  | "live" // A live broadcast: there is no position, and that is not a fault.
  | "host"; // You are the one everyone else is following.

export interface WatchPartyOptions {
  roomId: string | null;
  isHost: boolean;
  /** What this tab is playing, so the host can tell the room and a guest can be checked against it. */
  media: PartySubject;
  player: PlayerLink;
  /**
   * Called when the host moves to another episode and this guest should follow.
   *
   * Titles only, and typed that way rather than over the whole union: a match
   * is one continuous thing with no next episode, so a fixture room has nowhere
   * to be followed to. The hook simply never calls this with one.
   */
  onFollow?: (media: PartyMedia) => void;
  /**
   * This room is watching a live broadcast, so there is nothing to synchronise.
   *
   * Everything about the sync protocol assumes a recording: a position both
   * sides can name, and a seek that moves one of them to the other's. A live
   * feed has neither. Each viewer's player is at "now" minus whatever its own
   * buffer happens to be — commonly five to forty seconds, and different for
   * everyone — and the number a player reports is a position inside its own
   * stream timeline, not a point in the match. Comparing two of them produces a
   * difference that means nothing, and seeking to one would move a viewer to a
   * moment that does not exist in their stream.
   *
   * So live mode does not feed the loop nulls and let the panel call it a fault
   * — that is what `host-silent` would do, and a host with no position is a real
   * fault on a recording. It switches the loop off and says plainly that
   * positions do not apply. What is left is presence and chat, which is most of
   * what watching together is, plus the one lever that does exist: holding chat
   * back so that whoever is ahead cannot spoil it. See `chatDelay`.
   */
  live?: boolean;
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
  /**
   * How long incoming chat is held before this viewer sees it, in seconds.
   *
   * The answer to buffer skew on a live feed, and the only honest one. Viewers
   * cannot be moved level — no provider lets this page seek a live stream, and
   * none of them accept a pause either — so the room cannot hold a person back.
   * It can hold what they *say*, which is where the harm actually lands: being
   * thirty seconds behind someone is fine until they type "GOAL" and the match
   * is spoiled before the ball is struck on your screen.
   *
   * Set by each viewer rather than by the host, because only the person reading
   * it can see whether chat is running ahead of their own picture. Zero by
   * default: most of the value is in the option existing for the person who
   * needs it, not in imposing a delay on a room that is in step.
   */
  chatDelay: number;
  setChatDelay: (seconds: number) => void;
  /** How many messages are waiting out their delay, so the panel can say so. */
  heldMessages: number;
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
export function useWatchParty({ roomId, isHost, media, player, onFollow, live = false }: WatchPartyOptions): WatchParty {
  const { id: myId, name, rename } = usePartyIdentity();

  const [ready, setReady] = useState(false);
  const [members, setMembers] = useState<PartyMember[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [chatDelay, setChatDelayState] = useState(0);
  const [heldMessages, setHeldMessages] = useState(0);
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
  /**
   * Chat that has arrived but is waiting out this viewer's delay.
   *
   * A ref rather than state because the channel callback that fills it is
   * installed once and must not be rebuilt every time the delay changes —
   * rebuilding the subscription is what drops everyone's scrollback.
   */
  const heldChat = useRef<Array<{ message: ChatMessage; releaseAt: number }>>([]);
  const chatDelayRef = useRef(0);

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

  /**
   * Whether two subjects are the same thing to watch.
   *
   * Arms never match across the divide: a match is not an episode, so a room
   * that somehow carried both would be told they differ and the guest would be
   * sent to follow the host, which is the right answer for a mismatch that
   * should not happen.
   */
  const sameSubject = (a: PartySubject, b: PartySubject) => {
    if (isFixtureSubject(a) || isFixtureSubject(b)) {
      return isFixtureSubject(a) && isFixtureSubject(b) && a.fixtureId === b.fixtureId;
    }
    return (
      a.mediaType === b.mediaType &&
      a.tmdbId === b.tmdbId &&
      (a.season ?? null) === (b.season ?? null) &&
      (a.episode ?? null) === (b.episode ?? null)
    );
  };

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
        // Never for a fixture — there is no other episode of a football match to
        // be moved to, so a mismatch there means the two tabs are on different
        // matches entirely, which following cannot repair.
        if (state.media && !sameSubject(state.media, mediaRef.current) && !isFixtureSubject(state.media)) {
          followRef.current?.(state.media);
        }
      })
      .on("broadcast", { event: "chat" }, ({ payload }) => {
        const message = payload as ChatMessage;
        // Held only when this viewer asked for a delay. The common case is no
        // delay at all, and routing those through the buffer would put every
        // line a second behind for no reason.
        const delay = chatDelayRef.current;
        if (delay <= 0) {
          setMessages((prev) => [...prev, message].slice(-CHAT_LIMIT));
          return;
        }
        heldChat.current.push({ message, releaseAt: Date.now() + delay * 1000 });
        setHeldMessages(heldChat.current.length);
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

  // This hook belongs to the page and outlives the room, so what one room left
  // behind is cleared before the next. Apart from the channel's own cleanup,
  // which also runs when a rebuild has to keep the chat.
  useEffect(() => {
    return () => {
      heldChat.current = [];
      knownMembers.current = new Set();
      setHeldMessages(0);
      setMessages([]);
      setMembers([]);
    };
  }, [roomId]);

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

  /* ---- the chat hold ----------------------------------------------------- */

  /**
   * Releases held chat once its delay has run out.
   *
   * A second's granularity, because the delay this implements is measured in
   * tens of seconds and nobody can tell a message that is 31 seconds late from
   * one that is 30. The interval only exists while something is actually being
   * held, so a room with no delay set pays nothing for the feature.
   */
  useEffect(() => {
    if (chatDelay <= 0) return;
    const drain = () => {
      const now = Date.now();
      const due = heldChat.current.filter((entry) => entry.releaseAt <= now);
      if (!due.length) return;
      heldChat.current = heldChat.current.filter((entry) => entry.releaseAt > now);
      setHeldMessages(heldChat.current.length);
      setMessages((prev) => [...prev, ...due.map((entry) => entry.message)].slice(-CHAT_LIMIT));
    };
    const timer = window.setInterval(drain, 1000);
    return () => window.clearInterval(timer);
  }, [chatDelay]);

  /**
   * Changing the delay, and what happens to what is already waiting.
   *
   * Lowering it releases everything that the new delay has already covered,
   * rather than leaving messages stranded behind a rule that no longer applies —
   * including turning it off entirely, which has to flush the buffer or those
   * lines would never appear at all. Raising it leaves the existing queue alone:
   * those messages were timed against the delay in force when they arrived, and
   * pushing them further out would re-delay a line the viewer was about to see.
   */
  const setChatDelay = useCallback((seconds: number) => {
    const next = Math.max(0, Math.min(120, Math.round(seconds)));
    chatDelayRef.current = next;
    setChatDelayState(next);

    if (next > 0) return;
    const waiting = heldChat.current;
    heldChat.current = [];
    setHeldMessages(0);
    if (waiting.length) setMessages((prev) => [...prev, ...waiting.map((entry) => entry.message)].slice(-CHAT_LIMIT));
  }, []);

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
   * The host pausing, starting again or jumping is news as well. Without this a
   * guest plays on from the old position until the next beat and is then pulled
   * back to it.
   *
   * A jump is judged only when the reported position changes, against where the
   * last report would have run to by now: players report every few seconds, and
   * the silence in between is not a pause.
   */
  useEffect(() => {
    if (!ready || !isHost || live) return;
    let wasPlaying = playerRef.current.isPlaying();
    let last: { position: number; at: number } | null = null;

    const watch = () => {
      const isPlaying = playerRef.current.isPlaying();
      const position = playerRef.current.getPosition();
      const now = Date.now();
      let news = isPlaying !== wasPlaying;
      wasPlaying = isPlaying;
      if (position !== null && position !== last?.position) {
        if (last && Math.abs(position - last.position - (now - last.at) / 1000) > HOST_JUMP_S) news = true;
        last = { position, at: now };
      }
      if (news) sendHostState();
    };

    const timer = window.setInterval(watch, HOST_WATCH_MS);
    return () => window.clearInterval(timer);
  }, [ready, isHost, live, sendHostState]);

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
    // Nothing to compare on a live feed. Not "compare and find zero" — the
    // numbers two live players report are positions in their own stream
    // timelines and are not the same quantity, so a difference between them is
    // not a drift. The loop is off, and `drift` and `hostPosition` stay null so
    // that nothing downstream can render a figure that does not mean anything.
    if (live) return;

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
  }, [ready, isHost, live, expectedPosition]);

  /* ---- what the panel renders -------------------------------------------- */

  /**
   * Asked for by a person, so it may cost a reload — which is the only way to
   * move vidlink, and therefore the only way a film or series room has of
   * catching anyone up. The automatic loop above deliberately does not come
   * here: it only ever uses the cheap move.
   */
  const resync = useCallback(() => {
    // Unreachable in live mode — the panel does not render the control — and
    // guarded anyway, because a seek on a live stream is the one action here
    // that could make a working picture worse.
    if (live) return;
    const expected = expectedPosition();
    if (expected === null) return;
    const moved = playerRef.current.seek(expected) || playerRef.current.jump(expected);
    if (!moved) return;
    lastSeekAt.current = Date.now();
    setCatchingUp(true);
  }, [live, expectedPosition]);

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
    // Asked before "have they pressed play", because on a live feed that
    // question often has no answer. The embed is whatever the deployment's owner
    // configured, and a provider that posts no events at all is indistinguishable
    // from one nobody has started — on a recording that ambiguity resolves itself
    // the moment somebody presses play, but here it would leave every viewer of
    // every match reading "Press play to join in" for the whole ninety minutes.
    //
    // So: where the player has never said anything, there is no evidence either
    // way and the room does not accuse the viewer of not watching. Where it has
    // reported at least once, `playing` means something and the honest answer is
    // the same as anywhere else.
    if (live) return reporting && !playing ? "waiting-for-play" : "live";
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
  }, [ready, isHost, playing, live, reporting, hostClock, player.canSteer, catchingUp]);

  return {
    ready,
    state,
    members,
    messages,
    drift,
    hostPosition,
    reporting,
    me: { id: myId, name },
    rename,
    say,
    resync,
    chatDelay,
    setChatDelay,
    heldMessages,
  };
}
