"use client";

import { CalendarDays, Check, Clock, Star } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { Spinner } from "@/components/ui/Spinner";
import { getTMDBImageUrl } from "@/lib/tmdb/images";
import type { Episode } from "@/lib/tmdb/queries";
import { cn, formatDate, normalizeRating, pad2, parseCalendarDate } from "@/lib/utils";

/**
 * Formats an episode's air date; `upcoming` is true only when a future date is
 * known. Both halves come from the shared helpers so this page and the detail
 * page can't drift apart on either the wording or the aired/unaired cutoff.
 */
export function episodeAirInfo(airDate?: string): { label: string | null; upcoming: boolean } {
  const date = parseCalendarDate(airDate);
  if (!date) return { label: null, upcoming: false };
  return { label: formatDate(airDate), upcoming: date.getTime() > Date.now() };
}

/** Long enough that sweeping across the grid opens nothing; once a card is up the next is instant. */
const OPEN_DELAY = 180;
const CARD_WIDTH = 300;
const GAP = 10;
const MARGIN = 8;
/** Clears the floating navbar, as in components/media/HoverPreview.tsx. */
const TOP_SAFE = 72;

interface Preview {
  episode: Episode;
  finale: boolean;
  seen: boolean;
  square: DOMRect;
}

/**
 * A season's episodes as numbered squares, in a scroll area of their own.
 *
 * A season can run to hundreds — Soul Land 2 is one of 202, The God of War
 * Dominates one of 720 — and a row each made the page as long as the season.
 * What a row used to say about an episode is in the card that opens at the
 * square under the pointer, or under a keyboard's or remote's focus. Touch has
 * neither, so there a tap simply plays the episode and "Now playing" describes it.
 */
