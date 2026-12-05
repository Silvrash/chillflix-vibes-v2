export interface Preset {
  name: string;
  filters: Record<string, string | number | boolean>;
}

const currentYear = new Date().getFullYear();
/** Today, as TMDB spells a date. Used to keep unreleased titles out of a "latest" row. */
const TODAY = new Date().toISOString().slice(0, 10);

/**
 * A date this many days back, as TMDB spells it.
 *
 * For the "latest" rows, which filter on `air_date` — the air date of any
 * episode — rather than `first_air_date`, the date the series premiered. A show
 * that started in 2002 and aired an episode last week is new this week to
 * someone following it, and the premiere date cannot say so: Detective Conan
 * and Doraemon are still running, and a row built on `first_air_date` puts
 * neither of them anywhere near a viewer looking for what is on now.
 */
const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);

export const moviePresets: Preset[] = [
  {
    name: "Recommended Movies",
    filters: {
      sort_by: "popularity.desc",
      "vote_average.gte": 7.5,
      "vote_count.gte": 250,
      "popularity.lte": 500,
      "primary_release_date.gte": `${currentYear - 5}-01-01`,
    },
  },
  {
    name: "Popular New Releases",
    filters: {
      sort_by: "popularity.desc",
      "primary_release_date.gte": `${currentYear}-01-01`,
      "vote_count.gte": 500,
    },
  },
  {
    name: "Top Rated Classics",
    filters: {
      sort_by: "vote_average.desc",
      "primary_release_date.lte": `${currentYear - 23}-12-31`,
      "vote_count.gte": 1000,
    },
  },
  {
    name: "Hindi Movies",
    filters: {
      with_original_language: "hi",
      region: "IN",
      sort_by: "popularity.desc",
      "vote_average.gte": 5,
    },
  },
  {
    name: "Family-Friendly Movies",
    filters: {
      with_genres: "10751",
      certification_country: "US",
      "certification.lte": "PG",
      sort_by: "popularity.desc",
    },
  },
  {
    name: "Underrated Hidden Gems",
    filters: {
      sort_by: "vote_average.desc",
      "vote_count.lte": 100,
      "primary_release_date.gte": `${currentYear - 13}-01-01`,
    },
  },
  {
    name: "Action-Packed Thrillers",
    filters: {
      with_genres: "28,53",
      sort_by: "popularity.desc",
      "vote_count.gte": 200,
    },
  },
  {
    name: "Romantic Comedies",
    filters: {
      with_genres: "10749,35",
      sort_by: "release_date.desc",
    },
  },
  {
    name: "Korean Movies",
    filters: {
      with_original_language: "ko",
      region: "KR",
      sort_by: "popularity.desc",
      "vote_average.gte": 6,
    },
  },
  {
    name: "Horror Movies for the Brave",
    filters: {
      with_genres: "27",
      "vote_average.gte": 6.0,
      sort_by: "vote_count.desc",
    },
  },
  {
    name: "Animated Blockbusters",
    filters: {
      with_genres: "16",
      sort_by: "revenue.desc",
    },
  },
  {
    name: "Critically Acclaimed Documentaries",
    filters: {
      with_genres: "99",
      sort_by: "vote_average.desc",
      "vote_count.gte": 200,
    },
  },
  {
    name: "Epic Sci-Fi Adventures",
    filters: {
      with_genres: "878",
      sort_by: "popularity.desc",
      "vote_count.gte": 300,
    },
  },
];

/**
 * Anime categories, for /anime and the anime row on the home page.
 *
 * A separate catalogue rather than tvPresets, because that list read as nonsense once the anime
 * filter was on top of it: "Korean TV Shows" and "Hindi TV Shows" both set `with_original_language`,
 * which wins over the `ja` that makes a series anime at all (see `filterStateToParams`), so those
 * two categories quietly served non-anime under an Anime heading. "Popular Animated TV Shows" was a
 * genre filter the page already applies to everything, and "Classic TV Hits" and "Family TV Shows"
 * named a medium the reader had already chosen.
 *
 * So: no `with_original_language` anywhere below — `animeOnly` supplies `ja` and a preset that set
 * its own would override it — and no `with_genres: "16"`, which `animeOnly` prepends to whatever a
 * category asks for. A genre here is therefore read as "anime AND this", which is what the headings
 * promise.
 *
 * Ordered as they are drawn on the page, newest first: the two things a returning viewer came back
 * for are what has just aired and what is airing now.
 */
