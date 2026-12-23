"use client";

import { useCallback, useEffect, useMemo, useRef } from "react";

/**
 * The one-way-and-a-half conversation this app can have with a provider's
 * player, and the reason the party protocol looks the way it does.
 *
 * The frame is cross-origin, so there is no reaching into it: `contentDocument`
 * throws and the <video> inside is unreachable. Everything here goes through
 * postMessage, and what the providers answer to was established by probing a
 * live player rather than from documentation, because none of them publish an
 * inbound API.
 *
 * What megaplay.buzz does:
 *
 *   - It reports position continuously, as `{channel:'megacloud', event:'time',
 *     time, duration}` (a JSON *string*) and `{type:'watching-log',
 *     currentTime}` (an object).
 *   - It honours `{event:'seek', time:<seconds>}`, including while paused.
 *   - It ignores `{event:'play'}` and `{event:'pause'}` entirely.
 *
 * That last line is the constraint the whole feature is built around. A party
 * can put everyone at the same timestamp but cannot start anyone's playback, so
 * there is no "host pressed play and the room followed" — each viewer presses
 * play themselves and the room syncs them once they do. Browsers block
 * programmatic playback with sound anyway, so no provider was ever going to
 * hand that over.
 *
 * Only providers proven to answer are listed as seekable. Guessing wrong is
 * worse than not syncing: a player that ignores seek leaves a guest convinced
 * they are in sync while drifting, and the panel would have no way to say so.
 *
 * `megaplay-mal` is that same player under a second id. The anime lineup offers
 * megaplay twice — once addressed by AniList id, once by MyAnimeList id —
 * because its AniList mapping is incomplete. One provider behind both, so one
 * set of capabilities: whichever id found the episode, it is the same page
 * answering the same message.
 */
const SEEKABLE_SERVERS = new Set(["zokoanime", "megaplay", "megaplay-mal"]);

/**
 * The seek message in the words each provider listens for.
 *
 * ZokoAnime takes everything on one channel, `{channel:'zokoanime', type, …}`,
 * and moved to 600 s when told to. It accepts play and pause as well, which the
 * party does not use: the room is built on each viewer pressing play.
 */
function seekMessage(serverId: string | null, time: number) {
  return serverId === "zokoanime" ? { channel: "zokoanime", type: "seek", time } : { event: "seek", time };
}

/**
 * Whether this provider answers seek, asked of an id alone.
 *
 * Exported so a page can name the player that *would* sync before anyone joins
 * a room — the warning a guest sees is useless if it names "the Main Player"
 * when the main player of the lineup they are on is this one.
 */
export function isSeekableServer(id: string | null | undefined): boolean {
  return Boolean(id && SEEKABLE_SERVERS.has(id));
}

/**
 * Providers that take a starting position in the embed URL, and so can be put
 * somewhere — but only by loading the frame again.
 *
 * vidlink documents `startAt` (vidlink.pro, API documentation), and a live
 * frame pointed at `?startAt=600` reported 600 as its first position and
 * played on from there. It is a different kind of move from the one above: it
 * costs a reload, several seconds of buffering and whatever the embed shows on
 * the way in, so it belongs to a button someone presses, never to a loop.
 *
 * Their docs also warn it "cannot replace saved progress" — vidlink restores
 * its own stored position for a title this viewer has played before. So the
 * jump can silently not happen, which is why nothing here reports success
 * until the player says where it ended up.
 */
const RELOAD_SEEK_SERVERS = new Set(["vidlink"]);

export function isReloadSeekableServer(id: string | null | undefined): boolean {
  return Boolean(id && RELOAD_SEEK_SERVERS.has(id));
}

