package com.chillflixvibes.tv.player

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.os.SystemClock
import android.util.Log
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.focusGroup
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLifecycleOwner
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import org.mozilla.geckoview.AllowOrDeny
import org.mozilla.geckoview.GeckoResult
import org.mozilla.geckoview.GeckoSession
import org.mozilla.geckoview.GeckoSessionSettings
import org.mozilla.geckoview.GeckoView
import org.mozilla.geckoview.MediaSession
import com.chillflixvibes.tv.R
import com.chillflixvibes.tv.data.Episode
import com.chillflixvibes.tv.data.MediaType
import com.chillflixvibes.tv.data.TmdbImage
import com.chillflixvibes.tv.data.TmdbRepository
import com.chillflixvibes.tv.data.WatchEntry
import com.chillflixvibes.tv.data.WatchStore
import com.chillflixvibes.tv.data.attempt
import com.chillflixvibes.tv.data.playersFor
import com.chillflixvibes.tv.ui.components.ErrorState
import com.chillflixvibes.tv.ui.components.FocusableCard
import com.chillflixvibes.tv.ui.components.LoadState
import com.chillflixvibes.tv.ui.components.Loading
import com.chillflixvibes.tv.ui.components.ScreenPadding
import com.chillflixvibes.tv.ui.components.TvButton
import com.chillflixvibes.tv.ui.components.TvChip
import com.chillflixvibes.tv.ui.components.rememberLoad
import com.chillflixvibes.tv.ui.components.requestFocusWhenReady
import com.chillflixvibes.tv.ui.theme.Accent
import com.chillflixvibes.tv.ui.theme.ChillFlixTheme
import com.chillflixvibes.tv.ui.theme.Muted
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * Full-screen playback.
 *
 * The stream providers are embed pages, so the video itself plays in a WebView
 * — there's no native stream URL to hand to ExoPlayer. Everything *around* the
 * video is native, which is what the remote needs: press Back once for a
 * D-pad-navigable panel with the player lineup, the episode strip and an exit
 * button, and press it again to leave.
 */
class PlayerActivity : ComponentActivity() {

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // Nobody wants the screen dimming twenty minutes into a film.
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)

        val type = MediaType.fromSlug(intent.getStringExtra(EXTRA_TYPE))
        val id = intent.getIntExtra(EXTRA_ID, 0)
        val season = intent.getIntExtra(EXTRA_SEASON, 1)
        val episode = intent.getIntExtra(EXTRA_EPISODE, 1)

        setContent {
            ChillFlixTheme {
                PlayerScreen(
                    type = type,
                    id = id,
                    initialSeason = season,
                    initialEpisode = episode,
                    onExit = { finish() },
                )
            }
        }
    }

    companion object {
        internal const val TAG = "ChillFlixPlayer"
        private const val EXTRA_TYPE = "type"
        private const val EXTRA_ID = "id"
        private const val EXTRA_SEASON = "season"
        private const val EXTRA_EPISODE = "episode"

        fun start(context: Context, type: MediaType, id: Int, season: Int = 1, episode: Int = 1) {
            context.startActivity(
                Intent(context, PlayerActivity::class.java)
                    .putExtra(EXTRA_TYPE, type.slug)
                    .putExtra(EXTRA_ID, id)
                    .putExtra(EXTRA_SEASON, season)
                    .putExtra(EXTRA_EPISODE, episode),
            )
        }
    }
}

