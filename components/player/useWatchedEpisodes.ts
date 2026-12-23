"use client";

import { useCallback, useEffect, useState } from "react";
import { addWatchedEpisode, getWatchedEpisodes } from "@/lib/storage";

/**
 * How much of an episode counts as having watched it. Short of the end because
 * people leave at the credits, which on a 24-minute anime start around here.
 */
const WATCHED_FRACTION = 0.85;

/**
 * For players that never say where they are: this much of the running time spent
 * on the episode with the page in view. It cannot tell playing from paused, so
 * it asks for most of an episode rather than a few minutes.
 */
const SILENT_FRACTION = 0.6;
const DEFAULT_RUNTIME_MIN = 24;
const TICK_MS = 15_000;

/** How far through a player says it is, 0 to 1, or null if this message is not about that. */
function readFraction(data: unknown): number | null {
  if (!data || typeof data !== "object") return null;
  const d = data as Record<string, unknown>;
  // ZokoAnime and megaplay.
  if (d.type === "watching-log") return fraction(d.currentTime, d.duration);
  // vidlink. Only its moving clock: its other messages carry saved history.
  const inner = d.data as Record<string, unknown> | undefined;
  if (d.type === "PLAYER_EVENT" && inner?.event === "timeupdate") return fraction(inner.currentTime, inner.duration);
  return null;
}

function fraction(at: unknown, of: unknown) {
  return typeof at === "number" && typeof of === "number" && of > 0 ? at / of : null;
}

/**
 * Which episodes of this season the viewer has watched on this browser, kept up
 * to date as the one in front of them passes the mark. Moving on is not enough:
 * someone clicking Next to find their place has not watched what they skipped.
 */
export function useWatchedEpisodes({
  tvId,
  season,
  episode,
  frame,
  reports,
  runtime,
}: {
  /** Null for a film, which has no episodes to mark. */
  tvId: number | null;
  season: number;
  episode: number;
  frame: HTMLIFrameElement | null;
  /** Whether the selected player reports its position — see `isAnnouncingServer`. */
  reports: boolean;
  /** Minutes, where TMDB knows. */
  runtime?: number | null;
}): ReadonlySet<number> {
  const [watched, setWatched] = useState<ReadonlySet<number>>(new Set());

  useEffect(() => {
    setWatched(new Set(tvId === null ? [] : getWatchedEpisodes(tvId, season)));
  }, [tvId, season]);

  const mark = useCallback(() => {
    if (tvId === null) return;
    addWatchedEpisode(tvId, season, episode);
    setWatched((before) => (before.has(episode) ? before : new Set(before).add(episode)));
  }, [tvId, season, episode]);

  useEffect(() => {
    if (tvId === null || !frame) return;

    if (reports) {
      const onMessage = (event: MessageEvent) => {
        // Every episode gets a frame of its own, so a late word from the last
        // one cannot be taken for this one. A removed frame's window is null,
        // and so can the sender's be, hence the first test.
        if (!event.source || event.source !== frame.contentWindow) return;
        const through = readFraction(event.data);
        if (through === null || through < WATCHED_FRACTION) return;
        window.removeEventListener("message", onMessage);
        mark();
      };
      window.addEventListener("message", onMessage);
      return () => window.removeEventListener("message", onMessage);
    }

    let left = (runtime || DEFAULT_RUNTIME_MIN) * 60_000 * SILENT_FRACTION;
    const timer = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      left -= TICK_MS;
      if (left > 0) return;
      clearInterval(timer);
      mark();
    }, TICK_MS);
    return () => clearInterval(timer);
  }, [tvId, frame, reports, runtime, mark]);

  return watched;
}
