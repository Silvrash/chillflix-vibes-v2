import "server-only";

import { MediaType } from "./queries";

/**
 * Server-only TMDB fetchers used by Server Components to prefetch data for SSR
 * hydration. These hit TMDB directly with the bearer token and rely on the
 * Next.js Data Cache (`next: { revalidate, tags }`) so responses are cached
 * across requests/users/deploys and refreshed in the background (ISR / SWR).
 *
 * They return raw TMDB JSON — the exact same shape the `/api/tmdb` proxy
 * returns to the browser — so the values can seed React Query under the same
 * query keys the client hooks use.
 */
const TMDB_BASE_URL = "https://api.themoviedb.org/3";

const HOUR = 3600;
const DAY = 86400;

type Params = Record<string, string | number | boolean | undefined | null>;

async function tmdbFetch<T>(path: string, params: Params, opts: { revalidate: number; tags: string[] }): Promise<T> {
  const token = process.env.TMDB_API_TOKEN;
  if (!token) throw new Error("TMDB_API_TOKEN is not configured on the server.");

  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === "") continue;
    search.set(key, String(value));
  }
  const qs = search.toString();
  const url = `${TMDB_BASE_URL}/${path}${qs ? `?${qs}` : ""}`;

  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}`, accept: "application/json" },
    next: { revalidate: opts.revalidate, tags: opts.tags },
  });

  if (!res.ok) throw new Error(`TMDB request failed (${res.status}) for ${path}`);
  return res.json() as Promise<T>;
}

export function getTrending<T>(mediaType: MediaType, timeWindow: "day" | "week" = "day", page?: number) {
  return tmdbFetch<T>(`trending/${mediaType}/${timeWindow}`, page && page > 1 ? { page } : {}, {
    revalidate: HOUR,
    tags: ["tmdb", "trending"],
  });
}

/**
 * The two conditions that make a series anime here, applied to a list TMDB will
 * not filter for us.
 *
 * Exactly what `animeOnly` puts on a /discover query (see `filterStateToParams`):
 * the animation genre and a Japanese original language. Kept to those two so the
 * trending row below and the category rows beside it mean the same thing by the
 * word — a row that quietly used a wider rule would show titles the rest of the
 * section denies are anime.
 */
const ANIMATION_GENRE = 16;

function isAnime(item: { genre_ids?: number[]; original_language?: string }): boolean {
  return item.original_language === "ja" && Boolean(item.genre_ids?.includes(ANIMATION_GENRE));
}

/**
 * What is trending right now, narrowed to anime.
 *
 * /trending is ranked across all series and takes no filters, so the narrowing
 * has to happen after the fetch — and anime is a small share of that list, so one
 * page of twenty would leave a row of two or three. Hence several pages, taken
 * together and then filtered.
 *
 * Six pages rather than the four that fill a row on their own: the hero reads the
 * same feed and claims what it features, so the row draws from what is left over
 * (see `TrendingAnimeRail`) and needs the slack. The pages are fetched at once and
 * cached by the hour, so the extra two cost the first visitor of the hour little
 * and everyone after them nothing.
 *
 * It is not a Top 10 and is not numbered. The ranking TMDB published is over every
 * series; striking out the non-anime leaves the survivors in that order, which is
 * a meaningful order to read a row in but not one whose positions can be labelled
 * 1 to 10 — the anime ranked first here is not the first-ranked anything.
 *
 * Pages are fetched together and a page that fails is dropped rather than taking
 * the row with it: the row is worth drawing from three pages if the fourth is
 * down, and `getTrending` is cached per page so the failure does not stick.
 */
export async function getTrendingAnime<T extends { genre_ids?: number[]; original_language?: string }>(pages = 6): Promise<T[]> {
  const responses = await Promise.allSettled(
    Array.from({ length: pages }, (_, index) => getTrending<{ results?: T[] }>(MediaType.tv, "day", index + 1)),
  );

  const seen = new Set<unknown>();
  const anime: T[] = [];
  for (const response of responses) {
    if (response.status !== "fulfilled") continue;
    for (const item of response.value.results ?? []) {
      if (!isAnime(item)) continue;
      // TMDB can repeat a title across pages as the ranking shifts under the walk.
      const id = (item as { id?: unknown }).id;
      if (seen.has(id)) continue;
      seen.add(id);
      anime.push(item);
    }
  }
  return anime;
}

export function discover<T>(mediaType: MediaType, params: Params) {
  return tmdbFetch<T>(`discover/${mediaType}`, params, { revalidate: HOUR, tags: ["tmdb", "discover"] });
}

export function getGenres(mediaType: MediaType) {
  return tmdbFetch<{ genres: { id: number; name: string }[] }>(
    `genre/${mediaType}/list`,
    {},
    { revalidate: DAY, tags: ["tmdb", "genres"] },
  );
}

export function getDetails<T>(mediaType: MediaType, id: number, append?: string) {
  return tmdbFetch<T>(
    `${mediaType}/${id}`,
    { append_to_response: append },
    { revalidate: DAY, tags: ["tmdb", "details", `${mediaType}-${id}`] },
  );
}