/**
 * Providers that announce themselves, and why silence only means something here.
 *
 * A frame that cannot play what it was asked for does not say so in any way the
 * page can read. The error is rendered inside a cross-origin document, so
 * `contentDocument` throws; `onload` fires for the error page exactly as it does
 * for a player; and megaplay answers a working address, a dead one and a
 * nonsense id with the same HTTP 200 and the same 3545 bytes, so there is
 * nothing to tell apart server-side either.
 *
 * What can be seen is the opposite, and only for megaplay. Frames attributed by
 * `contentWindow`, over 22 seconds:
 *
 *   megaplay, working address   163 messages, first at 132 ms (PLAYER_READY)
 *   megaplay, dead address        0 messages
 *   vidsrc.to                     0 messages
 *   vidsrc-embed.ru               0 messages
 *   vidnest                       0 messages
 *
 * megaplay qualifies because its two outcomes are different documents: an
 * address it can serve boots a player that says so, and one it cannot serves a
 * static error page with no player on it to speak. The other three are silent
 * either way, so silence from them means nothing.
 *
 * vidlink is here too, but it answers a different question and it took two
 * wrong measurements to see it. Asked whether it has BOOTED, it is useless: a
 * Final Space episode it cannot play and a film it can both send the same 20x
 * {"type":"sr"} and ~10x MEDIA_DATA, and the MEDIA_DATA is not even about the
 * current title — both frames reported `"title":"Fight Club"`, because that
 * message is vidlink's saved watch history. Worse, both measurements that said
 * so were taken in a hidden sandboxed frame, which never plays anything.
 *
 * Asked whether it is PLAYING, it answers cleanly. In the real frame, loaded
 * fresh and left alone:
 *
 *   /tv/74387/2/4 (fails)    7 messages, all `sr`      0 timeupdate
 *   /tv/74387/1/1 (plays)   61 messages               38 timeupdate, first at 20 ms
 *
 * The signal is `PLAYER_EVENT` carrying `event: "timeupdate"` and a numeric
 * `currentTime` — a clock that is moving. vidlink serves a real player and
 * fails afterwards on the media, which the viewer sees as "Error Code: 224003";
 * the player is there, it simply never starts. So for vidlink, booting and
 * playing are different questions and only the second one is worth asking.
 *
 * That difference is why `PLAYBACK_PROVED_SERVERS` exists below: megaplay
 * announces BEFORE playback (PLAYER_READY, ~130 ms), so its silence can be read
 * the moment the frame has had time to load, while vidlink only speaks as a
 * CONSEQUENCE of playback, so its silence means nothing until something has
 * actually tried to play.
 *
 * ZokoAnime behaves like megaplay: `{channel:'zokoanime', type:'ready'}` on
 * boot for an episode it has, and nothing at all for one it does not.
 *
 * Silence from a provider on this list is evidence; everything else is not
 * judged at all. No provider is ever hidden or demoted for failing to speak.
 */
const ANNOUNCING_SERVERS = new Set(["zokoanime", "megaplay", "megaplay-mal", "vidlink"]);

/**
 * Of those, the ones whose only proof of life is a moving clock.
 *
 * A browser that blocks autoplay keeps one of these silent while it is in
 * perfect health, so its silence may only be read once playback has been
 * attempted — see the interaction gate in `useLivePlayerFallback`. Reading it
 * any earlier would move viewers off working players, which is a worse bug than
 * the one this is for.
 */
const PLAYBACK_PROVED_SERVERS = new Set(["vidlink"]);

/**
 * And the ones that can be checked in a hidden probe frame.
 *
 * The same split, from the other side: a probe is sandboxed, off-screen and
 * denied autoplay, so it can only ever observe a provider that speaks on boot.
 * Probing vidlink would produce silence every time and prove nothing at all,
 * and ZokoAnime refuses to run in a sandboxed frame.
 */
const PROBEABLE_SERVERS = new Set(["megaplay", "megaplay-mal"]);

export function isAnnouncingServer(id: string | null | undefined): boolean {
  return Boolean(id && ANNOUNCING_SERVERS.has(id));
}

/** Whether this provider proves itself only by playing, not by loading. */
export function provesByPlayback(id: string | null | undefined): boolean {
  return Boolean(id && PLAYBACK_PROVED_SERVERS.has(id));
}

/** Whether this provider can be verified in a hidden, sandboxed probe frame. */
export function isProbeableServer(id: string | null | undefined): boolean {
  return Boolean(id && PROBEABLE_SERVERS.has(id));
}

/** Past this, a player that was reporting is treated as stopped rather than slow. */
const SILENCE_MS = 4000;

function readPosition(raw: unknown): number | null {
  let data = raw;
  if (typeof data === "string") {
    try {
      data = JSON.parse(data);
    } catch {
      return null;
    }
  }
  if (!data || typeof data !== "object") return null;
  const d = data as Record<string, unknown>;

  // megaplay's own clock, the one that ticks several times a second.
  if (d.event === "time" && typeof d.time === "number") return d.time;
  // The same number under its progress-saving message, which also fires on seek.
  if (d.type === "watching-log" && typeof d.currentTime === "number") return d.currentTime;
  // vidlink's shape, kept so position can still be *read* there even though it
  // cannot be steered — the panel uses it to tell a guest how far off they are.
  const inner = d.data as Record<string, unknown> | undefined;
  if (d.type === "PLAYER_EVENT" && inner && typeof inner.currentTime === "number") return inner.currentTime;

  return null;
}

