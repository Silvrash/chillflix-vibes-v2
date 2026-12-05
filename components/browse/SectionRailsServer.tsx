import { HydrationBoundary, dehydrate } from "@tanstack/react-query";
import { SectionRails, type SectionRailsProps } from "./SectionRails";
import { makeQueryClient } from "@/lib/tmdb/query-client";
import { getTrending } from "@/lib/tmdb/server";
import {
  GetTrendingMoviesQueryKey,
  GetTrendingTVShowsQueryKey,
  MediaType,
  TimeWindow,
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
  await queryClient.prefetchQuery({
    queryKey: [isMovie ? GetTrendingMoviesQueryKey : GetTrendingTVShowsQueryKey, { time_window: TimeWindow.day }],
    queryFn: () => getTrending<TrendingResponse>(props.mediaType, "day"),
  });

  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <SectionRails {...props} />
    </HydrationBoundary>
  );
}
