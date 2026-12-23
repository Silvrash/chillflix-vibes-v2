import SwiftUI

/// A signed-in collection that arrives a page at a time.
///
/// TMDB hands these out twenty at a time, so a screen that asks once shows the
/// newest twenty as if they were all there is. It also keeps a failed request
/// apart from an empty collection: "nothing saved yet" and "couldn't ask" look
/// the same in a list of titles and mean opposite things to its owner.
@MainActor
final class PagedFeed<Item>: ObservableObject {
    struct Batch {
        var items: [Item]
        var totalPages: Int
        var total: Int?
    }

    @Published private(set) var items: [Item] = []
    /// TMDB's own count, where it gives one, rather than how many have loaded.
    @Published private(set) var total: Int?
    @Published private(set) var loaded = false
    @Published private(set) var failed = false

    private let key: (Item) -> AnyHashable
    private var fetch: ((Int) async throws -> Batch)?
    private var next = 1
    private var last = 1
    private var busy = false
    /// Which `start` the work in flight belongs to; an older one is dropped.
    private var run = 0
    private var revision: Int?

    init(key: @escaping (Item) -> AnyHashable) { self.key = key }

    var count: Int? { loaded ? total ?? items.count : nil }

    /// Loads from the top. Asking again for the revision already on screen does
    /// nothing, so coming back from a title keeps the place; a new one replaces
    /// what is showing once its first page arrives.
    func start(_ revision: Int, _ fetch: @escaping (Int) async throws -> Batch) async {
        if loaded, self.revision == revision { return }
        self.revision = revision
        self.fetch = fetch
        run += 1
        next = 1
        last = 1
        busy = false
        await more()
    }

    /// The next page, or the one that failed.
    func more() async {
        guard !busy, next <= last, let fetch else { return }
        busy = true
        failed = false
        let mine = run
        do {
            // Goes on past a page that adds nothing new: the grid asks for more
            // as its last card appears, and with no new card it never would.
            var added = false
            while !added, next <= last {
                let batch = try await fetch(next)
                guard mine == run else { return }
                if next == 1 { items = [] }
                var seen = Set(items.map(key))
                let fresh = batch.items.filter { seen.insert(key($0)).inserted }
                items += fresh
                added = !fresh.isEmpty
                total = batch.total
                last = min(batch.totalPages, 500)
                next += 1
                loaded = true
            }
            busy = false
        } catch AccountError.signedOut {
            guard mine == run else { return }
            busy = false
            AccountStore.shared.sessionRejected()
        } catch {
            guard mine == run else { return }
            busy = false
            // Leaving the screen cancels the request, which is not a failure.
            if !Task.isCancelled { failed = true }
        }
    }

    /// Takes one item off without starting over, for a change made here: the
    /// revision it caused is the one now on screen.
    func remove(_ item: Item) {
        let gone = key(item)
        items.removeAll { key($0) == gone }
        total = total.map { max(0, $0 - 1) }
    }

    func adopt(_ revision: Int) { self.revision = revision }
}

/// The foot of a paged grid: asks for the next page as it comes into view, and
/// says so when that page couldn't be had.
struct FeedFooter<Item>: View {
    @ObservedObject var feed: PagedFeed<Item>

    var body: some View {
        if feed.failed {
            Button {
                Task { await feed.more() }
            } label: {
                ActionLabel(symbol: "arrow.clockwise", title: "Couldn't load more. Try again")
            }
            .buttonStyle(GlassButtonStyle())
            .frame(maxWidth: .infinity)
            .padding(.top, 24)
        }
    }
}

/// The state shown in place of a collection that couldn't be fetched at all.
struct FeedFailure: View {
    let retry: () -> Void

    var body: some View {
        EmptyStateView(symbol: "wifi.exclamationmark", message: "Couldn't load this. Check your connection and try again.", retry: retry)
            .frame(minHeight: 240)
    }
}

extension PagedFeed where Item == MediaItem {
    convenience init() { self.init(key: { $0.key }) }

    /// Films and series, which TMDB keeps as two collections, taken page by page
    /// together. If either half fails so does the page, rather than passing off
    /// the other half as the whole of it.
    nonisolated static func pair(
        page: Int, _ fetch: @escaping @Sendable (MediaType, Int) async throws -> Paged<MediaItem>
    ) async throws -> Batch {
        async let films = fetch(.movie, page)
        async let series = fetch(.tv, page)
        let (movies, shows) = try await (films, series)
        return Batch(
            items: interleave(movies.results.stamped(.movie), shows.results.stamped(.tv)),
            totalPages: max(movies.totalPages, shows.totalPages),
            total: movies.totalResults.flatMap { m in shows.totalResults.map { m + $0 } }
        )
    }
}
