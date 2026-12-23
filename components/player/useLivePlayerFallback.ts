"use client";

import { useEffect, useRef } from "react";

import { isAnnouncingServer, isProbeableServer, provesByPlayback } from "@/lib/party/player-link";
import type { StreamServer } from "@/lib/streaming/vidsrc";

/**
 * Move off a player that is not going to play, onto one that will.
 *
 * The lineup is ordered by what usually works, not by what works for the title
 * in front of this viewer, so the first pill is sometimes dead on arrival —
 * /watch/tv/110181 sat on a player that could not address the show at all, and
 * the page looked perfectly healthy while nothing happened. Nobody should have
 * to learn which of five pills their show lives on.
 *
 * It cannot be done by watching for the failure. See `isAnnouncingServer`: the
 * error is inside a cross-origin document, `onload` fires for it, and the HTTP
 * response is byte-identical to a working one. The only readable fact is the
 * other one — a player that works announces itself, within half a second.
 *
 * So this watches for the announcement and treats its ABSENCE as the symptom,
 * which is sound only for the providers known to make one. The rules that keeps
 * it honest:
 *
 *  - A provider that never announces is never judged. vidsrc.to, vidsrc-embed
 *    and vidnest are silent whether or not they are playing, so if the viewer is
 *    on one of those this does nothing whatsoever.
 *  - Nothing is ever hidden, removed or reordered. Every pill stays where it
 *    was; this only changes which one is selected, and only after the selected
 *    one has had its chance.
 *  - It prefers a replacement that has proved itself: the candidates that can
 *    announce are probed first, and one that answers wins. Where none can, it
 *    moves to the next player in the lineup anyway. That is not a guess about
 *    the replacement, it is a fact about the current one: it announces, it did
 *    not, so it is dead, and an unknown player beats a known-dead one.
 *
 *  - Two providers are asked two different questions, because they fail in two
 *    different ways. megaplay either serves a player or serves an error page,
 *    so "did it boot?" settles it and can be settled before anyone presses
 *    play. vidlink always serves a working player and then fails on the media —
 *    /watch/tv/74387?season=2&episode=4 is exactly that, the Final Space
 *    episode that shows "Error Code: 224003" — so the only question worth
 *    asking it is "is the clock moving?", and that cannot be answered until
 *    something has tried to play.
 *
 *    Hence the interaction gate: for vidlink this watches nothing at all until
 *    the viewer has clicked into the frame, because a browser that blocks
 *    autoplay leaves a perfectly healthy player silent, and moving someone off
 *    a working player would be a worse bug than the one being fixed. Once they
 *    have clicked, silence for ten seconds means it is not going to play.
 *  - It moves at most once per episode, and never from a player that has not proven itself
 *    dead. A silent provider cannot prove that, so landing on one ends it.
 *  - It never overrules a choice. It acts only while the selection is the one
 *    the page made for the viewer — the lineup's first pill, or the provider
 *    they preferred last time, which is a standing preference and not a
 *    judgement about this title. The moment they pick a pill themselves it
 *    stops, for good, on that page. The page also turns it off for the episode
 *    it has just moved, so there is no way to be bounced between two players;
 *    the next episode starts from the usual player and gets a verdict of its own.
 *
 * The cost in the ordinary case is nothing: a player that works answers inside
 * half a second, the grace period ends there, and no probe frame is ever built.
 * Probes are the failure path, which is also why they are worth their weight —
 * they only happen for someone who is currently staring at a dead player.
 */

/**
 * How long the chosen player has to say something before it is doubted.
 *
 * Both announcing providers answer in under half a second on a warm connection,
 * so this is not a race — it is slack for a cold cache, a slow phone and a
 * congested network, on the principle that making a working player wait ten
 * seconds costs nothing while declaring one dead too early costs the viewer the
 * player they wanted.
 */
const GRACE_MS = 10_000;

/** How long a probe gets to answer before it is counted as unable to play this. */
const PROBE_MS = 9_000;

