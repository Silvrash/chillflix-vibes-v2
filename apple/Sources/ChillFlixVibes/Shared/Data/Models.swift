import Foundation

/// TMDB response models — the Swift counterpart of `lib/tmdb/queries.ts` and of
/// the TV app's `data/Models.kt`. Only the fields the UI renders are declared;
/// everything else is ignored, so TMDB can keep adding fields harmlessly.

enum MediaType: String, Codable, Sendable {
    case movie, tv

    static func from(_ slug: String?) -> MediaType { slug == "tv" ? .tv : .movie }
}

///
/// Every model reads its fields one by one with a fallback. A synthesised
/// decoder ignores the defaults written beside the properties and throws on the
/// first missing key — and TMDB leaves out whatever doesn't apply, so a film
/// has no `seasons` and one absent field would cost the whole page.
extension KeyedDecodingContainer {
    func value<T: Decodable>(_ key: Key, or fallback: T) throws -> T {
        try decodeIfPresent(T.self, forKey: key) ?? fallback
    }
}

struct Paged<T: Decodable & Sendable>: Decodable, Sendable {
    var page: Int = 1
    var results: [T] = []
    var totalPages: Int = 1
    var totalResults: Int?

    enum CodingKeys: String, CodingKey {
        case page, results
        case totalPages = "total_pages"
        case totalResults = "total_results"
    }
}

extension Paged {
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.init(
            page: try c.value(.page, or: 1), results: try c.value(.results, or: []),
            totalPages: try c.value(.totalPages, or: 1),
            totalResults: try c.decodeIfPresent(Int.self, forKey: .totalResults)
        )
    }
}

struct Genre: Decodable, Sendable, Hashable {
    let id: Int
    var name: String = ""

    enum CodingKeys: String, CodingKey { case id, name }
}

extension Genre {
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.init(id: try c.decode(Int.self, forKey: .id), name: try c.value(.name, or: ""))
    }
}

struct MediaItem: Decodable, Sendable, Identifiable, Hashable {
    let id: Int
    var title: String?
    var name: String?
    var overview: String = ""
    var posterPath: String?
    var backdropPath: String?
    var voteAverage: Double = 0
    var popularity: Double = 0
    var releaseDate: String?
    var firstAirDate: String?
    var mediaTypeRaw: String?
    var genreIds: [Int] = []
    var originalLanguage: String?

    enum CodingKeys: String, CodingKey {
        case id, title, name, overview, popularity
        case posterPath = "poster_path"
        case backdropPath = "backdrop_path"
        case voteAverage = "vote_average"
        case releaseDate = "release_date"
        case firstAirDate = "first_air_date"
        case mediaTypeRaw = "media_type"
        case genreIds = "genre_ids"
        case originalLanguage = "original_language"
    }

    /// What a list tells its cards apart by. Not `id`: TMDB numbers films and
    /// series separately, so film 1402 and series 1402 are two titles, and a
    /// row holding both would draw one of them twice.
    var key: String { "\(mediaTypeRaw ?? "")-\(id)" }

    var isAnime: Bool { isAnimation(genreIds) && isAnimeLanguage(originalLanguage) }

    var displayTitle: String { title ?? name ?? "" }
    var year: String? {
        let date = releaseDate ?? firstAirDate ?? ""
        return date.count >= 4 ? String(date.prefix(4)) : nil
    }

    /// `/trending/all` tags each result with its own type; discover and search
    /// responses don't, so the caller's list type is the fallback.
    func mediaType(fallback: MediaType) -> MediaType {
        mediaTypeRaw.map { MediaType.from($0) } ?? fallback
    }
}

extension MediaItem {
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.init(id: try c.decode(Int.self, forKey: .id))
        title = try c.decodeIfPresent(String.self, forKey: .title)
        name = try c.decodeIfPresent(String.self, forKey: .name)
        overview = try c.value(.overview, or: "")
        posterPath = try c.decodeIfPresent(String.self, forKey: .posterPath)
        backdropPath = try c.decodeIfPresent(String.self, forKey: .backdropPath)
        voteAverage = try c.value(.voteAverage, or: 0)
        popularity = try c.value(.popularity, or: 0)
        releaseDate = try c.decodeIfPresent(String.self, forKey: .releaseDate)
        firstAirDate = try c.decodeIfPresent(String.self, forKey: .firstAirDate)
        mediaTypeRaw = try c.decodeIfPresent(String.self, forKey: .mediaTypeRaw)
        genreIds = try c.value(.genreIds, or: [])
        originalLanguage = try c.decodeIfPresent(String.self, forKey: .originalLanguage)
    }
}

/// What this app means by anime — the pair of tests in `lib/tmdb/anime.ts`:
/// animation, in Japanese or, for donghua, Chinese.
let animeLanguages = ["ja", "zh"]
func isAnimeLanguage(_ language: String?) -> Bool { language.map(animeLanguages.contains) ?? false }
func isAnimation(_ genres: [Int]) -> Bool { genres.contains(16) }

struct CastMember: Decodable, Sendable, Identifiable, Hashable {
    let id: Int
    var name: String = ""
    var character: String = ""
    var profilePath: String?

    enum CodingKeys: String, CodingKey {
        case id, name, character
        case profilePath = "profile_path"
    }
}

extension CastMember {
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.init(
            id: try c.decode(Int.self, forKey: .id), name: try c.value(.name, or: ""),
            character: try c.value(.character, or: ""),
            profilePath: try c.decodeIfPresent(String.self, forKey: .profilePath)
        )
    }
}

