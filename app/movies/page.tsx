import type { Metadata } from "next";
import { BrowsePageServer } from "@/components/browse/BrowsePageServer";
import { SectionRailsServer } from "@/components/browse/SectionRailsServer";
import { MOVIE_SECTION_RAILS } from "@/components/home/rails";
import { moviePresets } from "@/lib/presets";
import { browseMetadata, hasBrowseQuery } from "@/lib/tmdb/filter-params";
import { MediaType } from "@/lib/tmdb/queries";

export function generateMetadata({ searchParams }: { searchParams: Record<string, string | string[] | undefined> }): Metadata {
  return browseMetadata({
    searchParams,
    section: "Movies",
    mediaType: MediaType.movie,
    path: "/movies",
    description: "Browse and stream trending, popular and top-rated movies.",
  });
}

// Filters live in the query string, so render per request (cached data layer keeps it fast).
export const dynamic = "force-dynamic";

/**
 * Two faces at one address: the bare URL is the section's shelves — a hero and a row per category,
 * the way the home page reads — and anything that narrows it (a search, a category, one filter)
 * is the filterable grid. See `hasBrowseQuery`.
 */
export default function MoviesPage({ searchParams }: { searchParams: Record<string, string | string[] | undefined> }) {
  if (hasBrowseQuery(searchParams)) {
    return <BrowsePageServer mediaType={MediaType.movie} presets={moviePresets} searchParams={searchParams} />;
  }

  return (
    <SectionRailsServer heading="Movies" mediaType={MediaType.movie} rails={MOVIE_SECTION_RAILS} trendingTitle="Top 10 Movies" />
  );
}