/**
 * Probe frames are sandboxed; the frame the viewer watches is not.
 *
 * Providers can navigate the top-level page, and more than once during this
 * work one took the whole tab to an unrelated site. A hidden probe is the worst
 * version of that — the viewer is not even looking at it — and `sandbox`
 * without `allow-top-navigation` is the only control a cross-origin frame has.
 *
 * It is not put on the real player because the players refuse to run under it:
 * the frame comes up asking the viewer to turn the sandbox off instead of
 * playing. That was missed at first because a sandboxed player still POSTS
 * normally — it announces itself and then declines to play — so the message
 * count said everything was fine while the picture was not. Worth remembering:
 * on this page a provider talking is not the same as a provider playing.
 *
 * Which is exactly why a sandboxed probe is still a good probe. All it has to
 * decide is whether this provider holds this episode at all, and under sandbox
 * it still separates the two cleanly — the working address sent 163 messages,
 * the dead one sent none. The frame we then switch to is unsandboxed and plays.
 */
const PROBE_SANDBOX = "allow-scripts allow-same-origin allow-presentation";

/**
 * Whether a message is a provider's player saying it is there.
 *
 * Deliberately broader than the position parsing in `player-link`: that one has
 * to understand the number it is reading, while this only has to establish that
 * something inside the frame is alive and talking the way a player does. It is
 * still a allow-list of observed shapes rather than "any message at all",
 * because a page's advertising can post to the parent window too, and counting
 * that as a working player would be exactly the false positive that sends a
 * viewer to a frame with nothing in it.
 */
function readsAsAlive(raw: unknown): boolean {
  let data = raw;
  if (typeof data === "string") {
    try {
      data = JSON.parse(data);
    } catch {
      return false;
    }
  }
  if (!data || typeof data !== "object") return false;
  const d = data as Record<string, unknown>;

  // ZokoAnime: `ready` on boot, then its clock. Its `error` is not a sign of life.
  if (d.channel === "zokoanime") return d.type !== "error";

  // megaplay: its clock, its progress record, and the two it sends on boot —
  // PLAYER_READY is the one that arrives before anybody presses play.
  if (d.channel === "megacloud") return true;
  if (d.type === "watching-log") return true;
  if (d.event === "PLAYER_READY" || d.event === "PIP_STATE") return true;
  if (typeof d.megaCommand === "string") return true;

  // vidlink, and ONLY its moving clock. `sr` and `MEDIA_DATA` are deliberately
  // not accepted: it sends both in identical numbers whether or not it can play
  // the episode, and the MEDIA_DATA is its saved watch history rather than
  // anything about the current title. A `timeupdate` with a real `currentTime`
  // is the one message it cannot send unless it is actually playing — measured
  // at 38 of them on an episode that plays and 0 on one that does not.
  const inner = d.data as Record<string, unknown> | undefined;
  if (d.type === "PLAYER_EVENT" && inner?.event === "timeupdate" && typeof inner.currentTime === "number") {
    return true;
  }

  return false;
}

interface Options {
  /** The frame the viewer is actually watching, as `<Player>` hands it up. */
  frame: HTMLIFrameElement | null;
  /** The lineup, in the order it is shown. */
  servers: StreamServer[];
  /** The server currently selected. */
  server: StreamServer;
  /** The current source; a change in it restarts the question. */
  src: string | null;
  /**
   * False once the viewer has picked a player themselves, and once this has
   * already moved the episode on screen — see the rules above. Nothing is watched, probed or switched while this is false.
   */
  enabled: boolean;
  /** The same URL this page would build for any other server in the lineup. */
  linkFor: (server: StreamServer) => string;
  /** Called with the id of a player that answered, when the chosen one did not. */
  onFallback: (serverId: string) => void;
}

