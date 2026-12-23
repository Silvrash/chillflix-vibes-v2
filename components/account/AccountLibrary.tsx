"use client";

import { useCallback, useMemo } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { MediaGrid } from "@/components/media/MediaGrid";
import {
  GetFavoriteMoviesQueryKey,
  GetFavoriteTvQueryKey,
  GetRatedMoviesQueryKey,
  GetRatedTvQueryKey,
  GetWatchlistMoviesQueryKey,
  GetWatchlistTvQueryKey,
  accountPagesQuery,
} from "@/lib/tmdb/account-queries";
import { MediaType, type Movie, type TVShow } from "@/lib/tmdb/queries";
import { useAccount } from "./AccountProvider";
import { AccountPageShell, EmptyNotice, SignedOutNotice } from "./AccountPageShell";

type LibraryKind = "watchlist" | "favorites" | "ratings";

/** TMDB keeps films and series apart, so every collection is two lists. */
const SOURCES: Record<LibraryKind, { movies: string; shows: string }> = {
  watchlist: { movies: GetWatchlistMoviesQueryKey, shows: GetWatchlistTvQueryKey },
  favorites: { movies: GetFavoriteMoviesQueryKey, shows: GetFavoriteTvQueryKey },
  ratings: { movies: GetRatedMoviesQueryKey, shows: GetRatedTvQueryKey },
};

/**
 * A signed-in collection, in the shape of a browse page.
 *
 * It reuses the browse shell's spacing and `MediaGrid` rather than inventing a
 * layout, so a watchlist reads as another way of browsing rather than a
 * different room. It is not a `BrowseSidebar` section, though: sidebar state
 * derives entirely from URL filters, and a watchlist is not a `/discover` query,
 * so it cannot be expressed as one.
 */
export function AccountLibrary({ kind }: { kind: LibraryKind }) {
  const { account, ready } = useAccount();
  const accountId = account?.accountId ?? 0;

  const movies = useInfiniteQuery({
    ...accountPagesQuery<Movie>(SOURCES[kind].movies, accountId),
    enabled: Boolean(account),
    retry: false,
  });
  const shows = useInfiniteQuery({
    ...accountPagesQuery<TVShow>(SOURCES[kind].shows, accountId),
    enabled: Boolean(account),
    retry: false,
  });

  // Page by page, films then series, so a page that arrives is added at the end
  // instead of pushing the series the viewer is looking at down the grid.
  const items = useMemo(() => {
    const filmPages = movies.data?.pages ?? [];
    const seriesPages = shows.data?.pages ?? [];
    return Array.from({ length: Math.max(filmPages.length, seriesPages.length) }, (_, index) => [
      ...(filmPages[index]?.results ?? []).map((item) => ({ ...item, media_type: MediaType.movie })),
      ...(seriesPages[index]?.results ?? []).map((item) => ({ ...item, media_type: MediaType.tv })),
    ]).flat();
  }, [movies.data, shows.data]);
  const total = (movies.data?.pages[0]?.total_results ?? 0) + (shows.data?.pages[0]?.total_results ?? 0);

  // A page that failed is not asked for again by scrolling, or the grid would
  // repeat the request for as long as its end is on screen.
  const moreMovies = movies.hasNextPage && !movies.isFetchNextPageError;
  const moreShows = shows.hasNextPage && !shows.isFetchNextPageError;
  const { fetchNextPage: fetchMovies } = movies;
  const { fetchNextPage: fetchShows } = shows;
  const loadMore = useCallback(() => {
    if (moreMovies) void fetchMovies();
    if (moreShows) void fetchShows();
  }, [moreMovies, moreShows, fetchMovies, fetchShows]);

  const { title, blurb, empty } = COPY[kind];
  const loading = movies.isPending || shows.isPending;

  return (
    <AccountPageShell title={title} blurb={blurb} count={account && !loading ? total : undefined}>
      {/* Three states, and they say different things. Not signed in is not the
          same as an empty list, and neither is the same as still loading. */}
      {!ready ? null : !account ? (
        <SignedOutNotice message="Sign in with TMDB to keep a watchlist that follows you between your browser, your TV and your Mac." />
      ) : loading ? null : items.length === 0 ? (
        <EmptyNotice message={empty} />
      ) : (
        <MediaGrid
          className="mt-8"
          items={items}
          hasNextPage={moreMovies || moreShows}
          isFetchingNextPage={movies.isFetchingNextPage || shows.isFetchingNextPage}
          onLoadMore={loadMore}
        />
      )}
    </AccountPageShell>
  );
}

/** One row per collection, so a fourth is a row rather than three more branches. */
const COPY: Record<LibraryKind, { title: string; blurb: string; empty: string }> = {
  watchlist: {
    title: "Your watchlist",
    blurb: "Titles you have saved on TMDB. They follow your account, not this device.",
    empty: "Add a title from its page and it will show up here.",
  },
  favorites: {
    title: "Your favourites",
    blurb: "Titles you have marked as favourites on TMDB.",
    empty: "Mark a title as a favourite and it will show up here.",
  },
  ratings: {
    title: "Your ratings",
    blurb: "Titles you have scored on TMDB. These are what its recommendations for you are built from.",
    empty: "Rate a title out of ten from its page and it will show up here.",
  },
};