@Composable
private fun PlayerScreen(
    type: MediaType,
    id: Int,
    initialSeason: Int,
    initialEpisode: Int,
    onExit: () -> Unit,
) {
    val context = LocalContext.current
    val repo = remember { TmdbRepository.get(context) }
    val store = remember { WatchStore(context) }
    val isSeries = type == MediaType.TV

    var season by remember { mutableIntStateOf(initialSeason) }
    var episode by remember { mutableIntStateOf(initialEpisode) }
    var overlayVisible by remember { mutableStateOf(false) }
    var surface by remember { mutableStateOf<View?>(null) }
    var showHint by remember { mutableStateOf(true) }

    // What the page is doing, as far as it tells us. Shared with the surface so
    // a press from the controls panel counts as the viewer taking over too.
    val playback = remember { PlaybackSignals() }

    // One Previous/Next at a time: each has to look the episode up first.
    val scope = rememberCoroutineScope()
    var stepping by remember { mutableStateOf<Job?>(null) }

    val detailsState = rememberLoad(type, id) { repo.details(type, id) }
    val details = (detailsState as? LoadState.Success)?.value

    val animeState = rememberLoad(type, id, details?.isAnime) {
        if (details?.isAnime == true) repo.animeIds(type, id) else null
    }
    val animeIds = (animeState as? LoadState.Success)?.value
    val anilistId = animeIds?.anilistId

    val seasonState = rememberLoad(id, season, isSeries) {
        if (isSeries) attempt { repo.season(id, season) }.getOrNull() else null
    }
    val episodes = (seasonState as? LoadState.Success)?.value?.episodes.orEmpty()

    val step: (Boolean) -> Unit = { forward ->
        val current = details
        if (current != null && stepping?.isActive != true) {
            stepping = scope.launch {
                attempt { repo.neighbour(current, season, episode, forward) }
                    .onSuccess { target ->
                        if (target != null) {
                            season = target.first
                            episode = target.second
                        } else {
                            context.toast(if (forward) "That's the latest episode" else "That's the first episode")
                        }
                    }
                    .onFailure { context.toast("Couldn't load the episode list. Check the TV's connection.") }
            }
        }
    }

    LaunchedEffect(Unit) {
        delay(5_000)
        showHint = false
    }

    // Remember where we got to, and keep the title at the front of the
    // "Continue watching" shelf.
    LaunchedEffect(details, season, episode) {
        val current = details ?: return@LaunchedEffect
        store.setLastWatched(type, id, season, episode)
        store.record(
            WatchEntry(
                id = id,
                type = type.slug,
                title = current.displayTitle,
                posterPath = current.posterPath,
                backdropPath = current.backdropPath,
                season = season,
                episode = episode,
            ),
        )
    }

    // Anime resolves to a different provider, so hold playback until the
    // AniList lookup settles rather than briefly loading the wrong player.
    val waitingForAnime = details?.isAnime == true && animeState is LoadState.Loading
    val players = remember(details?.isAnime, animeIds) {
        playersFor(type, details?.isAnime == true, animeIds)
    }
    var preferredPlayer by remember { mutableStateOf(store.preferredPlayer) }
    // A provider that isn't in this lineup (anime has its own), and no stored
    // preference at all, both fall back to the lineup's first player.
    val activeIndex = players.indexOfFirst { it.id == preferredPlayer }.coerceAtLeast(0)

    // The app doesn't build provider URLs any more: it points the WebView at
    // the site's chrome-less `/embed` route, which hosts the same iframe the
    // web app uses. That page is served from the real origin over https, so
    // the provider sees the referrer, headers and page context it expects —
    // conditions a WebView-local page can't reproduce. The lineup below is
    // only used for the controls-panel labels; the choice travels as its
    // provider id, with the position alongside for older site deploys.
    val siteUrl = remember { context.getString(R.string.api_base_url).trimEnd('/') }
    var useProxy by remember { mutableStateOf(store.useProxy) }
    val player = players[activeIndex]
    val url = remember(siteUrl, type, id, season, episode, activeIndex, anilistId, isSeries, useProxy, player) {
        val direct = when {
            useProxy -> null
            isSeries -> player.episodeUrl?.invoke(id, season, episode)
            else -> player.movieUrl?.invoke(id)
        }
        // Straight to the provider: nothing of ours has to run first. The anime
        // players have no such address and go through the site either way.
        direct
            ?: buildString {
                // Selected by stable id; `server` stays for older site deploys.
                append("$siteUrl/embed/${type.slug}/$id?player=${player.id}&server=$activeIndex")
                if (isSeries) append("&season=$season&episode=$episode")
                if (anilistId != null) append("&anilist=$anilistId")
            }
    }
    LaunchedEffect(url) { Log.i(PlayerActivity.TAG, "loading $url") }

    BackHandler {
        if (overlayVisible || detailsState is LoadState.Failed) onExit() else overlayVisible = true
    }

    // Focus follows the overlay. Releasing the surface's focus doesn't grant it
    // to Compose, so the panel has to claim it once the surface has let go —
    // otherwise its buttons never highlight and the remote does nothing.
    LaunchedEffect(overlayVisible) {
        if (!overlayVisible) {
            delay(120)
            surface?.requestFocus()
        }
    }

    Box(Modifier.fillMaxSize().background(Color.Black)) {
        if (detailsState is LoadState.Failed) {
            ErrorState(
                "Couldn't load this title. Check the TV's connection and try again.",
                onRetry = detailsState.retry,
            )
        } else if (details == null || waitingForAnime) {
            Loading()
        } else {
            EmbedWebView(
                pageUrl = url,
                playback = playback,
                focusable = !overlayVisible,
                onSurfaceReady = { surface = it },
                modifier = Modifier.fillMaxSize(),
            )
        }

        if (showHint && !overlayVisible && details != null) {
            Text(
                "OK plays and pauses  ·  Back for players and episodes",
                style = MaterialTheme.typography.labelLarge,
                color = Color.White,
                modifier = Modifier
                    .align(Alignment.TopEnd)
                    .padding(20.dp)
                    .background(Color.Black.copy(alpha = 0.65f))
                    .padding(horizontal = 14.dp, vertical = 8.dp),
            )
        }

        AnimatedVisibility(
            visible = overlayVisible,
            enter = fadeIn() + slideInVertically { it },
            exit = fadeOut() + slideOutVertically { it },
            modifier = Modifier.align(Alignment.BottomCenter),
        ) {
            ControlsPanel(
                title = details?.displayTitle.orEmpty(),
                isSeries = isSeries,
                season = season,
                episode = episode,
                episodes = episodes,
                serverNames = players.map { it.label },
                activeServer = activeIndex,
                onPlayPause = {
                    playback.pressed = true
                    surface?.tapCentre()
                },
                onSeekBack = { repeat(3) { surface?.sendKey(KeyEvent.KEYCODE_DPAD_LEFT) } },
                onSeekForward = { repeat(3) { surface?.sendKey(KeyEvent.KEYCODE_DPAD_RIGHT) } },
                useProxy = useProxy,
                onToggleProxy = {
                    useProxy = !useProxy
                    store.useProxy = useProxy
                },
                onServer = { index ->
                    preferredPlayer = players[index].id
                    store.preferredPlayer = players[index].id
                },
                onEpisode = { number ->
                    stepping?.cancel()
                    episode = number
                    overlayVisible = false
                },
                onPrevious = { step(false) },
                onNext = { step(true) },
                onResume = { overlayVisible = false },
                onExit = onExit,
            )
        }
    }
}

