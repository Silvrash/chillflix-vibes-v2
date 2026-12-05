/**
 * Embed-URL builders for the streaming providers. Playback is delivered as an
 * <iframe> pointing at these embed pages, so the web app simply needs the URL.
 *
 * vidlink.pro leads the film and TV lineups, on a report from the field that it
 * carries more titles than vidsrc-embed. Nothing here can check that, so treat
 * it as the reason for the order rather than as a property of the provider.
 *
 * What IS checkable: it serves Japanese (subbed) audio for anime from its /tv
 * endpoint, and it is the only provider that emits the PLAYER_EVENT messages
 * WatchView listens for, so auto-advance works on whichever lineups it leads.
 * That is the film and TV lineups only — anime leads with vidnest, which sends
 * no such message, so an anime episode does not advance on its own.
 *
 * The vidsrc domains are kept as fallback servers.
 */

const LANGUAGE = "en";

export interface StreamOptions {
  /**
   * Currently ignored by every provider: vidlink is the only one that ever read
   * it, and passing it made playback start MUTED, which is worse than not
   * autostarting at all. Callers still pass it, so the intent survives if the
   * provider ever separates the two.
   */
  autoplay?: boolean;
  /**
   * Where to start, in seconds. vidlink's documented `startAt`, and the only
   * seek any film or series provider offers: it is read when the embed loads,
   * so moving an already-running player with it means reloading the frame.
   *
   * Their docs add that it "cannot replace saved progress" — vidlink restores
   * its own stored position for a title this viewer has played before, and
   * that wins. So this is a request, not a guarantee, and nothing should
   * assume the player ended up where it was asked to go.
   */
  startAt?: number;
}

export interface StreamServer {
  /**
   * The provider, not the slot it occupies: `vidlink` names vidlink.pro
   * wherever it lands in a lineup. Stored preferences and `/embed`'s `?player=`
   * are keyed by this, which is what lets anime — leading with vidnest where
   * everything else leads with vidlink — be told apart from a general lineup
   * instead of both reading as "the first one".
   *
   * The same strings are spelled out in the TV app's `data/Streams.kt` and the
   * Mac app's `Data/Catalogue.swift`; they are a wire format between the three.
   */
  id: string;
  /** What the viewer sees: the slot, not the provider behind it. */
  name: string;
  /**
   * Set where this provider numbers an anime's seasons TVDB's way rather than
   * TMDB's — see `atTvdbPosition`. It is a property of the provider, not of the
   * lineup, so it travels with the entry wherever the entry is used.
   *
   * The vidsrc family does: it files Tokyo Revengers as four seasons, where TMDB
   * files one of sixty-three episodes, so its episode 27 is /105009/2/3.
   * vidlink does not — its documented contract is a TMDB id with TMDB's own
   * season and episode, and it labels back what it was asked for ("S1 E5").
   */
  tvdbSeasons?: boolean;
  getMovieLink: (tmdbId: number | string, opts?: StreamOptions) => string;
  getEpisodeLink: (tmdbId: number | string, season: number | string, episode: number | string, opts?: StreamOptions) => string;
}

/**
 * Where a provider sits in a lineup, and 0 when this lineup has no such
 * provider — a preference for vidnest carried onto a film, or for vidsrc.to
 * onto the shorter movie lineup that drops it.
 *
 * Falling back to the first player rather than to nothing is the rule the TV
 * app already follows (`players.indexOfFirst { … }.coerceAtLeast(0)` in
 * `player/PlayerActivity.kt`), and the surfaces have to agree: a preference
 * that resolved differently here would play a title on a different provider
 * depending on which one opened it.
 */
export function serverIndexById(servers: StreamServer[], id: string | null | undefined) {
  const index = servers.findIndex((server) => server.id === id);
  return index < 0 ? 0 : index;
}

