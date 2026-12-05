import { DiscoverRail } from "@/components/home/DiscoverRail";
import { Hero } from "@/components/home/Hero";
import { NetworkRail } from "@/components/home/NetworkRail";
import { ShownTitlesProvider } from "@/components/home/shown-titles";
import { TrendingAnimeRail } from "@/components/home/TrendingAnimeRail";
import { TrendingRail } from "@/components/home/TrendingRail";
import type { HomeNetworkTile, HomeRail } from "@/components/home/rails";
import type { MediaType, TrendingItem } from "@/lib/tmdb/queries";

/**
 * The shelves view of a browse section: a hero to look at, then one row per category — the way the
 * home page reads, scoped to Movies, TV Shows or Anime.
 *
 * This is what the navbar's tabs now open. The filterable grid still lives at the same address and
 * answers anything that narrows it (a search, a category, one filter), so the two faces of the
 * section are one URL apart rather than two routes — see `hasBrowseQuery`. The sidebar full of
 * controls is no longer the first thing the section asks of a visitor; it is where "See all" goes.
 *
 * Composed here rather than by generalising HomeRails because the two pages answer different
 * questions. The home page is a sampler across all three sections and picks four rows by hand; a
 * section page runs its own catalogue end to end and has no watchlist or recommendations row —
 * those are about the viewer, not about films.
 */

/**
 * Who keeps a title two rows both drew (components/home/shown-titles.tsx): lowest number wins it.
 * A ranking of claims, not of page position — the Top 10 comes first, ahead of the hero drawn above
 * it, because its heading is a claim about TMDB's ranking and it is the one row that can give
 * nothing up.
 */
const ORDER = { top: 0, hero: 1, trendingAnime: 2, firstDiscover: 3 };

export interface SectionRailsProps {
  /** The section's name. Carried as the page's only heading, for screen readers and crawlers. */
  heading: string;
  mediaType: MediaType;
  /** Narrows the hero to anime, the way the rows below are already narrowed. */
  animeOnly?: boolean;
  rails: HomeRail[];
  /**
   * The ranked row's heading, where the section has a trending feed that means what the row says.
   *
   * Omitted for anime on purpose: TMDB's trending list is per media type and cannot be filtered, so
   * a "Top 10 Anime" built from it would be the top ten *series* with the non-anime struck out —
   * a ranking of a list it never ranked. Anime takes `trendingAnime` below instead, which draws the
   * same feed without numbering it, and so says "these are trending" without claiming positions.
   */
  trendingTitle?: string;
  /** The network tiles, for the one section where TMDB's `with_networks` means anything. */
  networkTiles?: HomeNetworkTile[];
  /**
   * Today's trending series, already narrowed to anime on the server.
   *
   * The anime section's answer to the Top 10 the other two carry. It cannot use
   * `trendingTitle` above, because that row is TMDB's ranking taken whole and
   * this one is that ranking with most of it struck out — see `TrendingAnimeRail`.
   */
  trendingAnime?: TrendingItem[];
}

export function SectionRails({
  heading,
  mediaType,
  animeOnly,
  rails,
  trendingTitle,
  networkTiles,
  trendingAnime,
}: SectionRailsProps) {
  return (
    <div>
      {/* The page's name, hidden because on screen the hero's artwork already is the headline —
          and the title over that artwork is a caption, not a heading, or whatever is trending
          would be competing with the section for the page's name. */}
      <h1 className="sr-only">{heading}</h1>

      {/* The hero sits inside the provider, not above it: it publishes what it is featuring so the
          rows below drop those titles, and a row outside the provider claims nothing at all. */}
      <ShownTitlesProvider>
        {/* The navbar floats over the hero's artwork on purpose. With trending down the hero draws
            nothing at all, so this minimum stands in for it: together with the rows' own `pt-8` it
            clears the navbar pill by the same margin every other route does. */}
        <div className="min-h-16 sm:min-h-20">
          <Hero order={ORDER.hero} mediaType={mediaType} animeOnly={animeOnly} rankedBelow={Boolean(trendingTitle)} />
        </div>

        {/* `space-y` rather than a flex gap: a row that fails to load draws nothing, and its
            margins then collapse instead of leaving a hole where the row would have been. */}
        <div className="mx-auto max-w-[1600px] space-y-10 px-4 pb-16 pt-8 sm:space-y-12 sm:px-6 lg:px-10">
          {/* No `order`: it shows no titles, so there is nothing for the registry to arbitrate. */}
          {networkTiles?.length ? <NetworkRail title="By Network" tiles={networkTiles} /> : null}

          {/* No "See all": this row's destination is the page it is already on. */}
          {trendingTitle ? <TrendingRail order={ORDER.top} title={trendingTitle} mediaType={mediaType} /> : null}

          {trendingAnime?.length ? (
            <TrendingAnimeRail order={ORDER.trendingAnime} title="Trending Now" items={trendingAnime} />
          ) : null}

          {rails.map((rail, index) => (
            <DiscoverRail key={rail.title} order={index + ORDER.firstDiscover} {...rail} />
          ))}
        </div>
      </ShownTitlesProvider>
    </div>
  );
}
