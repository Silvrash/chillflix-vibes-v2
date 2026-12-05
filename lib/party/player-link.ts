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
 */
const SEEKABLE_SERVERS = new Set(["megaplay"]);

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
export function usePlayerLink(frame: HTMLIFrameElement | null, serverId: string | null): PlayerLink {
  const position = useRef<number | null>(null);
  const lastReport = useRef(0);
  // Captured from the message itself rather than read off the element, so a
  // provider that hands its player to a nested frame is still addressable.
  const replyTo = useRef<MessageEventSource | null>(null);

  const canSteer = isSeekableServer(serverId);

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
      (target as Window).postMessage({ event: "seek", time: Math.round(to) }, "*");
      // Assumed rather than awaited. The player confirms by reporting the new
      // position a moment later; until then this keeps the sync loop from
      // firing the same correction again on its next pass.
      position.current = to;
      lastReport.current = Date.now();
      return true;
    },
    [canSteer, frame],
  );

  return useMemo<PlayerLink>(
    () => ({
      getPosition: () => position.current,
      isPlaying: () => lastReport.current > 0 && Date.now() - lastReport.current < SILENCE_MS,
      hasReported: () => lastReport.current > 0,
      seek,
      canSteer,
    }),
    [seek, canSteer],
  );
}
