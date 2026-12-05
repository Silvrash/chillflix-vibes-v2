import type { Metadata } from "next";
import { BrowsePageServer } from "@/components/browse/BrowsePageServer";
import { SectionRailsServer } from "@/components/browse/SectionRailsServer";
import { HOME_NETWORK_TILES, TV_SECTION_RAILS } from "@/components/home/rails";
import { tvPresets } from "@/lib/presets";
import { browseMetadata, hasBrowseQuery } from "@/lib/tmdb/filter-params";
import { MediaType } from "@/lib/tmdb/queries";

export function generateMetadata({ searchParams }: { searchParams: Record<string, string | string[] | undefined> }): Metadata {
  return browseMetadata({
    searchParams,
    section: "TV Shows",
    mediaType: MediaType.tv,
    path: "/tv",
    description: "Browse and stream trending, popular and top-rated TV shows.",
  });
}

// Filters live in the query string, so render per request (cached data layer keeps it fast).
export const dynamic = "force-dynamic";

/** Shelves on the bare URL, the filterable grid once something narrows it — see /movies. */
export default function TvPage({ searchParams }: { searchParams: Record<string, string | string[] | undefined> }) {
  if (hasBrowseQuery(searchParams)) {
    return <BrowsePageServer mediaType={MediaType.tv} presets={tvPresets} searchParams={searchParams} />;
  }

  return (
    <SectionRailsServer
      heading="TV Shows"
      mediaType={MediaType.tv}
      rails={TV_SECTION_RAILS}
      trendingTitle="Top 10 TV Shows"
      networkTiles={HOME_NETWORK_TILES}
    />
  );
}
