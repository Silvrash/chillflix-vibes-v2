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

/**
 * The relations of one entry, for when ani.zip has answered with the wrong one.
 *
 * Kept apart from CHAIN_QUERY because it asks a different question: that one
 * walks forwards along SEQUEL to build a run, this one looks sideways for the
 * run a stray entry belongs to.
 */
const RELATIONS_QUERY = `
  query ($id: Int) {
    Media(id: $id, type: ANIME) {
      id
      format
      relations {
        edges {
          relationType
          node { id type format episodes }
        }
      }
    }
  }
`;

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
  format?: string | null;
  /** Only `native` is read, and only by `findByNativeTitle` — see why there. */
  title?: { native?: string | null } | null;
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
 *
 * Throws when ani.zip fails, like every lookup here: the answers below are kept
 * for a week, and an outage is not an answer. A 404 is one — no row for this entry.
 */
async function fetchTvdbRange(anilistId: number): Promise<{ tvdbSeason?: number; tvdbStart?: number }> {
  const res = await fetch(`https://api.ani.zip/mappings?anilist_id=${anilistId}`, {
    next: { revalidate: WEEK },
  });
  if (res.status === 404) return {};
  if (!res.ok) throw new Error(`ani.zip answered ${res.status}`);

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
}

/**
 * One AniList entry, or `null` where AniList has none by that id — it answers
 * 404 for those. Throws on everything else that is not an answer, which is what
 * keeps a rate limit out of the week-long caches below.
 */
async function fetchMedia(query: string, id: number): Promise<AniListMedia | null> {
  const res = await fetch(ANILIST_ENDPOINT, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json", "user-agent": USER_AGENT },
    body: JSON.stringify({ query, variables: { id } }),
    cache: "no-store",
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`AniList answered ${res.status}`);
  return (await res.json())?.data?.Media ?? null;
}

/** One entry, and the id of the entry that continues it. */
async function fetchEntry(
  anilistId: number,
): Promise<{ episodes: number; malId: number | null; sequelId: number | null } | null> {
  const media = await fetchMedia(CHAIN_QUERY, anilistId);
  if (!media) return null;

  const sequel = (media.relations?.edges ?? [])?.find(
    (edge) => edge?.relationType === "SEQUEL" && edge.node?.type === "ANIME" && CHAIN_FORMATS.has(edge.node?.format ?? ""),
  );
  return { episodes: media.episodes ?? 0, malId: media.idMal ?? null, sequelId: sequel?.node?.id ?? null };
}

/** Carries what was walked before a lookup failed out past the cache, which stores nothing that throws. */
class IncompleteChainError extends Error {
  constructor(readonly chain: AnimeChainEntry[]) {
    super("The anime chain could not be read to its end");
  }
}

/**
 * GraphQL is POST, which Next's Data Cache does not store, so the memoising is
 * done here instead: a cour that has finished airing does not change length, so
 * a week is a conservative life for it.
 */
const readWholeChain = unstable_cache(
  async (rootAnilistId: number): Promise<AnimeChainEntry[]> => {
    const chain: AnimeChainEntry[] = [];
    const seen = new Set<number>();
    let current: number | null = rootAnilistId;
    let complete = true;

    while (current && !seen.has(current) && chain.length < MAX_CHAIN_LENGTH) {
      seen.add(current);
      try {
        const entry = await fetchEntry(current);
        if (!entry) break;
        chain.push({ anilistId: current, episodes: entry.episodes, malId: entry.malId });
        current = entry.sequelId;
      } catch {
        complete = false;
        break;
      }
    }

    // Independent of one another, so one round trip rather than one per cour.
    const tvdb = await Promise.all(
      chain.map((entry) =>
        fetchTvdbRange(entry.anilistId).catch(() => {
          complete = false;
          return {};
        }),
      ),
    );
    const read = chain.map((entry, index) => ({ ...entry, ...tvdb[index] }));
    if (!complete) throw new IncompleteChainError(read);
    return read;
  },
  // Versioned because the answers outlive a deploy: the empty and half-walked
  // chains stored when a failure still counted as an answer would otherwise be
  // served for the rest of their week.
  ["anime-chain", "v2"],
  { revalidate: WEEK, tags: ["anime-chain"] },
);

