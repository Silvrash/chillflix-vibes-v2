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
  /**
   * What the viewer sees. Assigned by `numberLineup` from the entry's position
   * once a lineup is assembled, so a provider literal leaves it empty: the name
   * describes the slot and a provider does not know which slot it will be in.
   */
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
  name: "",
  getMovieLink: (tmdbId, opts) => `https://vidlink.pro/movie/${tmdbId}?${vidlinkOpts(opts)}`,
  getEpisodeLink: (tmdbId, season, episode, opts) => `https://vidlink.pro/tv/${tmdbId}/${season}/${episode}?${vidlinkOpts(opts)}`,
};

/**
 * vidsrc.me, at the address it now redirects to. It was vidsrc-embed.ru until
 * that domain lapsed and began serving a parked page to every viewer who
 * reached this player.
 *
 * The id keeps the old name on purpose: it is the wire format described on
 * `StreamServer.id`, stored in viewers' browsers and shared with the TV and Mac
 * apps, so it names the provider and not its current domain.
 */
export const vidSrcMe: StreamServer = {
  id: "vidsrc-embed",
  name: "",
  tvdbSeasons: true,
  getMovieLink: (tmdbId) => `https://vidsrc.sh/embed/movie?tmdb=${tmdbId}&ds_lang=${LANGUAGE}`,
  getEpisodeLink: (tmdbId, season, episode) =>
    `https://vidsrc.sh/embed/tv?tmdb=${tmdbId}&season=${season}&episode=${episode}&ds_lang=${LANGUAGE}`,
};

export const vidSrcTo: StreamServer = {
  id: "vidsrc-to",
  name: "",
  tvdbSeasons: true,
  getMovieLink: (tmdbId) => `https://vidsrc.to/embed/movie/${tmdbId}?ds_lang=${LANGUAGE}`,
  getEpisodeLink: (tmdbId, season, episode) => `https://vidsrc.to/embed/tv/${tmdbId}/${season}/${episode}?ds_lang=${LANGUAGE}`,
};

/**
 * What the pills are called: Player I, Player II, and so on down the lineup.
 *
 * The name is assigned by position when a lineup is assembled, never stored on
 * a provider, because it describes a slot and not a source. "Main" and "Spare"
 * were a claim about quality that the page cannot actually make — which player
 * is best depends entirely on the title in front of the viewer, and the one
 * called Spare is the only one that works for a good many of them. A numeral
 * says the one true thing: this is the order they will be tried in.
 *
 * It also means `getAnimeServers` can reorder freely without renaming anything.
 *
 * Note it does NOT hide which providers this app uses, and nothing here could:
 * the frame's `src` is the provider's URL, visible to anyone who opens the
 * developer tools or watches the network tab. This is a naming change, not a
 * concealment one.
 */
const NUMERALS = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII"];

export function numberLineup(servers: StreamServer[]): StreamServer[] {
  return servers.map((server, index) => ({ ...server, name: `Player ${NUMERALS[index] ?? index + 1}` }));
}

export const STREAM_SERVERS: StreamServer[] = numberLineup([vidLink, vidSrcMe, vidSrcTo]);

// Movies use the two most reliable players only (vidsrc.to is dropped here).
// vidlink leads: it carries the widest film catalogue of the three.
export const MOVIE_SERVERS: StreamServer[] = numberLineup([vidLink, vidSrcMe]);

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
function vidnestAnimeSource(id: string, path: "anime" | "animepahe", anilistId: number, episodeOverride?: number): StreamServer {
  const at = (episode: number | string) => `https://vidnest.fun/${path}/${anilistId}/${episode}/sub`;
  return {
    id,
    name: "",
    getMovieLink: () => at(1),
    getEpisodeLink: (_tmdbId, _season, episode) => at(episodeOverride ?? episode),
  };
}

/** vidnest's aggregated anime sources, behind megaplay and animepahe. */
export function vidnestAnime(anilistId: number, episodeOverride?: number): StreamServer {
  return vidnestAnimeSource("vidnest", "anime", anilistId, episodeOverride);
}