struct Credits: Decodable, Sendable {
    var cast: [CastMember] = []

    enum CodingKeys: String, CodingKey { case cast }
}

extension Credits {
    init(from decoder: Decoder) throws {
        self.init(cast: try decoder.container(keyedBy: CodingKeys.self).value(.cast, or: []))
    }
}

struct Season: Decodable, Sendable, Identifiable, Hashable {
    var id: Int = 0
    var name: String = ""
    var seasonNumber: Int = 0
    var episodeCount: Int = 0

    enum CodingKeys: String, CodingKey {
        case id, name
        case seasonNumber = "season_number"
        case episodeCount = "episode_count"
    }
}

extension Season {
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.init(
            id: try c.value(.id, or: 0), name: try c.value(.name, or: ""),
            seasonNumber: try c.value(.seasonNumber, or: 0), episodeCount: try c.value(.episodeCount, or: 0)
        )
    }
}

struct Episode: Decodable, Sendable, Identifiable, Hashable {
    var id: Int = 0
    var name: String = ""
    var overview: String = ""
    var episodeNumber: Int = 0
    var stillPath: String?
    var airDate: String?

    enum CodingKeys: String, CodingKey {
        case id, name, overview
        case episodeNumber = "episode_number"
        case stillPath = "still_path"
        case airDate = "air_date"
    }
}

extension Episode {
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.init(
            id: try c.value(.id, or: 0), name: try c.value(.name, or: ""), overview: try c.value(.overview, or: ""),
            episodeNumber: try c.value(.episodeNumber, or: 0),
            stillPath: try c.decodeIfPresent(String.self, forKey: .stillPath),
            airDate: try c.decodeIfPresent(String.self, forKey: .airDate)
        )
    }
}

struct SeasonDetails: Decodable, Sendable {
    var episodes: [Episode] = []

    enum CodingKeys: String, CodingKey { case episodes }
}

extension SeasonDetails {
    init(from decoder: Decoder) throws {
        self.init(episodes: try decoder.container(keyedBy: CodingKeys.self).value(.episodes, or: []))
    }
}

struct MediaDetails: Decodable, Sendable {
    var id: Int = 0
    var title: String?
    var name: String?
    var overview: String = ""
    var posterPath: String?
    var backdropPath: String?
    var voteAverage: Double = 0
    var releaseDate: String?
    var firstAirDate: String?
    var originalLanguage: String?
    var runtime: Int?
    var episodeRunTime: [Int] = []
    var numberOfSeasons: Int = 0
    var genres: [Genre] = []
    var seasons: [Season] = []
    var credits: Credits?

    enum CodingKeys: String, CodingKey {
        case id, title, name, overview, runtime, genres, seasons, credits
        case posterPath = "poster_path"
        case backdropPath = "backdrop_path"
        case voteAverage = "vote_average"
        case releaseDate = "release_date"
        case firstAirDate = "first_air_date"
        case originalLanguage = "original_language"
        case episodeRunTime = "episode_run_time"
        case numberOfSeasons = "number_of_seasons"
    }

    var displayTitle: String { title ?? name ?? "" }
    var year: String? {
        let date = releaseDate ?? firstAirDate ?? ""
        return date.count >= 4 ? String(date.prefix(4)) : nil
    }
    var runtimeMinutes: Int? { runtime ?? episodeRunTime.first }
    /// Seasons excluding "Specials" (season 0), which the players don't carry.
    var airedSeasons: [Season] { seasons.filter { $0.seasonNumber > 0 } }
    /// Anime streams from its own providers, detected the same way the web app
    /// does it.
    var isAnime: Bool { isAnimation(genres.map(\.id)) && isAnimeLanguage(originalLanguage) }
}

extension MediaDetails {
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        self.init()
        id = try c.value(.id, or: 0)
        title = try c.decodeIfPresent(String.self, forKey: .title)
        name = try c.decodeIfPresent(String.self, forKey: .name)
        overview = try c.value(.overview, or: "")
        posterPath = try c.decodeIfPresent(String.self, forKey: .posterPath)
        backdropPath = try c.decodeIfPresent(String.self, forKey: .backdropPath)
        voteAverage = try c.value(.voteAverage, or: 0)
        releaseDate = try c.decodeIfPresent(String.self, forKey: .releaseDate)
        firstAirDate = try c.decodeIfPresent(String.self, forKey: .firstAirDate)
        originalLanguage = try c.decodeIfPresent(String.self, forKey: .originalLanguage)
        runtime = try c.decodeIfPresent(Int.self, forKey: .runtime)
        episodeRunTime = try c.value(.episodeRunTime, or: [])
        numberOfSeasons = try c.value(.numberOfSeasons, or: 0)
        genres = try c.value(.genres, or: [])
        seasons = try c.value(.seasons, or: [])
        credits = try c.decodeIfPresent(Credits.self, forKey: .credits)
    }
}

struct AnimeIds: Decodable, Sendable {
    var anilistId: Int?
    var malId: Int?
    var source: String?

    /// Found by title because the anime index has no row for the show. The site
    /// moves vidlink up to second for these; see `getAnimeServers`.
    var unmapped: Bool { source == "anilist-title" }
}

enum TmdbImage {
    private static let base = "https://image.tmdb.org/t/p/"
    static func url(_ path: String?, size: String = "w342") -> URL? {
        guard let path, !path.isEmpty else { return nil }
        return URL(string: base + size + path)
    }
}
