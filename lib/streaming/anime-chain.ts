import "server-only";

import { unstable_cache } from "next/cache";

import type { AnimeChainEntry } from "./vidsrc";

/**
 * TMDB's episode numbers and AniList's, and why they disagree.
 *
 * TMDB files a long-running anime as one show with one ever-growing season:
 * Tokyo Revengers is series 105009, season 1, sixty-three episodes. AniList
 * files the same run as a chain of separate entries, one per cour — 120120 is
 * the first twenty-four episodes and nothing more, and the Christmas Showdown
 * arc that follows is a sequel entry with its own id and its own episode 1.
 *
 * vidnest is keyed by an AniList id AND by that entry's own episode number, so
 * passing the TMDB episode straight through asks 120120 for an episode 27 it
 * does not have, and the player comes up empty. That is the whole bug behind
 * /watch/tv/105009?season=1&episode=27.
 *
 * The one number both sides agree on is the ABSOLUTE episode — how far into the
 * whole run you are. Episode 27 of TMDB's season is the 27th episode aired, and
 * walking the AniList chain (24, then 13, then 13, then 13) puts the 27th in the
 * second entry, as its episode 3. That is what this module computes.
 *
 * It is also why the fix cannot be a per-season lookup: ani.zip answers one
 * AniList entry per TMDB id and nothing about the rest of the run, and AniList
 * splits cours where TMDB does not split seasons (Attack on Titan's TMDB season
 * 3 is two AniList entries). Absolute numbering is indifferent to where either
 * side draws its season lines, which is what makes it the right bridge.
 */

const ANILIST_ENDPOINT = "https://graphql.anilist.co";
const WEEK = 60 * 60 * 24 * 7;

/**
 * AniList answers a client that identifies itself as nothing with 403. This
 * names the application and nothing else — no viewer, no title, no id of any
 * kind travels in this header.
 */
const USER_AGENT = "ChillFlixVibes/1.0";

/** A circular or runaway relations graph never costs more than this many requests. */
const MAX_CHAIN_LENGTH = 16;

/**
 * The formats that carry the numbered run. A recap film, a side OVA and a music
 * video are all SEQUEL-adjacent relations on AniList, and counting one of them
 * would shift every entry after it by its episode count — which is worse than
 * not walking at all, because it misses silently rather than visibly.
 */
const CHAIN_FORMATS = new Set(["TV", "TV_SHORT", "ONA"]);

const CHAIN_QUERY = `
  query ($id: Int) {
    Media(id: $id, type: ANIME) {
      id
      idMal
      episodes
      relations {
        edges {
          relationType
          node { id type format episodes }
        }
      }
    }
  }
`;

interface AniListNode {
  id: number;
  type?: string | null;
  format?: string | null;
}

interface AniListMedia {
  id: number;
  /** This entry's MyAnimeList id, which megaplay accepts in place of the AniList one. */
  idMal?: number | null;
  episodes?: number | null;
  relations?: { edges?: { relationType?: string | null; node?: AniListNode | null }[] | null } | null;
}

interface AniZipEpisode {
  seasonNumber?: number | null;
  episodeNumber?: number | null;
}

/**
 * Where one cour sits in TVDB's seasons, which is how the TMDB-keyed players
 * index anime (see `atTvdbPosition`).
 *
 * ani.zip answers per AniList entry — asking it by TMDB or TVDB id returns only
 * the first cour of the run — so this is one request per entry in the chain.
 *
 * Only a cour whose episodes run consecutively inside a single TVDB season is
 * reported. That covers every run checked (Tokyo Revengers, Attack on Titan,
 * Frieren), and the alternative for an irregular one is a pair of numbers that
 * is confidently wrong; returning nothing instead leaves the viewer's own
 * season and episode in place, which is where this started.
 */
async function fetchTvdbRange(anilistId: number): Promise<{ tvdbSeason?: number; tvdbStart?: number }> {
  try {
    const res = await fetch(`https://api.ani.zip/mappings?anilist_id=${anilistId}`, {
      next: { revalidate: WEEK },
    });
    if (!res.ok) return {};

    const episodes: Record<string, AniZipEpisode> = (await res.json())?.episodes ?? {};
    const numbered = Object.entries(episodes)
      .filter(([key]) => /^\d+$/.test(key))
      .map(([key, value]) => ({ local: Number(key), season: value?.seasonNumber, episode: value?.episodeNumber }))
      .filter((entry) => typeof entry.season === "number" && typeof entry.episode === "number")
      .sort((a, b) => a.local - b.local);

    const first = numbered[0];
    if (!first) return {};

    // Every episode in the same season, and numbered one after another from the
    // first — the shape `tvdbSeason` + `tvdbStart` can actually express.
    const regular = numbered.every(
      (entry, index) => entry.season === first.season && entry.episode === (first.episode as number) + index,
    );
    return regular ? { tvdbSeason: first.season as number, tvdbStart: first.episode as number } : {};
  } catch {
    return {};
  }
}

/** One entry, and the id of the entry that continues it. `null` when AniList cannot be reached. */
async function fetchEntry(
  anilistId: number,
): Promise<{ episodes: number; malId: number | null; sequelId: number | null } | null> {
  try {
    const res = await fetch(ANILIST_ENDPOINT, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
        "user-agent": USER_AGENT,
      },
      body: JSON.stringify({ query: CHAIN_QUERY, variables: { id: anilistId } }),
      cache: "no-store",
    });
    if (!res.ok) return null;

    const media: AniListMedia | null = (await res.json())?.data?.Media ?? null;
    if (!media) return null;

    const sequel = (media.relations?.edges ?? [])?.find(
      (edge) => edge?.relationType === "SEQUEL" && edge.node?.type === "ANIME" && CHAIN_FORMATS.has(edge.node?.format ?? ""),
    );
    return { episodes: media.episodes ?? 0, malId: media.idMal ?? null, sequelId: sequel?.node?.id ?? null };
  } catch {
    return null;
  }
}

/**
 * The run that starts at `rootAnilistId`, in order, each entry with its episode
 * count. The root alone when it has no sequel, and an empty list when AniList
 * cannot be reached — callers treat that as "no remapping" rather than as an
 * error, which leaves them exactly where they were before this existed.
 *
 * GraphQL is POST, which Next's Data Cache does not store, so the memoising is
 * done here instead: a cour that has finished airing does not change length, so
 * a week is a conservative life for it.
 */
export const getAnimeChain = unstable_cache(
  async (rootAnilistId: number): Promise<AnimeChainEntry[]> => {
    const chain: AnimeChainEntry[] = [];
    const seen = new Set<number>();
    let current: number | null = rootAnilistId;

    while (current && !seen.has(current) && chain.length < MAX_CHAIN_LENGTH) {
      seen.add(current);
      const entry = await fetchEntry(current);
      // A chain that breaks halfway is still worth what was walked: the early
      // episodes map correctly and the later ones fall back, which beats
      // discarding a good prefix because the tail could not be reached.
      if (!entry) break;
      chain.push({ anilistId: current, episodes: entry.episodes, malId: entry.malId });
      current = entry.sequelId;
    }

    // Independent of one another, so one round trip rather than one per cour.
    const tvdb = await Promise.all(chain.map((entry) => fetchTvdbRange(entry.anilistId)));
    return chain.map((entry, index) => ({ ...entry, ...tvdb[index] }));
  },
  ["anime-chain"],
  { revalidate: WEEK, tags: ["anime-chain"] },
);
