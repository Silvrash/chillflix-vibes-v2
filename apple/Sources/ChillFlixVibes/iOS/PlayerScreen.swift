import SwiftUI
import WebKit

/// Playback on a phone or a tablet.
///
/// The same chrome-less `/embed` page the Mac and the TV load, in a web view
/// that is the whole screen. The back button, the title and the player menu
/// float over it and leave after a few seconds; a tap brings them back, the
/// same tap that brings up the player's own controls.
///
/// They are drawn here rather than in the navigation bar: a bar that has been
/// hidden comes back with a solid strip behind it, over the picture.
///
/// The players write their subtitles along the bottom edge of whatever area
/// they are given. Sideways that is the bottom of the picture, and the home
/// indicator leaves with the controls to keep it clear. Upright it would be the
/// bottom of the phone, a hand's width below the picture and under the rounded
/// corners, so there the web view is a square around the picture instead: the
/// same black on screen, with the subtitles just beneath the picture.
struct PlayerScreen: View {
    let target: PlaybackTarget

    @State private var picked: PlayerChoice?
    @State private var animeIds: AnimeIds?
    @State private var resolved = false
    @State private var showsControls = true
    /// Goes up on every tap, which starts the wait before hiding again.
    @State private var taps = 0
    @Environment(\.accessibilityVoiceOverEnabled) private var voiceOver
    @Environment(\.dismiss) private var dismiss

    private static let controlsStayFor: Duration = .seconds(4)

    private var choices: [PlayerChoice] { players(for: target.type, isAnime: target.isAnime, ids: animeIds) }
    private var player: PlayerChoice { picked ?? choices[0] }

    private var title: String {
        target.type == .tv ? "\(target.title) · S\(target.season) E\(target.episode)" : target.title
    }

    var body: some View {
        ZStack(alignment: .top) {
            Color.black
                .ignoresSafeArea()
                .onTapGesture { taps += 1 }
            if resolved {
                GeometryReader { screen in
                    EmbedWebView(
                        url: embedURL(
                            type: target.type, id: target.id, season: target.season, episode: target.episode,
                            player: player.id, anilistId: animeIds?.anilistId
                        ),
                        onTap: { taps += 1 }
                    )
                    // The URL is part of the identity: switching player has to
                    // reload the frame, not reuse the old one.
                    .id("\(player.id)-\(target.season)-\(target.episode)")
                    .frame(width: screen.size.width, height: min(screen.size.width, screen.size.height))
                    .position(x: screen.size.width / 2, y: screen.size.height / 2)
                }
                .ignoresSafeArea()
            } else {
                LoadingIndicator()
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
            // Faded rather than removed, so the player menu isn't pulled out
            // from under someone still reading it.
            controls
                .opacity(showsControls ? 1 : 0)
                .allowsHitTesting(showsControls)
                .accessibilityHidden(!showsControls)
        }
        .toolbar(.hidden, for: .navigationBar)
        .toolbar(.hidden, for: .tabBar)
        .statusBarHidden(!showsControls)
        .persistentSystemOverlays(showsControls ? .automatic : .hidden)
        .task(id: [taps, resolved ? 1 : 0, voiceOver ? 1 : 0]) {
            withAnimation(.easeOut(duration: 0.2)) { showsControls = true }
            // Nothing to get out of the way of until there is a player, and
            // VoiceOver can't bring back what it can't find.
            guard resolved, !voiceOver else { return }
            try? await Task.sleep(for: Self.controlsStayFor)
            guard !Task.isCancelled else { return }
            withAnimation(.easeIn(duration: 0.3)) { showsControls = false }
        }
        .task {
            // Anime resolves to a different provider, so hold the load until
            // the AniList lookup settles rather than briefly loading the wrong
            // player and reloading a moment later.
            if target.isAnime { animeIds = await TmdbClient.shared.animeIds(target.type, id: target.id) }
            resolved = true

            WatchStore.shared.record(
                WatchEntry(
                    id: target.id, type: target.type.rawValue, title: target.title,
                    posterPath: target.posterPath, backdropPath: target.backdropPath,
                    season: target.season, episode: target.episode
                )
            )
        }
    }
}

private extension PlayerScreen {
    var controls: some View {
        HStack(spacing: 12) {
            Button { dismiss() } label: { ControlIcon(name: "chevron.left") }
                .accessibilityLabel("Back")
            Text(title)
                .font(.headline)
                .lineLimit(1)
                .frame(maxWidth: .infinity)
                // The gaps beside the title belong to the player underneath.
                .allowsHitTesting(false)
            Menu {
                ForEach(choices) { choice in
                    Button {
                        picked = choice
                        taps += 1
                    } label: {
                        if choice == player {
                            Label(choice.label, systemImage: "checkmark")
                        } else {
                            Text(choice.label)
                        }
                    }
                }
            } label: {
                ControlIcon(name: "rectangle.on.rectangle")
            }
            .accessibilityLabel("Choose a player")
        }
        .foregroundStyle(.white)
        .padding(.horizontal, 16)
        .padding(.vertical, 8)
        // Keeps the title readable over a bright picture.
        .background(alignment: .top) {
            LinearGradient(colors: [.black.opacity(0.75), .clear], startPoint: .top, endPoint: .bottom)
                .padding(.bottom, -40)
                .ignoresSafeArea()
                .allowsHitTesting(false)
        }
    }
}

private struct ControlIcon: View {
    let name: String

    var body: some View {
        Image(systemName: name)
            .font(.system(size: 17, weight: .semibold))
            .frame(width: 44, height: 44)
            .background(.ultraThinMaterial, in: Circle())
            .contentShape(Circle())
    }
}

private struct EmbedWebView: UIViewRepresentable {
    let url: URL
    let onTap: () -> Void

    func makeCoordinator() -> Coordinator { Coordinator(onTap: onTap) }

    /// Hears taps without taking them: the player inside the page gets every
    /// one as well.
    final class Coordinator: NSObject, UIGestureRecognizerDelegate {
        let navigation = NavigationGuard()
        var onTap: () -> Void

        init(onTap: @escaping () -> Void) { self.onTap = onTap }

        @objc func tapped() { onTap() }

        func gestureRecognizer(
            _ recognizer: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer
        ) -> Bool { true }
    }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        // Inline, not the system's full-screen video controller: the embed
        // page draws its own controls, and popping every play into AVPlayer
        // would hide them. Its own fullscreen button still works.
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        config.allowsAirPlayForMediaPlayback = true
        config.allowsPictureInPictureMediaPlayback = true
        let view = WKWebView(frame: .zero, configuration: config)
        view.navigationDelegate = context.coordinator.navigation
        let tap = UITapGestureRecognizer(target: context.coordinator, action: #selector(Coordinator.tapped))
        tap.cancelsTouchesInView = false
        tap.delegate = context.coordinator
        view.addGestureRecognizer(tap)
        view.isOpaque = false
        view.backgroundColor = .black
        view.scrollView.isScrollEnabled = false
        view.scrollView.contentInsetAdjustmentBehavior = .never
        view.load(URLRequest(url: url))
        return view
    }

    func updateUIView(_ view: WKWebView, context: Context) {
        context.coordinator.onTap = onTap
        if view.url != url { view.load(URLRequest(url: url)) }
    }
}
