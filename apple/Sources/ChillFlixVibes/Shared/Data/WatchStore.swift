import Foundation

/// Local playback state — the Swift counterpart of `lib/storage.ts` and the TV
/// app's `WatchStore.kt`. Small enough for UserDefaults; the point is that
/// "Continue watching" is the shortest path back into a series.
struct WatchEntry: Codable, Identifiable, Hashable, Sendable {
    let id: Int
    let type: String
    let title: String
    var posterPath: String?
    var backdropPath: String?
    var season: Int = 1
    var episode: Int = 1
    var updatedAt: Date = .now

    var mediaType: MediaType { MediaType.from(type) }

    var asMediaItem: MediaItem {
        var item = MediaItem(id: id)
        item.title = title
        item.posterPath = posterPath
        item.backdropPath = backdropPath
        item.mediaTypeRaw = type
        return item
    }
}

@MainActor
final class WatchStore: ObservableObject {
    static let shared = WatchStore()

    @Published private(set) var continueWatching: [WatchEntry] = []

    private let defaults = UserDefaults.standard
    private let key = "continue-watching"
    private let maxEntries = 20

    private init() { load() }

    private func load() {
        guard let data = defaults.data(forKey: key),
              let entries = try? JSONDecoder().decode([WatchEntry].self, from: data) else { return }
        continueWatching = entries.sorted { $0.updatedAt > $1.updatedAt }
        // Places saved before they had a key of their own.
        for entry in continueWatching where defaults.object(forKey: placeKey(entry.type, entry.id)) == nil {
            savePlace(entry)
        }
    }

    /// Every title keeps its own place. Reading it out of `continueWatching`
    /// lost it as soon as twenty other titles had been started.
    private func placeKey(_ type: String, _ id: Int) -> String { "place-\(type)-\(id)" }

    private func savePlace(_ entry: WatchEntry) {
        defaults.set([entry.season, entry.episode], forKey: placeKey(entry.type, entry.id))
    }

    private func place(_ type: MediaType, _ id: Int) -> [Int]? {
        guard let saved = defaults.array(forKey: placeKey(type.rawValue, id)) as? [Int], saved.count == 2 else { return nil }
        return saved
    }

    /// Where the user last was in this title, defaulting to S1·E1.
    func lastWatched(_ type: MediaType, _ id: Int) -> (season: Int, episode: Int) {
        guard let place = place(type, id) else { return (1, 1) }
        return (place[0], place[1])
    }

    /// Whether the user has ever started this title.
    func hasStarted(_ type: MediaType, _ id: Int) -> Bool { place(type, id) != nil }

    /// Records a title as in progress, moving it to the front of the shelf.
    func record(_ entry: WatchEntry) {
        var updated = continueWatching.filter { !($0.id == entry.id && $0.type == entry.type) }
        var fresh = entry
        fresh.updatedAt = .now
        savePlace(fresh)
        updated.insert(fresh, at: 0)
        continueWatching = Array(updated.prefix(maxEntries))
        if let data = try? JSONEncoder().encode(continueWatching) {
            defaults.set(data, forKey: key)
        }
    }
}