/** What the page has reported about its video, and whether the viewer has acted. */
private class PlaybackSignals {
    var media: MediaSession? = null
    var playing = false

    /** Set once the viewer presses OK or Play, for the page now loaded. */
    var pressed = false

    fun reset() {
        media = null
        playing = false
        pressed = false
    }
}

private fun Context.toast(message: String) = Toast.makeText(this, message, Toast.LENGTH_SHORT).show()

/** Reloads allowed for one address, so a page that always crashes can't loop. */
private const val MAX_RELOADS = 3

/**
 * The playback surface, backed by **GeckoView** rather than the system WebView.
 *
 * The target hardware ships Chromium 51 (2016) as its system WebView, which
 * cannot parse the JavaScript the site or any of the providers serve — the page
 * dies on a SyntaxError before a player exists. `android.webkit.WebView` always
 * uses that system engine, so no setting on our side can fix it. GeckoView
 * bundles Mozilla's engine inside the APK instead, which also means it carries
 * its own root-CA store and sidesteps the device's 2016 trust anchors.
 *
 * It loads the site's `/embed` route, exactly as before.
 */
@Composable
private fun EmbedWebView(
    pageUrl: String,
    playback: PlaybackSignals,
    focusable: Boolean,
    modifier: Modifier = Modifier,
    onSurfaceReady: (View?) -> Unit = {},
) {
    val context = LocalContext.current
    val lifecycle = LocalLifecycleOwner.current.lifecycle

    // Goes up each time the page's process dies. A new session in a new view:
    // reopening the old one loads the page but never draws it.
    var generation by remember { mutableIntStateOf(0) }
    var reloads by remember(pageUrl) { mutableIntStateOf(0) }
    // The page died while the app was off screen: reload on the way back, not
    // now, or the film would start up behind the TV's home screen.
    var reloadOnReturn by remember { mutableStateOf(false) }

    DisposableEffect(lifecycle) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_START && reloadOnReturn) {
                reloadOnReturn = false
                generation++
            }
        }
        lifecycle.addObserver(observer)
        onDispose { lifecycle.removeObserver(observer) }
    }

    key(generation) {
        GeckoPage(
            pageUrl = pageUrl,
            playback = playback,
            focusable = focusable,
            modifier = modifier,
            onSurfaceReady = onSurfaceReady,
            onDied = {
                when {
                    !lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED) -> reloadOnReturn = true
                    reloads < MAX_RELOADS -> {
                        reloads++
                        generation++
                    }
                    else -> context.toast("This player keeps stopping. Press Back to try another.")
                }
            },
        )
    }
}