// vidlink player options (see vidlink.pro docs): match the app accent, and
// autostart playback when requested. "Play next" is handled by WatchView via the
// player's `ended` event rather than vidlink's in-iframe button, so our episode
// state stays in sync with what is playing.
function vidlinkOpts(opts?: StreamOptions) {
  const searchParams = new URLSearchParams(
    "primaryColor=2563eb&secondaryColor=a2a2a2&iconColor=eefdec&icons=vid&player=jw&title=true&poster=true&nextbutton=true",
  );
  // autoplay makes it start on mute
  // if (opts?.autoplay) searchParams.append("autoplay", "true");
  // Whole seconds: the parameter is read off the URL, and a fractional one
  // would change the embed address on every render, reloading the frame.
  if (typeof opts?.startAt === "number" && opts.startAt > 0) {
    searchParams.append("startAt", String(Math.round(opts.startAt)));
  }
  return searchParams.toString();
}

export const vidLink: StreamServer = {
  id: "vidlink",
  name: "Main Player",
  getMovieLink: (tmdbId, opts) => `https://vidlink.pro/movie/${tmdbId}?${vidlinkOpts(opts)}`,
  getEpisodeLink: (tmdbId, season, episode, opts) =>
    `https://vidlink.pro/tv/${tmdbId}/${season}/${episode}?${vidlinkOpts(opts)}`,
};

export const vidSrcMe: StreamServer = {
  id: "vidsrc-embed",
  name: "Alternate Player",
  tvdbSeasons: true,
  getMovieLink: (tmdbId) => `https://vidsrc-embed.ru/embed/movie?tmdb=${tmdbId}&ds_lang=${LANGUAGE}`,
  getEpisodeLink: (tmdbId, season, episode) =>
    `https://vidsrc-embed.ru/embed/tv?tmdb=${tmdbId}&season=${season}&episode=${episode}&ds_lang=${LANGUAGE}`,
};

export const vidSrcTo: StreamServer = {
  id: "vidsrc-to",
  name: "Backup Player",
  tvdbSeasons: true,
  getMovieLink: (tmdbId) => `https://vidsrc.to/embed/movie/${tmdbId}?ds_lang=${LANGUAGE}`,
  getEpisodeLink: (tmdbId, season, episode) => `https://vidsrc.to/embed/tv/${tmdbId}/${season}/${episode}?ds_lang=${LANGUAGE}`,
};

export const STREAM_SERVERS: StreamServer[] = [vidLink, vidSrcMe, vidSrcTo];

// Movies use the two most reliable players only (vidsrc.to is dropped here).
// vidlink leads: it carries the widest film catalogue of the three.
export const MOVIE_SERVERS: StreamServer[] = [vidLink, vidSrcMe];

/**
 * vidnest's two anime endpoints, which take the same arguments and differ only
 * in the sources behind them: `/anime` aggregates several, `/animepahe` scrapes
 * the one site. Independent of each other, which is the point of carrying both
 * — when a title is missing from one it is often on the other, and neither can
 * be stood in for by the TMDB-keyed players, which frequently lack anime
 * outright.
 *
 * Both numbers in the URL are AniList's, not TMDB's. `episodeOverride` is how
 * the caller supplies the second one: AniList counts episodes within a single
 * cour, so on a run TMDB files as one long season the TMDB episode is the wrong
 * number to send — see `resolveChainEpisode`. Without an override the TMDB
 * episode is passed through, which is correct for the single-cour shows that
 * are the common case and is what every caller did before the override existed.
 */
function vidnestAnimeSource(
  id: string,
  name: string,
  path: "anime" | "animepahe",
  anilistId: number,
  episodeOverride?: number,
): StreamServer {
  const at = (episode: number | string) => `https://vidnest.fun/${path}/${anilistId}/${episode}/sub`;
  return {
    id,
    name,
    getMovieLink: () => at(1),
    getEpisodeLink: (_tmdbId, _season, episode) => at(episodeOverride ?? episode),
  };
}

/** vidnest's aggregated anime sources, behind megaplay and animepahe. */
export function vidnestAnime(anilistId: number, episodeOverride?: number): StreamServer {
  return vidnestAnimeSource("vidnest", "Backup Player", "anime", anilistId, episodeOverride);
}

/** vidnest's animepahe sources, the second of the three anime-native slots. */
export function vidnestAnimePahe(anilistId: number, episodeOverride?: number): StreamServer {
  return vidnestAnimeSource("animepahe", "Alternate Player", "animepahe", anilistId, episodeOverride);
}