export function useLivePlayerFallback({ frame, servers, server, src, enabled, linkFor, onFallback }: Options) {
  const latest = useRef({ servers, linkFor, onFallback });
  useEffect(() => {
    latest.current = { servers, linkFor, onFallback };
  });

  useEffect(() => {
    // No frame, no source, a choice the viewer made for themselves, or a
    // provider that would be silent even while playing: there is no question to
    // ask, so none is asked.
    if (!enabled || !frame || !src || !isAnnouncingServer(server.id)) return;

    let alive = false;
    let stopped = false;
    let scheduled = false;
    const probes: HTMLIFrameElement[] = [];
    const timers: ReturnType<typeof setTimeout>[] = [];

    const cleanUp = () => {
      stopped = true;
      window.removeEventListener("message", onMessage);
      window.removeEventListener("blur", onInteract);
      timers.forEach(clearTimeout);
      probes.forEach((probe) => probe.remove());
    };

    function onMessage(event: MessageEvent) {
      if (stopped || !readsAsAlive(event.data)) return;

      // The chosen player spoke. Nothing more to do, now or later.
      if (event.source === frame?.contentWindow) {
        alive = true;
        cleanUp();
        return;
      }

      // A probe spoke, which only matters once the chosen one has been given
      // its grace and stayed quiet — `probes` is empty until then.
      const answered = probes.find((probe) => probe.contentWindow === event.source);
      if (!answered) return;
      const id = answered.dataset.serverId;
      cleanUp();
      if (id) latest.current.onFallback(id);
    }

    /**
     * The viewer clicking inside a cross-origin frame is not an event we can
     * see, but losing the window's focus to that frame is: the browser moves
     * `activeElement` onto the iframe element itself. Checked on the next tick
     * because focus has not moved yet while `blur` is dispatching.
     */
    function onInteract() {
      setTimeout(() => {
        if (stopped || alive) return;
        if (document.activeElement === frame) scheduleJudgement();
      }, 0);
    }

    window.addEventListener("message", onMessage);

    const scheduleJudgement = () => {
      if (scheduled || stopped) return;
      scheduled = true;
      timers.push(
        setTimeout(() => {
          if (alive || stopped) return;

          // The chosen player announces and has not, so it is dead. From here
          // something has to change; the only question left is to what.
          const lineup = latest.current.servers;

          // Every other announcing provider, in the lineup's own order, so a
          // verified fallback still respects which of them this app prefers.
          const candidates = lineup.filter((candidate) => candidate.id !== server.id && isProbeableServer(candidate.id));

          // Where this lands when nothing can be verified: the first pill that has
          // not just been shown not to work, which rules out the one on screen and
          // every candidate whose probe stayed quiet.
          const next = lineup.find((candidate) => candidate.id !== server.id && !candidates.includes(candidate));
          const stepOn = () => {
            cleanUp();
            if (next) latest.current.onFallback(next.id);
          };

          if (!candidates.length) return stepOn();

          for (const candidate of candidates) {
            const probe = document.createElement("iframe");
            probe.setAttribute("sandbox", PROBE_SANDBOX);
            probe.setAttribute("aria-hidden", "true");
            probe.dataset.serverId = candidate.id;
            // Off-screen rather than display:none, because that stops some
            // players initialising at all and a probe that never boots proves
            // nothing.
            probe.style.cssText = "position:fixed;width:1px;height:1px;left:-9999px;top:0;opacity:0;pointer-events:none";
            // No autoplay permission, so a probe cannot be heard over the player
            // the viewer is looking at. It costs nothing: both announcing
            // providers speak on boot rather than on playback, which is the whole
            // reason this can be answered before anyone presses play.
            probe.allow = "encrypted-media";
            try {
              probe.src = latest.current.linkFor(candidate);
            } catch {
              continue;
            }
            probes.push(probe);
            document.body.appendChild(probe);
          }

          // Nobody answered. The dead player is still dead, so move along the
          // lineup rather than leaving the viewer sitting on it.
          timers.push(setTimeout(stepOn, PROBE_MS));
        }, GRACE_MS),
      );
    };

    // megaplay speaks on boot, so the clock starts now. vidlink speaks only
    // while playing, so it starts when the viewer gives it something to prove —
    // a click into the frame, which is what pressing play is from out here.
    if (provesByPlayback(server.id)) {
      window.addEventListener("blur", onInteract);
    } else {
      scheduleJudgement();
    }

    return cleanUp;
  }, [frame, src, server.id, enabled]);
}