/** One browser session and the view that shows it, for as long as its process lives. */
@Composable
private fun GeckoPage(
    pageUrl: String,
    playback: PlaybackSignals,
    focusable: Boolean,
    modifier: Modifier = Modifier,
    onSurfaceReady: (View?) -> Unit = {},
    onDied: () -> Unit,
) {
    val context = LocalContext.current

    val runtime = remember { GeckoEngine.runtime(context) }
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val currentUrl by rememberUpdatedState(pageUrl)
    val died by rememberUpdatedState(onDied)

    var view by remember { mutableStateOf<GeckoView?>(null) }
    val session = remember {
        GeckoSession(
            GeckoSessionSettings.Builder()
                // The providers gate on looking like a real browser; the
                // default GeckoView UA already does, unlike a WebView's "wv".
                .usePrivateMode(false)
                .allowJavascript(true)
                .build(),
        ).apply {
            navigationDelegate = object : GeckoSession.NavigationDelegate {
                override fun onLoadRequest(
                    session: GeckoSession,
                    request: GeckoSession.NavigationDelegate.LoadRequest,
                ): GeckoResult<AllowOrDeny> {
                    // Ads open windows, and send the whole page elsewhere. The
                    // player lives in a frame, which never reaches this callback,
                    // so all that may load here is the address we asked for,
                    // whatever that redirects to, and its own host.
                    val popup = request.target == GeckoSession.NavigationDelegate.TARGET_WINDOW_NEW
                    val ours = request.isDirectNavigation || request.isRedirect ||
                        Uri.parse(request.uri).host == Uri.parse(currentUrl).host
                    if (popup || !ours) {
                        Log.i(PlayerActivity.TAG, "blocked ${if (popup) "popup" else "navigation"}: ${request.uri}")
                        return GeckoResult.deny()
                    }
                    return GeckoResult.allow()
                }
            }
            // On a TV with little memory Android kills the page's process
            // mid-film. The session is closed by then and shows black until it
            // is opened again.
            contentDelegate = object : GeckoSession.ContentDelegate {
                override fun onCrash(session: GeckoSession) {
                    Log.w(PlayerActivity.TAG, "page process crashed")
                    died()
                }

                override fun onKill(session: GeckoSession) {
                    Log.w(PlayerActivity.TAG, "page process killed")
                    died()
                }
            }
            mediaSessionDelegate = object : MediaSession.Delegate {
                override fun onActivated(session: GeckoSession, mediaSession: MediaSession) {
                    playback.media = mediaSession
                }

                override fun onDeactivated(session: GeckoSession, mediaSession: MediaSession) {
                    playback.media = null
                    playback.playing = false
                }

                override fun onPlay(session: GeckoSession, mediaSession: MediaSession) {
                    playback.playing = true
                    // A page still loading when Home was pressed starts by itself.
                    if (!lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)) mediaSession.pause()
                }

                override fun onPause(session: GeckoSession, mediaSession: MediaSession) {
                    playback.playing = false
                }
            }
        }
    }

    DisposableEffect(lifecycle) {
        val observer = LifecycleEventObserver { _, event ->
            when (event) {
                // Home, the TV's own menus, another app: the sound has to stop
                // with the picture.
                Lifecycle.Event.ON_STOP -> {
                    playback.media?.pause()
                    if (session.isOpen) session.setActive(false)
                }
                Lifecycle.Event.ON_START -> {
                    if (session.isOpen) session.setActive(true)
                }
                else -> Unit
            }
        }
        lifecycle.addObserver(observer)
        // From here, not the view's factory: that runs before the page this one
        // replaces is disposed, whose null would then be the last word.
        onSurfaceReady(view)
        onDispose {
            lifecycle.removeObserver(observer)
            onSurfaceReady(null)
            session.close()
        }
    }

    LaunchedEffect(pageUrl) {
        Log.i(PlayerActivity.TAG, "gecko loading $pageUrl")
        playback.reset()
        if (!session.isOpen) session.open(runtime)
        session.setActive(true)
        session.loadUri(pageUrl)

        // Allowing autoplay only helps the <video> element. These providers also
        // gate playback behind their own click-to-play overlay, which is a DOM
        // button — no gesture, no film. So once the page has had a moment to lay
        // itself out, press it: a synthetic tap in the middle, where that button
        // sits. The same spot pauses a film that is already running, so it is
        // left alone if one is, or if the viewer got there first.
        delay(4_000)
        val onScreen = lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)
        if (onScreen && !playback.playing && !playback.pressed) {
            Log.i(PlayerActivity.TAG, "auto-play tap")
            view?.tapCentre()
        }
    }

    AndroidView(
        factory = { ctx ->
            GeckoView(ctx).apply {
                setSession(session)
                isFocusableInTouchMode = true
                // OK on the remote is a click in the middle of the player.
                setOnKeyListener { v, keyCode, event ->
                    val isSelect = keyCode == KeyEvent.KEYCODE_DPAD_CENTER ||
                        keyCode == KeyEvent.KEYCODE_ENTER ||
                        keyCode == KeyEvent.KEYCODE_NUMPAD_ENTER
                    if (isSelect && event.action == KeyEvent.ACTION_UP) {
                        playback.pressed = true
                        v.tapCentre()
                        true
                    } else {
                        isSelect
                    }
                }
                view = this
            }
        },
        modifier = modifier,
        update = { view ->
            view.isFocusable = focusable
            view.isFocusableInTouchMode = focusable
            if (focusable) {
                // Nothing else hands this view focus: there is no touch on a
                // TV, and Compose keeps the window's focus otherwise. Without
                // this the remote's keys never reach the page at all, which is
                // what makes the player's own controls unreachable.
                view.requestFocus()
            } else {
                // While the controls panel is up, the D-pad belongs to it.
                view.clearFocus()
            }
        },
    )
}