export const animePresets: Preset[] = [
  {
    name: "New Episodes",
    filters: {
      sort_by: "popularity.desc",
      // Any episode aired in the last three weeks — a window wide enough to
      // hold a weekly show that slipped a week, narrow enough to mean "now".
      // `air_date.lte` keeps announced-but-unaired episodes out.
      "air_date.gte": daysAgo(21),
      "air_date.lte": TODAY,
      "vote_count.gte": 5,
    },
  },
  {
    name: "Currently Airing",
    filters: {
      sort_by: "popularity.desc",
      "air_date.gte": daysAgo(90),
      "air_date.lte": TODAY,
      "vote_count.gte": 10,
    },
  },
  {
    name: "New Anime This Year",
    filters: {
      sort_by: "popularity.desc",
      // This row really is about premieres, so it is the one that keeps
      // `first_air_date`: a series that started this year.
      "first_air_date.gte": `${currentYear}-01-01`,
      "first_air_date.lte": TODAY,
      "vote_count.gte": 10,
    },
  },
  {
    name: "Recommended Anime",
    filters: {
      sort_by: "popularity.desc",
      "vote_average.gte": 7.5,
      "vote_count.gte": 100,
      "popularity.lte": 500,
      "first_air_date.gte": `${currentYear - 5}-01-01`,
    },
  },
  {
    name: "Top Rated Anime",
    filters: {
      sort_by: "vote_average.desc",
      "vote_count.gte": 300,
    },
  },
  {
    name: "Action & Adventure Anime",
    filters: {
      with_genres: "10759",
      sort_by: "popularity.desc",
      "vote_count.gte": 50,
    },
  },
  {
    name: "Fantasy & Sci-Fi Anime",
    filters: {
      with_genres: "10765",
      sort_by: "popularity.desc",
      "vote_count.gte": 50,
    },
  },
  {
    name: "Comedy Anime",
    filters: {
      with_genres: "35",
      sort_by: "popularity.desc",
      "vote_count.gte": 50,
    },
  },
  {
    name: "Drama Anime",
    filters: {
      with_genres: "18",
      sort_by: "popularity.desc",
      "vote_count.gte": 50,
    },
  },
  {
    name: "Mystery & Crime Anime",
    filters: {
      with_genres: "9648",
      sort_by: "popularity.desc",
      "vote_count.gte": 30,
    },
  },
  {
    name: "Anime for All Ages",
    filters: {
      with_genres: "10762",
      sort_by: "popularity.desc",
      "vote_count.gte": 20,
    },
  },
  {
    name: "Classic Anime",
    filters: {
      sort_by: "vote_average.desc",
      "first_air_date.lte": `${currentYear - 20}-12-31`,
      "vote_count.gte": 50,
    },
  },
  {
    name: "Hidden Gem Anime",
    filters: {
      sort_by: "vote_average.desc",
      "vote_count.lte": 100,
      "vote_count.gte": 10,
      "first_air_date.gte": `${currentYear - 13}-01-01`,
    },
  },
];

export const tvPresets: Preset[] = [
  {
    name: "New Episodes",
    filters: {
      sort_by: "popularity.desc",
      "air_date.gte": daysAgo(21),
      "air_date.lte": TODAY,
      "vote_count.gte": 20,
    },
  },
  {
    name: "Recommended TV Shows",
    filters: {
      sort_by: "popularity.desc",
      "vote_average.gte": 7.5,
      "vote_count.gte": 100,
      "popularity.lte": 500,
      "first_air_date.gte": `${currentYear - 5}-01-01`,
    },
  },
  {
    name: "Trending TV Shows",
    filters: {
      sort_by: "popularity.desc",
      "first_air_date.lte": `${currentYear}-01-01`,
      "vote_count.gte": 500,
    },
  },
  {
    name: "Classic TV Hits",
    filters: {
      sort_by: "vote_average.desc",
      "first_air_date.lte": `${currentYear - 23}-12-31`,
      "vote_count.gte": 100,
    },
  },
  {
    name: "Family TV Shows",
    filters: {
      with_genres: "10751",
      certification_country: "US",
      "certification.lte": "PG",
      sort_by: "popularity.desc",
    },
  },
  {
    name: "Hidden Gem Series",
    filters: {
      sort_by: "vote_average.desc",
      "vote_count.lte": 100,
      "first_air_date.gte": `${currentYear - 13}-01-01`,
    },
  },
  {
    name: "Thrilling Action Shows",
    filters: {
      with_genres: "10759,80",
      sort_by: "popularity.desc",
      "vote_count.gte": 200,
    },
  },
  {
    name: "Romantic Comedies on TV",
    filters: {
      with_genres: "10749,35",
      sort_by: "first_air_date.desc",
    },
  },
  {
    name: "Korean TV Shows",
    filters: {
      with_original_language: "ko",
      region: "KR",
      sort_by: "popularity.desc",
    },
  },
  {
    name: "Hindi TV Shows",
    filters: {
      with_original_language: "hi",
      region: "IN",
      sort_by: "popularity.desc",
      "vote_average.gte": 5,
    },
  },
  {
    name: "Chilling Horror Shows",
    filters: {
      with_genres: "9648,80",
      "vote_average.gte": 6.0,
      sort_by: "vote_count.desc",
    },
  },
  {
    name: "Popular Animated TV Shows",
    filters: {
      with_genres: "16",
      sort_by: "popularity.desc",
    },
  },
  {
    name: "Insightful Documentary Series",
    filters: {
      with_genres: "99",
      sort_by: "vote_average.desc",
      "vote_count.gte": 200,
    },
  },
  {
    name: "Epic Sci-Fi TV Shows",
    filters: {
      with_genres: "10765",
      sort_by: "popularity.desc",
      "vote_count.gte": 300,
    },
  },
];
