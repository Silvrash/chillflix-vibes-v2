import { HydrationBoundary, dehydrate } from "@tanstack/react-query";
import { SectionRails, type SectionRailsProps } from "./SectionRails";
import { makeQueryClient } from "@/lib/tmdb/query-client";
import { getTrending, getTrendingAnime } from "@/lib/tmdb/server";
import {
  GetTrendingMoviesQueryKey,
  GetTrendingTVShowsQueryKey,
  MediaType,
  TimeWindow,
  type TrendingItem,
  type TrendingResponse,
} from "@/lib/tmdb/queries";

/**
 * Puts the top of a section's shelves into the server HTML.
 *
 * The hero and the ranked row read one trending response between them, so a single cached fetch
 * covers the whole first screenful — exactly what the home page does. The category rows below are
 * left to fetch themselves: each waits until it is near the viewport, and prefetching a dozen
 * /discover pages here would hold the response on rows nobody has scrolled to.
 */
export async function SectionRailsServer(props: SectionRailsProps) {
  const queryClient = makeQueryClient();
  const isMovie = props.mediaType === MediaType.movie;

  // Prefetch never rejects — React Query keeps the failure in the cache entry — so a trending feed
  // that is down costs the hero and nothing else, and the rows still render.
  const prefetch = queryClient.prefetchQuery({
    queryKey: [isMovie ? GetTrendingMoviesQueryKey : GetTrendingTVShowsQueryKey, { time_window: TimeWindow.day }],
    queryFn: () => getTrending<TrendingResponse>(props.mediaType, "day"),
  });

  // The anime section's trending row is resolved here rather than in the browser: narrowing
  // /trending to anime costs several requests (see `getTrendingAnime`), and a row near the top of
  // the page should not be the last thing to arrive. Alongside the prefetch, not after it — they
  // share no data, and run one after the other they would add their waits together.
  //
  // It cannot fail the page: `getTrendingAnime` drops the pages that failed, and an empty list
  // draws no row at all.
  const [, trendingAnime] = await Promise.all([
    prefetch,
    props.animeOnly ? getTrendingAnime<TrendingItem>() : Promise.resolve(undefined),
  ]);

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <SectionRails {...props} trendingAnime={trendingAnime} />
    </HydrationBoundary>
  );
}
