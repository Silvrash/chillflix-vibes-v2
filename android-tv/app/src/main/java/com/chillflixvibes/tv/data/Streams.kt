package com.chillflixvibes.tv.data

/**
 * The player lineup.
 *
 * Playback normally goes through the site's `/embed` route, which builds the
 * provider URL itself. The direct URLs below exist so the player can bypass
 * that and load a provider as the top-level document — useful on old devices,
 * where our own page's scripts may fail before the iframe ever gets a chance.
 *
 * Keep the order identical to `lib/streaming/vidsrc.ts`: the position is what
 * travels as the legacy `?server=N`, and the id as `?player=`.
 */
data class Player(
    val id: String,
    /** The provider's own name, spelled as on the site. */
    val label: String,
    /**
     * The provider's own addresses, for the direct route. Null for the players
     * keyed by an anime id: those number episodes per AniList entry, and only
     * the site knows how to turn a TMDB episode into one, so they always go
     * through `/embed`.
     */
    val movieUrl: ((Int) -> String)? = null,
    val episodeUrl: ((Int, Int, Int) -> String)? = null,
)

/**
 * Provider ids, not slot ids: each names one provider wherever it sits, so a
 * stored preference goes on meaning the same provider after a reorder, and an
 * anime lineup — which leads with ZokoAnime where every other lineup leads with
 * vidlink — is distinguishable from one that leads with vidlink rather than
 * both reading as "the first one".
 *
 * The same strings are spelled out in `lib/streaming/vidsrc.ts` on the site and
 * in `Data/Catalogue.swift` in the Mac app. They travel between the three as
 * `?player=`, so they cannot drift apart.
 */
const val PLAYER_VIDLINK = "vidlink"
const val PLAYER_VIDSRC_EMBED = "vidsrc-embed"
const val PLAYER_VIDSRC_TO = "vidsrc-to"
const val PLAYER_VIDNEST = "vidnest"
const val PLAYER_ANIMEPAHE = "animepahe"
const val PLAYER_ZOKOANIME = "zokoanime"
const val PLAYER_MEGAPLAY = "megaplay"

private const val LANGUAGE = "en"

// vidlink player options (see vidlink.pro docs): match the app accent, and show
// the poster/title chrome, which reads better at TV distance.
private const val VIDLINK_OPTIONS =
    "primaryColor=2563eb&secondaryColor=a2a2a2&iconColor=eefdec&icons=vid&title=true&poster=true&nextbutton=true"

// vidsrc.me, at the address it now redirects to: vidsrc-embed.ru has lapsed. The
// id keeps the old name because stored preferences and the site both use it.
private val VidSrcEmbed = Player(
    id = PLAYER_VIDSRC_EMBED,
    label = "VidSrc",
    movieUrl = { id -> "https://vidsrc.sh/embed/movie?tmdb=$id&ds_lang=$LANGUAGE" },
    episodeUrl = { id, s, e -> "https://vidsrc.sh/embed/tv?tmdb=$id&season=$s&episode=$e&ds_lang=$LANGUAGE" },
)

private val VidLink = Player(
    id = PLAYER_VIDLINK,
    label = "VidLink",
    movieUrl = { id -> "https://vidlink.pro/movie/$id?$VIDLINK_OPTIONS" },
    episodeUrl = { id, s, e -> "https://vidlink.pro/tv/$id/$s/$e?$VIDLINK_OPTIONS" },
)

private val VidSrcTo = Player(
    id = PLAYER_VIDSRC_TO,
    label = "VidSrc.to",
    movieUrl = { id -> "https://vidsrc.to/embed/movie/$id?ds_lang=$LANGUAGE" },
    episodeUrl = { id, s, e -> "https://vidsrc.to/embed/tv/$id/$s/$e?ds_lang=$LANGUAGE" },
)

/**
 * The lineup for a title. Anime follows `getAnimeServers` on the site: ZokoAnime
 * (which needs a MAL id), megaplay, vidnest's two sources, then vidlink — or
 * vidlink second for a show the anime index doesn't hold.
 */
fun playersFor(type: MediaType, isAnime: Boolean, ids: AnimeIds?): List<Player> {
    if (isAnime && ids?.anilistId != null) {
        val anime = listOfNotNull(
            Player(PLAYER_ZOKOANIME, "ZokoAnime").takeIf { ids.malId != null },
            Player(PLAYER_MEGAPLAY, "MegaPlay"),
            Player(PLAYER_ANIMEPAHE, "AnimePahe"),
            Player(PLAYER_VIDNEST, "VidNest"),
        )
        val at = if (ids.unmapped) 1 else anime.size
        return anime.take(at) + VidLink + anime.drop(at)
    }
    // Movies drop the least reliable provider.
    return if (type == MediaType.TV) listOf(VidLink, VidSrcEmbed, VidSrcTo) else listOf(VidLink, VidSrcEmbed)
}