/**
 * megaplay.buzz, a third anime-native source, over the HiAnime/Anikoto library.
 *
 * It offers the episode three ways — by its own catalogue id, by MAL id, or by
 * AniList id — and the AniList form is taken because that is the id this app
 * has already resolved down to the cour (see `resolveChainEpisode`), so the
 * episode number means the same thing it means to the two vidnest endpoints.
 *
 * Two things to know about it. It refuses to load outside an iframe ("Direct
 * Access to Embed Links are Disabled"), so it can only be judged by embedding
 * it, never by opening the URL — and a page of theirs that loads is not yet a
 * stream, since the player fetches its sources after that. What settles it is
 * the `time` events it posts to the parent window once it is really playing.
 *
 * The other thing is coverage: their own documentation warns that not every
 * title is mapped to an AniList id yet. It leads the lineup regardless, so the
 * two vidnest endpoints behind it are what catch the titles it has not mapped.
 */
export function megaplayAnime(anilistId: number, episodeOverride?: number): StreamServer {
  return {
    id: "megaplay",
    name: "Main Player",
    getMovieLink: () => `https://megaplay.buzz/stream/ani/${anilistId}/1/sub`,
    getEpisodeLink: (_tmdbId, _season, episode) =>
      `https://megaplay.buzz/stream/ani/${anilistId}/${episodeOverride ?? episode}/sub`,
  };
}

/**
 * One AniList entry of a run — one cour — as `/api/anime-id` reports it.
 *
 * Three numberings meet in this object, because the three players disagree about
 * what an anime episode is called:
 *
 *   - `anilistId` + position within `episodes` is what vidnest wants.
 *   - `tvdbSeason` / `tvdbStart` is what the TMDB-keyed players want. They take a
 *     TMDB id but index anime by TVDB's seasons, which split a run where TMDB
 *     does not: vidsrc.to asks for Tokyo Revengers episode 27 as /105009/2/3,
 *     while TMDB files that same episode as season 1 episode 27.
 *   - the TMDB season and episode is what the viewer is actually looking at, and
 *     is the input both of the above are derived from.
 *
 * `tvdbStart` is the TVDB episode number this cour opens on, and it is not always
 * 1: Attack on Titan's fourth AniList entry is TVDB season 3 episodes 13 to 22.
 */
export interface AnimeChainEntry {
  anilistId: number;
  episodes: number;
  /** The TVDB season this cour's episodes sit in, when they all sit in one. */
  tvdbSeason?: number;
  /** The TVDB episode number of this cour's first episode. */
  tvdbStart?: number;
}

/** Where one episode lives, in each numbering a player might ask for it in. */
export interface AnimePosition {
  /** The AniList entry holding this episode. */
  anilistId: number;
  /** Its number within that entry. */
  episode: number;
  /** Its TVDB season and episode, where ani.zip knew them. */
  tvdb?: { season: number; episode: number };
}

/**
 * How far into the whole run a TMDB season/episode falls, counting from 1.
 *
 * The seasons list is TMDB's own, so this works whether a show is one season of
 * sixty-three episodes or four seasons that add up to the same — which is the
 * point, because AniList splits cours on neither of those lines.
 *
 * Season 0 is the specials season and sits outside the numbered run entirely:
 * there is no absolute position for a special, so its episode is returned
 * untouched and `resolveChainEpisode` is left to decline it.
 */
export function absoluteEpisode(
  seasons: { season_number: number; episode_count: number }[] | undefined,
  season: number,
  episode: number,
): number {
  if (season <= 1 || !seasons?.length) return episode;
  const before = seasons
    .filter((entry) => entry.season_number >= 1 && entry.season_number < season)
    .reduce((total, entry) => total + (entry.episode_count || 0), 0);
  return before + episode;
}

/**
 * Which AniList entry holds a given absolute episode, and its number there.
 *
 * `null` means "do not remap": the chain is unknown, or the episode falls past
 * the end of it. Past the end is the case worth being careful about — a show
 * still airing, or a TMDB season that counts specials AniList does not, puts the
 * target beyond the last entry, and guessing there would send a viewer to a
 * confidently wrong episode. Declining instead leaves the TMDB episode in place,
 * which is where this started: visibly empty rather than quietly wrong.
 *
 * An entry with no announced episode count (0, for a run mid-broadcast) ends the
 * walk for the same reason: everything after it would be shifted by an unknown
 * amount.
 */
