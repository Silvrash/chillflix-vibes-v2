"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/**
 * Keeps a server-rendered schedule current without a second data path.
 *
 * The scores on this page come from a Server Component, because the API token
 * is server-only and proxying it to the browser would mean a route handler, a
 * client fetcher and a second copy of the normalising code — all to end up with
 * the same numbers. `router.refresh()` re-runs the server render instead, so
 * there is one fetcher, one shape and one cache.
 *
 * It costs nothing upstream. The fetch behind it carries `revalidate: 60`, so a
 * refresh inside that window is served from the Next Data Cache and never
 * reaches football-data.org — which matters, because the free plan allows ten
 * requests a minute **for the whole deployment**, not per viewer. A hundred
 * people with this component mounted still produce one upstream call a minute
 * between them.
 *
 * Paused while the tab is hidden: a schedule nobody is looking at does not need
 * refreshing, and a backgrounded tab left open overnight would otherwise spend
 * the night re-rendering. The visibility handler also refreshes immediately on
 * return, which is the moment the staleness is actually noticed.
 */
export function ScheduleRefresh({ intervalMs = 60_000 }: { intervalMs?: number }) {
  const router = useRouter();

  useEffect(() => {
    let timer: number | undefined;

    const stop = () => {
      if (timer !== undefined) window.clearInterval(timer);
      timer = undefined;
    };

    const start = () => {
      stop();
      timer = window.setInterval(() => router.refresh(), intervalMs);
    };

    const onVisibility = () => {
      if (document.hidden) {
        stop();
        return;
      }
      router.refresh();
      start();
    };

    if (!document.hidden) start();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [router, intervalMs]);

  return null;
}