export interface PlayerLink {
  /** Where the player is now, or null if it has never reported. */
  getPosition: () => number | null;
  /** True while the player is actively reporting — in practice, while it is playing. */
  isPlaying: () => boolean;
  /** Moves the player. Returns false when this provider cannot be steered. */
  seek: (to: number) => boolean;
  /**
   * Moves the player the expensive way, by loading the embed again at `to`.
   * Returns false where the provider has no such parameter. Never called by
   * the drift loop — a reload every few seconds is not synchronisation, it is
   * a stutter with a progress bar.
   */
  jump: (to: number) => boolean;
  /** Whether `jump` can do anything — a reload away, not a message away. */
  canJump: boolean;
  /** Whether this provider answers seek at all — what the UI warns about. */
  canSteer: boolean;
  /**
   * Whether this player has ever said where it is.
   *
   * Observed, not declared: a provider that posts nothing is indistinguishable
   * from one nobody has pressed play on until it speaks once. It is the
   * difference between a host the room can follow and a host who is a clock
   * with no hands, so the panel says which it is rather than leaving a guest to
   * read "press play" forever.
   */
  hasReported: () => boolean;
}

/**
 * Watches one provider frame and offers the two operations a party needs.
 *
 * Position is kept in refs, not state: the player reports several times a
 * second and a party has no reason to re-render at that rate. The sync loop
 * reads it on its own schedule, and the panel polls once a second for display.
 */
export function usePlayerLink(
  frame: HTMLIFrameElement | null,
  serverId: string | null,
  /**
   * Reloads the embed at a given second. Owned by whoever builds the src —
   * this hook has the frame but not the URL, and guessing one from the other
   * would mean rebuilding a provider's query string from the outside.
   */
  reloadAt?: (seconds: number) => void,
): PlayerLink {
  const position = useRef<number | null>(null);
  const lastReport = useRef(0);
  // Captured from the message itself rather than read off the element, so a
  // provider that hands its player to a nested frame is still addressable.
  const replyTo = useRef<MessageEventSource | null>(null);

  const canSteer = isSeekableServer(serverId);
  const canJump = Boolean(reloadAt) && isReloadSeekableServer(serverId);

  useEffect(() => {
    position.current = null;
    lastReport.current = 0;
    replyTo.current = null;
  }, [frame, serverId]);

  useEffect(() => {
    if (!frame) return;
    const onMessage = (event: MessageEvent) => {
      // Any frame on the page can post here; only the one playing is relevant.
      if (event.source !== frame.contentWindow) return;
      const next = readPosition(event.data);
      if (next === null) return;
      position.current = next;
      lastReport.current = Date.now();
      replyTo.current = event.source;
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [frame]);

  const seek = useCallback(
    (to: number) => {
      const target = replyTo.current ?? frame?.contentWindow;
      if (!canSteer || !target || !Number.isFinite(to) || to < 0) return false;
      // Posted to "*" rather than the provider's origin: the embed redirects
      // between hosts of its own, so pinning the origin means the one message
      // that matters is the one silently dropped. Nothing secret is being sent.
      (target as Window).postMessage(seekMessage(serverId, Math.round(to)), "*");
      // Assumed rather than awaited. The player confirms by reporting the new
      // position a moment later; until then this keeps the sync loop from
      // firing the same correction again on its next pass.
      position.current = to;
      lastReport.current = Date.now();
      return true;
    },
    [canSteer, frame, serverId],
  );

  const jump = useCallback(
    (to: number) => {
      if (!canJump || !reloadAt || !Number.isFinite(to) || to < 0) return false;
      reloadAt(to);
      // Deliberately not assumed, unlike `seek` above: this one reloads, the
      // position resets to nothing while the frame boots, and the provider may
      // land somewhere else entirely if it has progress saved for this title.
      // Whatever it reports when it comes back is the truth.
      return true;
    },
    [canJump, reloadAt],
  );

  return useMemo<PlayerLink>(
    () => ({
      getPosition: () => position.current,
      isPlaying: () => lastReport.current > 0 && Date.now() - lastReport.current < SILENCE_MS,
      hasReported: () => lastReport.current > 0,
      seek,
      canSteer,
      jump,
      canJump,
    }),
    [seek, canSteer, jump, canJump],
  );
}