/** vidnest's animepahe sources, the second of the three anime-native slots. */
export function vidnestAnimePahe(anilistId: number, episodeOverride?: number): StreamServer {
  return vidnestAnimeSource("animepahe", "animepahe", anilistId, episodeOverride);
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
 * title is mapped to an AniList id yet, and the two vidnest endpoints behind it
 * are what catch the titles it has not mapped.
 *
 * It usually leads the lineup, but not always — `getAnimeServers` decides, and
 * whichever address leads is simply Player I, because `numberLineup` names by
 * position and no provider carries a name of its own.
 */
export function megaplayAnime(anilistId: number, episodeOverride?: number): StreamServer {
  return {
    id: "megaplay",
    name: "",
    getMovieLink: () => `https://megaplay.buzz/stream/ani/${anilistId}/1/sub`,
    getEpisodeLink: (_tmdbId, _season, episode) =>
      `https://megaplay.buzz/stream/ani/${anilistId}/${episodeOverride ?? episode}/sub`,
  };
}

/**
 * megaplay again, found by MyAnimeList id instead of AniList id.
 *
 * The same player over the same library; the only thing that changes is which
 * id locates the episode. It earns a slot because of the gap named above — not
 * every title megaplay holds is mapped to an AniList id yet — and that gap is
 * the one way the Main Player comes up empty on a title the provider actually
 * has. A second address costs a pill and resolves exactly those.
 *
 * Measured rather than assumed. Blue Box season 2 episode 1 was loaded in three
 * iframes at once — by megaplay's own catalogue id, by AniList id and by MAL id
 * — with each frame's `time` events attributed to it by `contentWindow`, so one
 * playing frame could not vouch for the others. All three reported the same
 * 1540.12-second duration and agreed on position to within ten milliseconds, so
 * the MAL form is not quietly a different cut, cour or episode.
 *
 * `/stream/mal/<id>/<episode>/sub` is one of the three forms megaplay answers.
 * `/stream/m-2/<id>/…` is not: it returns that site's own 404 page rather than
 * the "can't find the file" page the three real forms share when they are
 * fetched outside an iframe.
 */
export function megaplayAnimeByMal(malId: number, episodeOverride?: number): StreamServer {
  return {
    id: "megaplay-mal",
    name: "",
    getMovieLink: () => `https://megaplay.buzz/stream/mal/${malId}/1/sub`,
    getEpisodeLink: (_tmdbId, _season, episode) => `https://megaplay.buzz/stream/mal/${malId}/${episodeOverride ?? episode}/sub`,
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
  /**
   * This cour's MyAnimeList id, as AniList reports it (`Media.idMal`).
   *
   * Per cour, and that is the whole reason it is carried here rather than read
   * from `/api/anime-id`: that route answers ani.zip's series-level mapping,
   * one id for the entire run. megaplay's MAL form addresses exactly the entry
   * its AniList form does, so handing it the first cour's id for an episode in
   * the second would be the Tokyo Revengers bug again in a different id space.
   */
  malId?: number | null;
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
  /** That entry's MyAnimeList id, where AniList had one for it. */
  malId?: number | null;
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
 * An entry with no announced episode count (0, for a cour mid-broadcast) ends
 * the walk when anything follows it, for the same reason: every later entry
 * would be shifted by an unknown amount. When it is the LAST entry there is
 * nothing after it to be wrong about, so the episode is placed there and the
 * remainder is its number. That case is not an edge — it is most of what people
 * watch week to week. Black Clover season 2 is AniList 195604, RELEASING with
 * no announced count, so every episode of the season this app could otherwise
 * address was being declined and sent to a player keyed by TMDB instead.
 *
 * The remainder cannot be mistaken for an episode the cour does not have: the
 * walk only reaches an entry once the earlier ones have declined the episode,
 * so what is left over is at least 1, and TMDB listing the episode at all is
 * what says it exists.
 */
export function resolveChainEpisode(chain: AnimeChainEntry[] | undefined, absolute: number): AnimePosition | null {
  if (!chain?.length || absolute < 1) return null;
  let counted = 0;
  for (const [index, entry] of chain.entries()) {
    if (entry.episodes <= 0 && index < chain.length - 1) return null;
    if (entry.episodes <= 0 || absolute <= counted + entry.episodes) {
      const episode = absolute - counted;
      return {
        anilistId: entry.anilistId,
        episode,
        malId: entry.malId ?? null,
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
 * Whether the AniList-keyed players can address this episode at all.
 *
 * `resolveChainEpisode` returning null means "do not remap", and the lineup
 * answers that by falling back to the root entry with the viewer's own episode
 * number. For an ordinary single-cour show that is right. For an episode that
 * is demonstrably past the end of the root entry it is not: Black Clover season
 * 2 episode 11 is the 181st episode of a run whose first entry holds 170, so
 * the fallback asks that first entry for its episode 11 — a real episode, from
 * the wrong season, which plays. Quietly wrong is the one outcome this module
 * is written to avoid, so those episodes go to the TMDB-keyed lineup instead,
 * which at least addresses the right show.
 *
 * The narrow condition matters. A cour that is still airing has no announced
 * episode count — AniList reports 0 — and `resolveChainEpisode` stops at it for
 * exactly that reason, which is most of the anime anyone is watching week to
 * week. Those still take the fallback, because an unknown length cannot rule
 * the episode out; only a known length that the episode exceeds can.
 */
export function chainCanAddress(chain: AnimeChainEntry[] | undefined, absolute: number): boolean {
  // Nothing known about the run: unchanged behaviour, which is the whole
  // fallback this guard is narrowing and not a case it means to catch.
  if (!chain?.length) return true;
  if (resolveChainEpisode(chain, absolute)) return true;
  const first = chain[0];
  return first.episodes <= 0 || absolute <= first.episodes;
}

/**
 * Server lineup for anime: the three AniList-keyed sources lead, then megaplay
 * a second time under its MyAnimeList id, then vidlink as the one
 * general-catalogue fallback — or vidlink second, when the ids came from a title
 * search (`unmapped`). Falls back to the standard lineup when the AniList id is
 * unknown.
 *
 * The anime-native three go first because they are keyed by the AniList entry
 * and so address an anime episode exactly. The TMDB-keyed players are the ones
 * that go missing on anime — vidlink has no Tokyo Revengers past its first cour
 * under either numbering — so only one of them is kept here, and vidsrc-embed
 * and vidsrc.to are both left out.
 *
 * The MAL slot sits fourth, behind both vidnest endpoints and ahead of vidlink.
 * It reaches the same library the Main Player does, so it is worth less than an
 * independent source when megaplay simply has no copy of a title — and worth
 * more than vidlink when the only thing missing is megaplay's AniList mapping,
 * which is the case it exists for.
 *
 * Five is what the picker holds. Measured at 375px rather than guessed: the row
 * is 341px of usable width and the five pills ask for exactly 341, "Alternate"
 * taking 74 and the rest 64 each. There is no slack left, so a sixth slot means
 * shortening a name or letting the group scroll.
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
export function getAnimeServers(
  anilistId: number | null,
  position?: AnimePosition,
  /** The show's MAL id from `/api/anime-id`, used only until the chain resolves one per cour. */
  malId?: number | null,
  /**
   * True when `/api/anime-id` found the ids by title search rather than in
   * ani.zip's index — its `source` field. See `preferMal` below for what it
   * changes and the measurements behind it.
   */
  unmapped = false,
): StreamServer[] {
  if (!anilistId) return STREAM_SERVERS;
  const entry = position?.anilistId ?? anilistId;
  /**
   * The MAL id that names whatever `entry` names, or nothing.
   *
   * The cour's own id where the chain resolved one. The show-level id ONLY while
   * the position has not moved off the root entry, because that is the only
   * entry it names. Past that it is a different show-length away from the truth:
   * /watch/tv/110181?season=1&episode=300 resolves to the second entry of the
   * run (AniList 155723) as its episode 28, and 155723 has no MAL id, so the
   * show-level 41409 — the FIRST entry, 272 episodes — would be asked for an
   * episode 28 that exists and is not the one on screen. `entry` is right there
   * and this was not, so the two megaplay pills were only ever "wrong together"
   * while the root was playing.
   *
   * No id rather than a wrong one: the pill is dropped below, which is also what
   * happens when AniList knew no MAL id for the cour at all.
   */
  const onRootEntry = !position || position.anilistId === anilistId;
  const mal = position?.malId ?? (onRootEntry ? (malId ?? null) : null);

  /**
   * Which of megaplay's two addresses leads.
   *
   * For a show ani.zip has no row for, the MAL one does, because for those shows
   * megaplay's AniList index is the thing that is missing. Measured on the two
   * donghua that sent me here, each address in its own iframe and each frame's
   * `time` events attributed to it by `contentWindow`:
   *
   *   The God of War Dominates (AniList 117168, MAL 41409)
   *     ani/117168/1   nothing
   *     mal/41409/1    plays, 460.24s
   *     mal/41409/2    plays, 302.32s
   *     mal/41409/5    plays, 302.60s
   *
   *   The Guardian of Daxia (AniList 214974, MAL 62218)
   *     ani/214974/1   plays, 1201.44s
   *     mal/62218/1    plays, 1201.44s   — the same duration, so the same file
   *     ani/214974/2   nothing
   *     mal/62218/2    nothing           — megaplay has only this show's first
   *
   * So on this evidence the MAL address serves everything the AniList one does
   * and some of what it does not: leading with it costs nothing even where both
   * work, and is the difference between playing and not where only one does.
   * Both pills are still there either way; this only decides which a viewer
   * reaches for first.
   *
   * Narrow on purpose. Where ani.zip does have the show, its AniList mapping is
   * exactly the thing megaplay indexes by, and the order it already had stands.
   */
  const preferMal = unmapped && Boolean(mal);
  const byAniList = megaplayAnime(entry, position?.episode);
  // Dropped entirely rather than shown dead when AniList knew no MAL id for
  // this entry: a pill that cannot address anything is worse than one fewer.
  const byMal = mal ? megaplayAnimeByMal(mal, position?.episode) : null;

  const general = atTvdbPosition(vidLink, position?.tvdb);

  /**
   * vidlink goes second, not last, for a show ani.zip has no row for.
   *
   * Second is where the page lands when megaplay turns out not to have the
   * episode, and it only moves once (`useLivePlayerFallback`). The vidnest pair
   * never report whether they are playing, so stopping on one of them is final.
   * Soul Land 2 (TMDB 228429) is the case: megaplay ends at episode 151 and
   * vidnest fails on 157 and 162, which vidlink plays.
   *
   * Mapped shows keep vidlink last, because there the AniList-keyed players
   * address the episode exactly and vidlink is the one that goes missing.
   */
  return numberLineup([
    preferMal && byMal ? byMal : byAniList,
    ...(unmapped ? [general] : []),
    vidnestAnimePahe(entry, position?.episode),
    vidnestAnime(entry, position?.episode),
    ...(byMal ? [preferMal ? byAniList : byMal] : []),
    ...(unmapped ? [] : [general]),
  ]);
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
