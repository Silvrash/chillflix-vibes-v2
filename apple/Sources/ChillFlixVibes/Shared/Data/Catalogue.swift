import Foundation

/// Curated discover filters — a port of `lib/presets.ts`, so the Mac app browses
/// the same shelves as the web and TV apps.
struct Preset: Identifiable, Hashable, Sendable {
    var name: String
    var type: MediaType
    var filters: [String: String]
    var id: String { name }
}

private let currentYear = Calendar.current.component(.year, from: Date())

/// TMDB ORs languages on a pipe.
private let animeFilters = ["with_genres": "16", "with_original_language": animeLanguages.joined(separator: "|")]

let moviePresets: [Preset] = [
    Preset(name: "Recommended Movies", type: .movie, filters: [
        "sort_by": "popularity.desc", "vote_average.gte": "7.5", "vote_count.gte": "250",
        "popularity.lte": "500", "primary_release_date.gte": "\(currentYear - 5)-01-01",
    ]),
    Preset(name: "Popular New Releases", type: .movie, filters: [
        "sort_by": "popularity.desc", "primary_release_date.gte": "\(currentYear)-01-01", "vote_count.gte": "500",
    ]),
    Preset(name: "Top Rated Classics", type: .movie, filters: [
        "sort_by": "vote_average.desc", "primary_release_date.lte": "\(currentYear - 23)-12-31", "vote_count.gte": "1000",
    ]),
    Preset(name: "Action-Packed Thrillers", type: .movie, filters: [
        "with_genres": "28,53", "sort_by": "popularity.desc", "vote_count.gte": "200",
    ]),
    Preset(name: "Epic Sci-Fi Adventures", type: .movie, filters: [
        "with_genres": "878", "sort_by": "popularity.desc", "vote_count.gte": "300",
    ]),
    Preset(name: "Animated Blockbusters", type: .movie, filters: ["with_genres": "16", "sort_by": "revenue.desc"]),
    Preset(name: "Horror Movies for the Brave", type: .movie, filters: [
        "with_genres": "27", "vote_average.gte": "6.0", "sort_by": "vote_count.desc",
    ]),
    Preset(name: "Critically Acclaimed Documentaries", type: .movie, filters: [
        "with_genres": "99", "sort_by": "vote_average.desc", "vote_count.gte": "200",
    ]),
]

let tvPresets: [Preset] = [
    Preset(name: "Recommended TV Shows", type: .tv, filters: [
        "sort_by": "popularity.desc", "vote_average.gte": "7.5", "vote_count.gte": "100",
        "popularity.lte": "500", "first_air_date.gte": "\(currentYear - 5)-01-01",
    ]),
    Preset(name: "Trending TV Shows", type: .tv, filters: [
        "sort_by": "popularity.desc", "first_air_date.lte": "\(currentYear)-01-01", "vote_count.gte": "500",
    ]),
    Preset(name: "Thrilling Action Shows", type: .tv, filters: [
        "with_genres": "10759,80", "sort_by": "popularity.desc", "vote_count.gte": "200",
    ]),
    Preset(name: "Epic Sci-Fi TV Shows", type: .tv, filters: [
        "with_genres": "10765", "sort_by": "popularity.desc", "vote_count.gte": "300",
    ]),
    Preset(name: "Classic TV Hits", type: .tv, filters: [
        "sort_by": "vote_average.desc", "first_air_date.lte": "\(currentYear - 23)-12-31", "vote_count.gte": "100",
    ]),
    Preset(name: "Insightful Documentary Series", type: .tv, filters: [
        "with_genres": "99", "sort_by": "vote_average.desc", "vote_count.gte": "200",
    ]),
]

let animePresets: [Preset] = [
    Preset(name: "Popular Anime", type: .tv, filters: animeFilters.merging([
        "sort_by": "popularity.desc", "vote_count.gte": "50",
    ]) { _, new in new }),
    Preset(name: "Top Rated Anime", type: .tv, filters: animeFilters.merging([
        "sort_by": "vote_average.desc", "vote_count.gte": "200",
    ]) { _, new in new }),
    Preset(name: "Anime Films", type: .movie, filters: animeFilters.merging([
        "sort_by": "popularity.desc", "vote_count.gte": "100",
    ]) { _, new in new }),
]

