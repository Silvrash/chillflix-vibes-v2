"use client";

import { MediaRail } from "@/components/media/MediaRail";
import { MediaType, type TrendingItem } from "@/lib/tmdb/queries";
import { withPoster } from "./rail-items";
import { useUnshownItems } from "./shown-titles";

export interface TrendingAnimeRailProps {
  title: string;
  /** Already fetched and narrowed on the server — see `getTrendingAnime`. */
  items: TrendingItem[];
  /** This row's claim on a title another row drew: lowest `order` keeps it. */
  order: number;
  href?: string;
}

/**
 * What is trending right now on the anime page.
 *
 * The row arrives with its titles already in its props rather than fetching them
 * itself, because narrowing /trending to anime takes several requests (see
 * `getTrendingAnime`) and doing that from the browser would leave the top of the
 * page empty until they all landed. The server has them when it renders the HTML.
 *
 * Unranked, unlike the Top 10 the other two sections carry. TMDB ranked these
 * among every series it has, so their order here is real but their positions are
 * not: numbering them 1 to 10 would claim a ranking of anime that nobody made.
 * That is also why this row dedupes like any other instead of claiming first —
 * it is not making a claim about positions that losing a title would falsify.
 */
/** As many as the row can hold. Trending narrowed to anime rarely reaches it. */
const MAX_ITEMS = 20;

export function TrendingAnimeRail({ title, items, order, href }: TrendingAnimeRailProps) {
  // `useUnshownItems`, not `useClaimItems`: this row both claims its titles and gives up the ones a
  // row above it already drew — the hero, which picks from this same feed and would otherwise be
  // repeated as the row's first poster.
  const drawable = useUnshownItems(order, MediaType.tv, withPoster(items), MAX_ITEMS);

  // Nothing trending is anime today, the fetch failed, or every title is drawn above: the page is
  // still a page.
  if (!drawable.length) return null;

  return <MediaRail title={title} href={href} items={drawable} />;
}