/**
 * Sends a key to the page. The embedded players bind the shortcuts a desktop
 * browser would — arrows to seek, space to toggle — and a synthesised event is
 * indistinguishable from a real keypress, which is how we drive a player whose
 * DOM we can't reach across origins.
 */
private fun View.sendKey(keyCode: Int) {
    val now = SystemClock.uptimeMillis()
    dispatchKeyEvent(KeyEvent(now, now, KeyEvent.ACTION_DOWN, keyCode, 0))
    dispatchKeyEvent(KeyEvent(now, now + 40, KeyEvent.ACTION_UP, keyCode, 0))
}

/** Synthesises a click in the middle of the player, where its controls sit. */
private fun View.tapCentre() {
    val x = width / 2f
    val y = height / 2f
    val now = SystemClock.uptimeMillis()
    val down = MotionEvent.obtain(now, now, MotionEvent.ACTION_DOWN, x, y, 0)
    val up = MotionEvent.obtain(now, now + 60, MotionEvent.ACTION_UP, x, y, 0)
    dispatchTouchEvent(down)
    dispatchTouchEvent(up)
    down.recycle()
    up.recycle()
}

@Composable
private fun ControlsPanel(
    title: String,
    isSeries: Boolean,
    season: Int,
    episode: Int,
    episodes: List<Episode>,
    serverNames: List<String>,
    activeServer: Int,
    onPlayPause: () -> Unit,
    onSeekBack: () -> Unit,
    onSeekForward: () -> Unit,
    useProxy: Boolean,
    onToggleProxy: () -> Unit,
    onServer: (Int) -> Unit,
    onEpisode: (Int) -> Unit,
    onPrevious: () -> Unit,
    onNext: () -> Unit,
    onResume: () -> Unit,
    onExit: () -> Unit,
) {
    val firstControl = remember { FocusRequester() }
    // Retry: the surface may still be releasing focus on the frame this runs.
    LaunchedEffect(Unit) { firstControl.requestFocusWhenReady() }

    Column(
        Modifier
            .fillMaxWidth()
            .background(Brush.verticalGradient(listOf(Color.Transparent, Color.Black.copy(alpha = 0.94f))))
            .focusGroup()
            .padding(start = ScreenPadding, end = ScreenPadding, top = 40.dp, bottom = 26.dp),
    ) {
        Text(
            title.ifBlank { "Now playing" },
            style = MaterialTheme.typography.titleLarge,
            color = Color.White,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
        if (isSeries) {
            Text(
                "Season $season · Episode $episode",
                style = MaterialTheme.typography.labelLarge,
                color = Accent,
                modifier = Modifier.padding(top = 4.dp),
            )
        }

        // Transport first: it's what the panel is opened for.
        Row(
            Modifier.padding(top = 14.dp),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            TvButton("⏪  Back", onClick = onSeekBack, filled = false)
            TvButton("⏯   Play / Pause", onClick = onPlayPause, focusRequester = firstControl)
            TvButton("Forward  ⏩", onClick = onSeekForward, filled = false)
        }

        Row(
            Modifier.padding(top = 12.dp),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            TvButton("Back to film", onClick = onResume, filled = false)
            if (isSeries) {
                TvButton("◀  Previous", onClick = onPrevious, filled = false)
                TvButton("Next  ▶", onClick = onNext, filled = false)
            }
            TvButton("Exit", onClick = onExit, filled = false)
        }

        Text(
            "Video not loading? Try another player.",
            style = MaterialTheme.typography.labelMedium,
            color = Muted,
            modifier = Modifier.padding(top = 16.dp, bottom = 6.dp),
        )
        // Scrolls: an anime has five players, which is more than a row holds at
        // the larger text sizes.
        Row(
            Modifier.horizontalScroll(rememberScrollState()),
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            serverNames.forEachIndexed { index, name ->
                TvChip(name, selected = index == activeServer, onClick = { onServer(index) })
            }
            // Escape hatch for old WebViews: skip our page and load the
            // provider as the top-level document.
            TvChip(
                if (useProxy) "Route: via site" else "Route: direct",
                selected = !useProxy,
                onClick = onToggleProxy,
            )
        }

        if (isSeries && episodes.isNotEmpty()) {
            LazyRow(
                modifier = Modifier.fillMaxWidth().padding(top = 16.dp).focusGroup(),
                contentPadding = PaddingValues(vertical = 8.dp),
                horizontalArrangement = Arrangement.spacedBy(14.dp),
            ) {
                itemsIndexed(episodes, key = { _, ep -> ep.id }) { _, ep ->
                    FocusableCard(
                        imageUrl = TmdbImage.url(ep.stillPath, TmdbImage.STILL),
                        title = "E${ep.episodeNumber} · ${ep.name}",
                        width = 210.dp,
                        aspect = 16f / 9f,
                        onClick = { onEpisode(ep.episodeNumber) },
                    )
                }
            }
        }
    }
}