export function resolveChainEpisode(chain: AnimeChainEntry[] | undefined, absolute: number): AnimePosition | null {
  if (!chain?.length || absolute < 1) return null;
  let counted = 0;
  for (const entry of chain) {
    if (entry.episodes <= 0) return null;
    if (absolute <= counted + entry.episodes) {
      const episode = absolute - counted;
      return {
        anilistId: entry.anilistId,
        episode,
        // Only when ani.zip gave this cour a TVDB season. Without one the
        // TMDB-keyed players keep the season and episode the viewer chose,
        // which is right wherever TMDB and TVDB already agree — and they
        // usually do; Tokyo Revengers is the shape that needs this.
        tvdb:
          entry.tvdbSeason !== undefined && entry.tvdbStart !== undefined
            ? { season: entry.tvdbSeason, episode: entry.tvdbStart + episode - 1 }
            : undefined,
      };
    }
    counted += entry.episodes;
  }
  return null;
}

/**
 * Server lineup for anime: the three AniList-keyed sources lead, then vidlink as
 * the one general-catalogue fallback. Falls back to the standard lineup when the
 * AniList id is unknown.
 *
 * The anime-native three go first because they are keyed by the AniList entry
 * and so address an anime episode exactly. The TMDB-keyed players are the ones
 * that go missing on anime — vidlink has no Tokyo Revengers past its first cour
 * under either numbering — so only one of them is kept here, and vidsrc-embed
 * and vidsrc.to are both left out. Four is also as many as the picker reads as
 * one row of pills on a phone.
 *
 * Both dropped players are still reached by an anime title whose AniList id
 * never resolves, which falls through to STREAM_SERVERS with TMDB numbering.
 *
 * Reordering this array is all it takes to change the running order, but the
 * slot names travel with the providers rather than with the positions, so a
 * provider that moves has to be renamed where it is built. The ids never move:
 * the name is the slot, the id is the provider, and a stored "last player used"
 * follows the id.
 *
 * `episodeOverride` reaches the three AniList-keyed sources and not vidlink,
 * which is the shape of the problem: vidlink is keyed by TMDB id, season and
 * episode, so it already answers the number the viewer is on. Only a player
 * addressing a single cour needs the run re-counted for it.
 */
export function getAnimeServers(anilistId: number | null, position?: AnimePosition): StreamServer[] {
  if (!anilistId) return STREAM_SERVERS;
  const entry = position?.anilistId ?? anilistId;
  return [
    megaplayAnime(entry, position?.episode),
    vidnestAnimePahe(entry, position?.episode),
    vidnestAnime(entry, position?.episode),
    atTvdbPosition({ ...vidLink, name: "Extra Player" }, position?.tvdb),
  ];
}

/**
 * A TMDB-keyed player, asked for the TVDB season and episode instead of the one
 * the viewer picked.
 *
 * These players take the TMDB id — so the show is right — but number anime
 * episodes TVDB's way, and TMDB files a long run as one growing season where
 * TVDB splits it per cour. Left alone, Tokyo Revengers episode 27 is requested
 * as /105009/1/27, a season-1 episode 27 that does not exist for them either.
 *
 * Wrapped rather than rebuilt so each provider keeps its own id, name and query
 * string: only the two numbers change.
 */
function atTvdbPosition(server: StreamServer, tvdb?: { season: number; episode: number }): StreamServer {
  // Only the providers that actually number anime this way. Applied to the
  // others it is the same bug the other way round: vidlink has Tokyo Revengers
  // episode 5 at /105009/1/5 and nothing at all at /105009/2/3.
  if (!tvdb || !server.tvdbSeasons) return server;
  return {
    ...server,
    getEpisodeLink: (tmdbId, _season, _episode, opts) => server.getEpisodeLink(tmdbId, tvdb.season, tvdb.episode, opts),
  };
}