export function EpisodeGrid({
  episodes,
  loading,
  current,
  watched,
  onSelect,
}: {
  episodes: Episode[];
  loading: boolean;
  current: number;
  /** Episode numbers already watched in this season. */
  watched: ReadonlySet<number>;
  onSelect: (episode: number) => void;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const activeRef = useRef<HTMLButtonElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const [preview, setPreview] = useState<Preview | null>(null);

  // Keep the episode playing in view. Only the panel is moved, never the page,
  // so this is safe at every width. `count` is here so a season change re-runs
  // it once its own episodes have rendered.
  const count = episodes.length;
  useLayoutEffect(() => {
    const panel = panelRef.current;
    const square = activeRef.current;
    if (!panel || !square) return;
    const top = square.offsetTop;
    const bottom = top + square.offsetHeight;
    if (top >= panel.scrollTop && bottom <= panel.scrollTop + panel.clientHeight) return;
    panel.scrollTop = top - (panel.clientHeight - square.offsetHeight) / 2;
  }, [current, count]);

  function open(square: HTMLElement, about: Omit<Preview, "square">) {
    clearTimeout(timer.current);
    // Measured when it opens rather than now: focus can be about to scroll the
    // panel, and the square will have moved by then.
    timer.current = setTimeout(
      () => {
        if (square.isConnected) setPreview({ ...about, square: square.getBoundingClientRect() });
      },
      preview ? 0 : OPEN_DELAY,
    );
  }

  function close() {
    clearTimeout(timer.current);
    setPreview(null);
  }

  useEffect(() => () => clearTimeout(timer.current), []);

  useEffect(() => {
    if (!preview) return;
    // Takes the card down without cancelling the next one: an arrow key moves
    // focus, and so schedules a card, inside the very keydown heard here.
    const dismiss = () => setPreview(null);
    window.addEventListener("scroll", dismiss, true);
    window.addEventListener("resize", dismiss);
    window.addEventListener("keydown", dismiss, true);
    return () => {
      window.removeEventListener("scroll", dismiss, true);
      window.removeEventListener("resize", dismiss);
      window.removeEventListener("keydown", dismiss, true);
    };
  }, [preview]);

  if (loading) {
    return (
      <div className="flex justify-center rounded-2xl border border-white/10 bg-white/[0.02] py-16">
        <Spinner />
      </div>
    );
  }

  if (episodes.length === 0) {
    return (
      <p className="rounded-2xl border border-white/10 bg-white/[0.02] py-16 text-center text-sm text-muted">
        No episodes found for this season.
      </p>
    );
  }

  return (
    <>
      <div
        ref={panelRef}
        // Read by lib/tv/spatial-nav.ts: squares scrolled out of this box are
        // still laid out below it, on top of whatever the page has there.
        data-scroll-region
        // `relative` makes this the squares' offsetParent, which the scroll above
        // measures against. From `lg` it stands beside the player and may use the
        // height of the window; below that it is one block in a column.
        className="relative max-h-[21rem] overflow-y-auto rounded-2xl border border-white/10 bg-white/[0.02] p-2.5 lg:max-h-[calc(100vh-13rem)] [&::-webkit-scrollbar-thumb]:bg-white/15 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar]:w-2"
      >
        <div className="grid grid-cols-[repeat(auto-fill,minmax(3rem,1fr))] gap-2">
          {episodes.map((episode, index) => {
            const active = episode.episode_number === current;
            const air = episodeAirInfo(episode.air_date);
            const seen = watched.has(episode.episode_number);
            const about = { episode, seen, finale: episodes.length > 1 && index === episodes.length - 1 };
            return (
              <button
                key={episode.id}
                ref={active ? activeRef : undefined}
                type="button"
                aria-label={`Episode ${episode.episode_number}: ${episode.name}${air.upcoming ? `, airs ${air.label}` : ""}${seen ? ", watched" : ""}`}
                aria-current={active}
                // Not `disabled`: a disabled button takes neither hover nor focus,
                // and when it comes out is the one thing worth asking of it.
                aria-disabled={air.upcoming}
                onClick={() => {
                  if (!air.upcoming) onSelect(episode.episode_number);
                }}
                onPointerEnter={(event) => {
                  if (event.pointerType === "mouse") open(event.currentTarget, about);
                }}
                onPointerLeave={close}
                onFocus={(event) => {
                  if (event.currentTarget.matches(":focus-visible")) open(event.currentTarget, about);
                }}
                onBlur={close}
                // A set height rather than an aspect ratio, which older TV
                // browsers lack.
                className={cn(
                  "relative flex h-12 items-center justify-center rounded-lg border text-sm font-semibold tabular-nums outline-none transition-colors focus-visible:ring-2 focus-visible:ring-white/60",
                  active
                    ? "border-white bg-white text-black"
                    : air.upcoming
                      ? "cursor-not-allowed border-white/[0.04] bg-transparent text-white/25"
                      : seen
                        ? "border-primary/60 bg-primary/35 text-white hover:border-primary hover:bg-primary/50"
                        : "border-white/10 bg-white/[0.06] text-white hover:border-white/25 hover:bg-white/[0.14]",
                )}
              >
                {episode.episode_number}
                {seen && (
                  <Check
                    strokeWidth={3}
                    className={cn("absolute right-1 top-1 h-2.5 w-2.5", active ? "text-black/60" : "text-white")}
                  />
                )}
              </button>
            );
          })}
        </div>
      </div>
      {preview && createPortal(<EpisodePreview {...preview} />, document.body)}
    </>
  );
}

/**
 * What is known about one episode, attached to its square: centred under it, or
 * over it where the window ends first, with an arrow to the number it is about.
 * Hidden from assistive tech because the button already carries the name and date.
 */
function EpisodePreview({ episode, finale, seen, square }: Preview) {
  const ref = useRef<HTMLDivElement>(null);
  // Measured off-screen first, then placed before paint.
  const [style, setStyle] = useState<CSSProperties>({ left: -9999, top: 0, width: CARD_WIDTH, visibility: "hidden" });
  const [arrow, setArrow] = useState({ left: 0, above: false });

  useLayoutEffect(() => {
    const height = ref.current?.offsetHeight ?? 0;
    // clientWidth, so the page's scrollbar is not counted as room.
    const vw = document.documentElement.clientWidth;
    const vh = window.innerHeight;
    const centre = square.left + square.width / 2;
    const left = Math.max(Math.min(centre - CARD_WIDTH / 2, vw - CARD_WIDTH - MARGIN), MARGIN);
    const below = vh - MARGIN - (square.bottom + GAP);
    const over = square.top - GAP - TOP_SAFE;
    const above = below < height && over > below;
    setStyle({ left, top: above ? square.top - GAP - height : square.bottom + GAP, width: CARD_WIDTH });
    setArrow({ left: centre - left, above });
  }, [episode, square]);

  const still = getTMDBImageUrl(episode.still_path, "w300");
  const air = episodeAirInfo(episode.air_date);

  return (
    <div
      ref={ref}
      aria-hidden
      style={style}
      className="pointer-events-none fixed z-[100] rounded-xl border border-white/15 bg-surface shadow-2xl shadow-black/80"
    >
      <span
        style={{ left: arrow.left }}
        className={cn(
          "absolute h-3 w-3 -translate-x-1/2 rotate-45 border-white/15 bg-surface",
          arrow.above ? "-bottom-[7px] border-b border-r" : "-top-[7px] border-l border-t",
        )}
      />
      {still && (
        <div className="relative aspect-video w-full overflow-hidden rounded-t-xl bg-surface-light">
          <img src={still} alt="" className="absolute inset-0 h-full w-full object-cover" />
        </div>
      )}
      <div className="space-y-2 p-3.5">
        <div className="flex items-start justify-between gap-2">
          <p className="text-sm font-bold leading-snug text-white">
            E{pad2(episode.episode_number)} · {episode.name}
          </p>
          {(air.upcoming || finale) && (
            <span className="shrink-0 rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white/80">
              {air.upcoming ? "Not out yet" : "Finale"}
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
          <span className="flex items-center gap-1">
            <CalendarDays className="h-3.5 w-3.5" />
            {air.label ? (air.upcoming ? `Airs ${air.label}` : air.label) : "No release date"}
          </span>
          {seen && (
            <span className="flex items-center gap-1 font-semibold text-primary">
              <Check className="h-3.5 w-3.5" />
              Watched
            </span>
          )}
          {episode.runtime ? (
            <span className="flex items-center gap-1">
              <Clock className="h-3.5 w-3.5" />
              {episode.runtime} min
            </span>
          ) : null}
          {episode.vote_average > 0 && (
            <span className="flex items-center gap-1">
              <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" />
              {normalizeRating(episode.vote_average)}
            </span>
          )}
        </div>
        {episode.overview && <p className="line-clamp-6 text-xs leading-relaxed text-white/70">{episode.overview}</p>}
      </div>
    </div>
  );
}
