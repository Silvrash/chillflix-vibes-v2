package com.chillflixvibes.tv.data

import android.content.Context
import android.os.SystemClock
import com.chillflixvibes.tv.R
import java.io.IOException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.OkHttpClient
import okhttp3.Request
import java.util.concurrent.TimeUnit

/**
 * `runCatching` that lets a cancelled coroutine stay cancelled. The plain one
 * catches the cancellation as if it were a failure, and the abandoned work then
 * carries on and writes its "failure" over whatever replaced it.
 */
inline fun <T> attempt(block: () -> T): Result<T> = try {
    Result.success(block())
} catch (cancelled: CancellationException) {
    throw cancelled
} catch (failure: Exception) {
    Result.failure(failure)
}

/** How long a response is reused before it is asked for again. */
const val FRESH_FOR_MS = 60 * 60 * 1000L

/**
 * Talks to the ChillFlixVibes deployment's own route handlers rather than to
 * TMDB directly: `/api/tmdb/<path>` proxies TMDB with the bearer token attached
 * server-side (see `app/api/tmdb/[...path]/route.ts`), so no API token ever
 * ships inside the APK — and the proxy's CDN caching benefits the TV app too.
 *
 * Responses are memoised for an hour. Browsing on a remote means a lot of
 * back-and-forth between rows and detail screens, and re-fetching on every Back
 * press is what makes a TV app feel sluggish — but a TV app can stay running for
 * days, so nothing is kept for good. An expired response still answers when the
 * network can't.
 */
class TmdbRepository(private val baseUrl: String) {

    private val client = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(20, TimeUnit.SECONDS)
        .build()

    private val json = Json {
        ignoreUnknownKeys = true
        coerceInputValues = true
        isLenient = true
    }

    private class Entry(val body: String, val savedAt: Long)

    private val memo = object : LinkedHashMap<String, Entry>(64, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, Entry>?) = size > 250
    }

    private suspend fun getBody(path: String, params: Map<String, String> = emptyMap()): String =
        withContext(Dispatchers.IO) {
            val url = (baseUrl.trimEnd('/') + path).toHttpUrl().newBuilder()
                .apply { params.forEach { (key, value) -> addQueryParameter(key, value) } }
                .build()
            val key = url.toString()

            val kept = synchronized(memo) { memo[key] }
            if (kept != null && SystemClock.elapsedRealtime() - kept.savedAt < FRESH_FOR_MS) {
                return@withContext kept.body
            }

            try {
                client.newCall(Request.Builder().url(url).header("Accept", "application/json").build())
                    .execute()
                    .use { response ->
                        val body = response.body?.string().orEmpty()
                        if (!response.isSuccessful) throw IOException("HTTP ${response.code} for $key")
                        // `no-store` marks an answer put together around a failed
                        // lookup, which must not be the one that sticks.
                        if (!response.cacheControl.noStore) {
                            synchronized(memo) { memo[key] = Entry(body, SystemClock.elapsedRealtime()) }
                        }
                        body
                    }
            } catch (failure: IOException) {
                kept?.body ?: throw failure
            }
        }

    private suspend fun tmdb(path: String, params: Map<String, String> = emptyMap()): String =
        getBody("/api/tmdb$path", params)

    /** Mixed movies + shows, each tagged with its own `media_type`. */
    suspend fun trending(window: String = "day", page: Int = 1): List<MediaItem> =
        json.decodeFromString<Paged<MediaItem>>(tmdb("/trending/all/$window", mapOf("page" to page.toString())))
            .results
            .filter { it.mediaTypeRaw == "movie" || it.mediaTypeRaw == "tv" }

    suspend fun discover(type: MediaType, filters: Map<String, String>, page: Int = 1): Paged<MediaItem> =
        json.decodeFromString(tmdb("/discover/${type.slug}", filters + ("page" to page.toString())))

    suspend fun search(type: MediaType, query: String, page: Int = 1): Paged<MediaItem> =
        json.decodeFromString(
            tmdb("/search/${type.slug}", mapOf("query" to query, "page" to page.toString(), "include_adult" to "false")),
        )

    suspend fun details(type: MediaType, id: Int): MediaDetails =
        json.decodeFromString(tmdb("/${type.slug}/$id", mapOf("append_to_response" to "credits")))

    suspend fun season(tvId: Int, seasonNumber: Int): SeasonDetails =
        json.decodeFromString(tmdb("/tv/$tvId/season/$seasonNumber"))

    suspend fun recommendations(type: MediaType, id: Int): List<MediaItem> =
        json.decodeFromString<Paged<MediaItem>>(tmdb("/${type.slug}/$id/recommendations")).results

    /**
     * TMDB id → anime ids, via the site's `/api/anime-id` handler. The anime
     * players are keyed by these; null means "fall back to the TMDB players".
     *
     * The type goes along because TMDB numbers films and series separately, and
     * the site searches by title only when it knows which of the two to ask.
     */
    suspend fun animeIds(type: MediaType, tmdbId: Int): AnimeIds? = attempt {
        json.decodeFromString<AnimeIds>(getBody("/api/anime-id/$tmdbId", mapOf("type" to type.slug)))
    }.getOrNull()

    /**
     * The episode after or before this one, or null when there is none to play.
     *
     * Read from the real episode lists rather than counted: a run can carry its
     * numbering across seasons (One Piece's season 23 starts at 1156), and a
     * season usually lists episodes that haven't aired.
     */
    suspend fun neighbour(details: MediaDetails, season: Int, episode: Int, forward: Boolean): Pair<Int, Int>? {
        val here = season(details.id, season).episodes
        val numbers = here.map { it.episodeNumber }
        val aired = airedNumbers(here)
        val seasons = details.airedSeasons.map { it.seasonNumber }

        if (forward) {
            aired.firstOrNull { it > episode }?.let { return season to it }
            // More to come this season, just not yet: that is the end for now.
            if (numbers.any { it > episode }) return null
            val next = seasons.filter { it > season }.minOrNull() ?: return null
            return airedNumbers(season(details.id, next).episodes).firstOrNull()?.let { next to it }
        }
        aired.lastOrNull { it < episode }?.let { return season to it }
        val previous = seasons.filter { it < season }.maxOrNull() ?: return null
        return airedNumbers(season(details.id, previous).episodes).lastOrNull()?.let { previous to it }
    }

    /**
     * The numbers of the episodes that are out. A missing date means "not yet"
     * where its neighbours have one, and means nothing where none of them do.
     */
    private fun airedNumbers(episodes: List<Episode>): List<Int> {
        val now = today()
        val dated = episodes.any { !it.airDate.isNullOrBlank() }
        return episodes
            .filter { ep -> if (ep.airDate.isNullOrBlank()) !dated else ep.airDate <= now }
            .map { it.episodeNumber }
            .sorted()
    }

    companion object {
        @Volatile
        private var instance: TmdbRepository? = null

        /** Process-wide singleton so the response cache is shared by all screens. */
        fun get(context: Context): TmdbRepository =
            instance ?: synchronized(this) {
                instance ?: TmdbRepository(
                    context.applicationContext.getString(R.string.api_base_url),
                ).also { instance = it }
            }
    }
}
