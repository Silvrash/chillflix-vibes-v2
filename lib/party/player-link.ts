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
const SEEKABLE_SERVERS = new Set(["megaplay", "megaplay-mal"]);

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
 * What can be seen is the opposite: a player that works starts talking. Six
 * frames, each attributed by `contentWindow`, over 22 seconds:
 *
 *   megaplay, working address   163 messages, first at 132 ms (PLAYER_READY)
 *   megaplay, dead address        0 messages
 *   vidlink                      27 messages, first at 422 ms
 *   vidsrc.to                     0 messages
 *   vidsrc-embed.ru               0 messages
 *   vidnest                       0 messages
 *
 * So the two below can be asked "are you alive?" and the other three cannot —
 * they are silent whether or not they are playing. That asymmetry is the whole
 * shape of `useLivePlayerFallback`: silence from a provider on this list is
 * evidence, silence from one that is not on it is nothing at all, and no
 * provider is ever hidden or demoted for failing to speak.
 *
 * Both of these announce before playback starts rather than as a consequence of
 * it — megaplay's PLAYER_READY and vidlink's first event both arrive under half
 * a second, long before anyone has pressed play — so a browser that blocks
 * autoplay does not make a working player look dead.
 */
const ANNOUNCING_SERVERS = new Set(["megaplay", "megaplay-mal", "vidlink"]);

export function isAnnouncingServer(id: string | null | undefined): boolean {
  return Boolean(id && ANNOUNCING_SERVERS.has(id));
}

/**
 * Providers measured to still work inside a sandboxed frame.
 *
 * Without `sandbox` a provider can navigate the top-level page, and they do:
 * loading these players twice during this work took the whole tab to
 * `skillspring.app`. `sandbox` without `allow-top-navigation` is the only thing
 * that stops it — there is no narrower control for a cross-origin frame.
 *
 * It is applied per provider rather than to every frame because it is
 * all-or-nothing and a wrong guess breaks playback outright. megaplay and
 * vidlink were confirmed to behave identically sandboxed (163 and 27 messages,
 * first at 132 ms and 422 ms, against 163 and 27 unsandboxed) and the tab stayed
 * put. The three silent providers could not be confirmed either way: they emit
 * nothing to compare, and a screenshot cannot separate "broken" from "waiting
 * for a click" — the known-good control renders blank too until it is played.
 * So they keep the frame they have always had rather than being changed on a
 * guess. Moving one onto this list means measuring it, not assuming it.
 */
const SANDBOX_SAFE_SERVERS = new Set(["megaplay", "megaplay-mal", "vidlink"]);

/** The `sandbox` attribute for this provider's frame, or undefined to leave it off. */
export function frameSandboxFor(id: string | null | undefined): string | undefined {
  return id && SANDBOX_SAFE_SERVERS.has(id) ? "allow-scripts allow-same-origin allow-presentation" : undefined;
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