/**
 * The run that starts at `rootAnilistId`, in order, each entry with its episode
 * count. The root alone when it has no sequel.
 *
 * Never throws. A chain that breaks halfway is still worth what was walked: the
 * early episodes map correctly and the later ones fall back, which beats
 * discarding a good prefix because the tail could not be reached. `complete`
 * says which of the two this is, so a caller that caches its own answer can
 * leave a partial one out.
 */
export async function getAnimeChain(rootAnilistId: number): Promise<{ chain: AnimeChainEntry[]; complete: boolean }> {
  try {
    return { chain: await readWholeChain(rootAnilistId), complete: true };
  } catch (error) {
    return { chain: error instanceof IncompleteChainError ? error.chain : [], complete: false };
  }
}

/**
 * The formats a numbered run is told in. A SPECIAL, an OVA or a MOVIE is not
 * one, however much it belongs to the same show.
 */
export const RUN_FORMATS = CHAIN_FORMATS;

/**
 * Which relation leads from a stray entry back to the run it belongs to, in the
 * order they are trusted.
 *
 * PARENT is the plain statement of it. ALTERNATIVE is what AniList actually
 * uses for the case this exists to fix — the Jump Festa short is filed as an
 * alternative version of the Black Clover series, not as its child. SIDE_STORY
 * is last and is the loosest of the three, so it only decides when neither of
 * the others answered.
 *
 * SEQUEL and PREQUEL are deliberately absent. They relate two runs to each
 * other rather than a stray to its run, and following one would land a viewer
 * in a neighbouring season that looks right and is not.
 */
const PARENT_RELATIONS = ["PARENT", "ALTERNATIVE", "SIDE_STORY"];

/**
 * The numbered run a side entry belongs to, or null if there is no clear one.
 *
 * ani.zip maps a TMDB id to a single AniList entry, and for some shows it picks
 * a side entry instead of the run: `themoviedb_id=73223` — Black Clover, a
 * series of 170 episodes — answers with `black-clover-jump-festa-2016-special`,
 * an OVA of one. Every AniList-keyed player then asks that one-episode short
 * for episode 11 and comes back empty, which is what it did until this existed.
 * Asking ani.zip by the TVDB id instead changes nothing; their index points at
 * the short from both directions.
 *
 * Resolved by id rather than by searching for the title, which is the part that
 * would quietly go wrong: anime titles collide, transliterate several ways, and
 * a near-miss would play a different show without ever looking broken. A
 * relation is a statement AniList itself makes. `findByNativeTitle` below does
 * search, under conditions narrow enough to answer that objection; it is the
 * last resort for a show ani.zip has never heard of, not an alternative here.
 *
 * Only an unambiguous answer is taken. Where a relation type offers more than
 * one run, nothing is returned and the caller keeps what ani.zip said — still
 * wrong, but wrong in the way it already was, rather than newly and invisibly
 * wrong in a different one.
 *
 * Throws when AniList cannot be reached, for the reason `findByNativeTitle` does.
 */
export const getMainEntry = unstable_cache(
  async (anilistId: number): Promise<number | null> => {
    const edges = (await fetchMedia(RELATIONS_QUERY, anilistId))?.relations?.edges ?? [];
    for (const relation of PARENT_RELATIONS) {
      const runs = edges.filter(
        (edge) =>
          edge?.relationType === relation &&
          edge.node?.type === "ANIME" &&
          RUN_FORMATS.has(edge.node?.format ?? "") &&
          edge.node?.id !== anilistId,
      );
      // Exactly one, or it is a guess. Two alternatives of a show are two
      // different runs and nothing here can say which the viewer meant.
      if (runs.length === 1) return runs[0].node?.id ?? null;
      if (runs.length > 1) return null;
    }
    return null;
  },
  ["anime-main-entry", "v2"],
  { revalidate: WEEK, tags: ["anime-chain"] },
);

/**
 * Ten candidates is plenty: AniList ranks an exact-string search first, and the
 * match below is exact, so a title that is not in the first page is not going to
 * be matched by a later one either.
 */
const SEARCH_QUERY = `
  query ($search: String) {
    Page(perPage: 10) {
      media(search: $search, type: ANIME) {
        id
        idMal
        format
        title { native }
      }
    }
  }
`;

const ROMAN = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X"];

