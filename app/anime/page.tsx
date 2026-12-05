import type { Metadata } from "next";
import { BrowsePageServer } from "@/components/browse/BrowsePageServer";
import { SectionRailsServer } from "@/components/browse/SectionRailsServer";
import { ANIME_SECTION_RAILS } from "@/components/home/rails";
import { animePresets } from "@/lib/presets";
import { browseMetadata, hasBrowseQuery } from "@/lib/tmdb/filter-params";
import { MediaType } from "@/lib/tmdb/queries";

export function generateMetadata({ searchParams }: { searchParams: Record<string, string | string[] | undefined> }): Metadata {
  return browseMetadata({
    searchParams,
    section: "Anime",
    mediaType: MediaType.tv,
    path: "/anime",
    description: "Browse and stream the latest, top-rated and classic anime series.",
  });
}

// Filters live in the query string, so render per request (cached data layer keeps it fast).
export const dynamic = "force-dynamic";

/**
 * Shelves on the bare URL, the filterable grid once something narrows it — see /movies.
 *
 * No ranked row: TMDB's trending list is per media type and cannot be filtered, so a "Top 10
 * Anime" drawn from it would be the top ten series with the non-anime struck out. The section
 * leads with what has just aired instead.
 */
export default function AnimePage({ searchParams }: { searchParams: Record<string, string | string[] | undefined> }) {
  if (hasBrowseQuery(searchParams)) {
    return <BrowsePageServer mediaType={MediaType.tv} presets={animePresets} animeOnly searchParams={searchParams} />;
  }

  return <SectionRailsServer heading="Anime" mediaType={MediaType.tv} animeOnly rails={ANIME_SECTION_RAILS} />;
}