enum BrowseSection: String, CaseIterable, Identifiable, Sendable {
    case movies, tv, anime

    var id: String { rawValue }
    var label: String {
        switch self {
        case .movies: "Movies"
        case .tv: "TV Shows"
        case .anime: "Anime"
        }
    }
    var presets: [Preset] {
        switch self {
        case .movies: moviePresets
        case .tv: tvPresets
        case .anime: animePresets
        }
    }
}

/// Every shelf, round-robined across movies / TV / anime so the home screen
/// stays varied all the way down.
let homeShelves: [Preset] = {
    var out: [Preset] = []
    let lists = [moviePresets, tvPresets, animePresets]
    var index = 0
    while lists.contains(where: { index < $0.count }) {
        for list in lists where index < list.count { out.append(list[index]) }
        index += 1
    }
    return out
}()

/// Playback goes through the site's `/embed` route, which builds the provider
/// URL itself — so this app never constructs one. It only needs the labels and
/// the id of the chosen player, mirroring `data/Streams.kt`.
///
/// The label is the provider's own name, spelled as on the site. The id strings are shared with the site and the TV app and must match
/// them exactly.
struct PlayerChoice: Identifiable, Hashable, Sendable {
    let id: String
    let label: String
}

/// The same lineups the site builds. Anime follows `getAnimeServers`: ZokoAnime
/// (which needs a MAL id), megaplay, vidnest's two sources, then vidlink — or
/// vidlink second for a show the anime index doesn't hold. An anime whose ids
/// can't be found plays from the general lineup. Films drop vidsrc.to.
func players(for type: MediaType, isAnime: Bool, ids: AnimeIds?) -> [PlayerChoice] {
    var lineup = type == .tv ? ["vidlink", "vidsrc-embed", "vidsrc-to"] : ["vidlink", "vidsrc-embed"]
    if isAnime, let ids, ids.anilistId != nil {
        lineup = (ids.malId == nil ? [] : ["zokoanime"]) + ["megaplay", "animepahe", "vidnest"]
        lineup.insert("vidlink", at: ids.unmapped ? 1 : lineup.count)
    }
    return lineup.map { PlayerChoice(id: $0, label: playerNames[$0] ?? $0) }
}

private let playerNames = [
    "vidlink": "VidLink",
    "vidsrc-embed": "VidSrc",
    "vidsrc-to": "VidSrc.to",
    "zokoanime": "ZokoAnime",
    "megaplay": "MegaPlay",
    "animepahe": "AnimePahe",
    "vidnest": "VidNest",
]

/// Whether the player's page may replace itself with this address. An ad that
/// sets `top.location` would otherwise take the film's place, so the page only
/// ever moves within the site; the players themselves live in a frame.
func staysOnSite(_ url: URL?) -> Bool {
    guard let url else { return false }
    if url.scheme == "about" { return true }
    return url.scheme == "https" && url.host == URL(string: TmdbClient.siteURL)?.host
}

/// The chrome-less player page on the site. Building the URL here — rather than
/// a provider URL — keeps every client pointed at one place, so a fix to the
/// player lineup reaches all of them without shipping a new app.
func embedURL(type: MediaType, id: Int, season: Int, episode: Int, player: String, anilistId: Int?) -> URL {
    var components = URLComponents(string: "\(TmdbClient.siteURL)/embed/\(type.rawValue)/\(id)")!
    var items = [URLQueryItem(name: "player", value: player)]
    if type == .tv {
        items.append(URLQueryItem(name: "season", value: String(season)))
        items.append(URLQueryItem(name: "episode", value: String(episode)))
    }
    if let anilistId { items.append(URLQueryItem(name: "anilist", value: String(anilistId))) }
    components.queryItems = items
    return components.url!
}