/**
 * One spelling for the parts of a native title that are typography, not name.
 *
 * TMDB files Soul Land 2 (228429) as 斗罗大陆Ⅱ绝世唐门 and AniList as
 * 斗罗大陆2绝世唐门: the same title, with the number written two ways. NFKC folds
 * the single-character numeral `Ⅱ` and full-width forms to plain letters, and
 * the numeral then becomes a digit. The number itself is kept, so a second
 * season still never matches the first.
 *
 * A lone I, V or X is left alone, being as likely a letter as a number.
 */
function foldTitle(title: string): string {
  return title
    .normalize("NFKC")
    .replace(/\s+/g, "")
    .replace(
      /(^|[^A-Za-z])(VIII|VII|VI|IV|IX|III|II)(?![A-Za-z])/g,
      (_, before, numeral) => before + (ROMAN.indexOf(numeral) + 1),
    );
}

/**
 * The AniList entry whose native title is `nativeTitle` — the last
 * resort for a show ani.zip has no mapping for at all.
 *
 * Donghua is the case this exists for. ani.zip indexes Japanese anime against
 * TMDB thoroughly and Chinese animation hardly at all: `themoviedb_id=110181`
 * (The God of War Dominates, 702 episodes) and `themoviedb_id=297924` (The
 * Guardian of Daxia) both answer 404, so `anilistId` came back null and every
 * AniList-keyed player was dropped for the TMDB-keyed lineup, which cannot play
 * these shows. AniList knows both perfectly well.
 *
 * `getMainEntry` explains why resolving by title is normally the wrong idea, and
 * that reasoning stands. What makes this narrow enough to be safe is the field:
 * this matches on the NATIVE title, not romaji and not English. TMDB's
 * `original_name` for a donghua is the Chinese title as the studio wrote it, and
 * so is AniList's `title.native` — 武神主宰 against 武神主宰. The failure mode the
 * other comment warns about is a near-miss, and a CJK string either is the same
 * string or it is not; there is no near. Romaji is exactly where the near-misses
 * live ("Wushen Zhuzai" against "Wu Shen Zhu Zai"), and English titles are
 * assigned by whoever licensed the show, so neither is consulted.
 *
 * Three further conditions, each of which has to hold:
 *
 *  - Exact equality, trimmed; failing that, equality once `foldTitle` has
 *    written numerals and widths one way. Never contains, and never AniList's
 *    synonyms: 狐妖小红娘 is a synonym of the 24-episode Japanese broadcast of
 *    Fox Spirit Matchmaker, which is not the run TMDB files under that name.
 *  - A numbered run format, so a recap or a music video cannot answer for a run.
 *  - Exactly one survivor. Two entries sharing a native title are two cours of
 *    something, and nothing here can say which one the viewer meant, so this
 *    returns null and the caller keeps the fallback it already had.
 *
 * Throws when AniList cannot be reached, rather than answering null: a null is
 * cached for a week, so one rate-limited request would otherwise cost a show its
 * anime players for that long. The caller already treats a throw as no match.
 *
 * The caller is expected to have established that the show is anime before
 * asking — this does not check, and a search per unrecognised id would be a
 * waste of someone else's service.
 */
export const findByNativeTitle = unstable_cache(
  async (nativeTitle: string): Promise<{ anilistId: number; malId: number | null } | null> => {
    const wanted = nativeTitle.trim();
    if (!wanted) return null;

    const res = await fetch(ANILIST_ENDPOINT, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json", "user-agent": USER_AGENT },
      body: JSON.stringify({ query: SEARCH_QUERY, variables: { search: wanted } }),
      cache: "no-store",
    });
    if (!res.ok) throw new Error(`AniList search answered ${res.status}`);

    const media: AniListMedia[] = (await res.json())?.data?.Page?.media ?? [];
    const runs = media.filter((entry) => RUN_FORMATS.has(entry?.format ?? ""));
    const exact = runs.filter((entry) => entry.title?.native?.trim() === wanted);
    const matches = exact.length ? exact : runs.filter((entry) => foldTitle(entry.title?.native ?? "") === foldTitle(wanted));
    if (matches.length !== 1) return null;

    return { anilistId: matches[0].id, malId: matches[0].idMal ?? null };
  },
  // Versioned because the answers outlive a deploy: the nulls stored before
  // `foldTitle` existed would otherwise be served for the rest of their week.
  ["anime-native-title", "v2"],
  { revalidate: WEEK, tags: ["anime-chain"] },
);
