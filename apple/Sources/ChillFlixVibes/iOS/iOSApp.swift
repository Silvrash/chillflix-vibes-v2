import SwiftUI

/// The iPhone and iPad shell over the shared screens.
///
/// Where the Mac app floats a nav pill over a wide window, this one keeps the
/// platform's own furniture: a tab bar for the site's sections, a navigation
/// bar with the system back button on every pushed screen, and the account as
/// a tab of its own rather than an item in a pill. Everything below that
/// chrome — the shelves, the grids, the detail page, the account screens — is
/// the same code the Mac app draws.
@main
struct ChillFlixVibesApp: App {
    @StateObject private var account = AccountStore.shared

    var body: some Scene {
        WindowGroup {
            RootTabs()
                .environmentObject(account)
                .preferredColorScheme(.dark)
                .tint(.white)
                .task { await account.restore() }
                .onReceive(NotificationCenter.default.publisher(for: appBecameActive)) { _ in
                    Task { await account.retryRestore() }
                }
                .alert("Something went wrong", isPresented: Binding(get: { account.failure != nil }, set: { if !$0 { account.failure = nil } })) {
                    Button("OK", role: .cancel) {}
                } message: {
                    Text(account.failure ?? "")
                }
        }
    }
}

/// The site's sections as tabs, in the nav pill's own order, then search and
/// the viewer's own things.
struct RootTabs: View {
    enum Section: Hashable { case home, browse, search, account }

    @State private var tab: Section = .home
    /// A route to push onto the chosen tab once it exists — see `openFromLaunchArguments`.
    @State private var pending: Route?

    var body: some View {
        TabView(selection: $tab) {
            Tab("Home", systemImage: "house", value: .home) { TabStack(active: tab == .home, pending: $pending) { HomeView() } }
            Tab("Browse", systemImage: "square.grid.2x2", value: .browse) { TabStack(active: tab == .browse, pending: $pending) { BrowseTab() } }
            Tab("My Stuff", systemImage: "person.crop.circle", value: .account) { TabStack(active: tab == .account, pending: $pending) { AccountTab() } }
            // The search role is what pulls it out of the row: the system
            // draws it as its own button beside the bar.
            Tab(value: .search, role: .search) { TabStack(active: tab == .search, pending: $pending) { SearchView() } }
        }
        .onAppear(perform: openFromLaunchArguments)
    }

    /// Opens a given screen at launch — `-cfv-tab browse`, `-cfv-route
    /// detail/tv/1399` — so a screen can be reached from `simctl launch`
    /// without a finger on the glass. Reads the arguments the process was
    /// started with, which is a development affordance and nothing a viewer
    /// can reach.
    private func openFromLaunchArguments() {
        let defaults = UserDefaults.standard
        switch defaults.string(forKey: "cfv-tab") {
        case "browse": tab = .browse
        case "account": tab = .account
        case "search": tab = .search
        default: break
        }
        // `-cfv-signin 1` starts the sign-in the moment the app is up, so the
        // system's authentication sheet can be seen to present on this platform
        // — the one step of sign-in a screenshot can verify.
        if defaults.bool(forKey: "cfv-signin") {
            // A beat after launch, once the window is key: the session needs a
            // window to present from and refuses to start without one.
            Task {
                try? await Task.sleep(for: .seconds(1))
                await AccountStore.shared.signIn()
            }
        }
        guard let spec = defaults.string(forKey: "cfv-route") else { return }
        let parts = spec.split(separator: "/").map(String.init)
        switch parts.first {
        case "detail" where parts.count == 3:
            if let id = Int(parts[2]) { pending = .detail(MediaType.from(parts[1]), id) }
        case "library" where parts.count == 2:
            if let kind = LibraryKind(rawValue: parts[1]) { pending = .library(kind) }
        case "lists": pending = .lists
        case "recommendations": pending = .recommendations
        case "play" where parts.count == 3:
            if let id = Int(parts[2]) {
                pending = .play(PlaybackTarget(type: MediaType.from(parts[1]), id: id, title: "Playback"))
            }
        default: break
        }
    }
}

/// Every tab is its own stack, so going back inside Movies never lands on
/// something pushed from Home, and each keeps its place when tabs change.
///
/// A view rather than a function on `RootTabs` because the path has to be this
/// tab's own: one path held above the tabs is one path in all of them.
private struct TabStack<Root: View>: View {
    /// Whether this is the tab on screen, and so the one a pending route is for.
    let active: Bool
    @Binding var pending: Route?
    @ViewBuilder let root: () -> Root

    @State private var path = NavigationPath()

    var body: some View {
        NavigationStack(path: $path) {
            root()
                .onChange(of: pending, initial: true) { openPending() }
                .onChange(of: active) { openPending() }
                .navigationDestination(for: Route.self) { route in
                    switch route {
                    case let .detail(type, id): DetailView(type: type, id: id)
                    case let .play(target): PlayerScreen(target: target)
                    case let .network(network): BrowseView(section: .tv, initialNetwork: network)
                    case let .library(kind): LibraryView(kind: kind)
                    case .recommendations: RecommendationsView()
                    case .lists: ListsView()
                    case let .list(id): ListDetailView(id: id)
                    }
                }
        }
    }

    private func openPending() {
        guard active, let route = pending else { return }
        path.append(route)
        pending = nil
    }
}
