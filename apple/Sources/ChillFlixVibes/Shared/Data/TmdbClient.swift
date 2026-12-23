import Foundation

/// Talks to the ChillFlixVibes deployment's own route handlers rather than to
/// TMDB directly: `/api/tmdb/<path>` proxies TMDB with the bearer token attached
/// server-side, so no API token ships inside the app — and the proxy's CDN
/// caching benefits this client too.
///
/// Responses are memoised for an hour. Browsing means a lot of back-and-forth
/// between shelves and detail pages, and re-fetching every time is what makes an
/// app feel sluggish — but a Mac app can stay open for days, so nothing is kept
/// for good. An expired response still answers when the network can't.
actor TmdbClient {
    static let shared = TmdbClient()

    /// The deployment this app reads from.
    nonisolated static let siteURL = "https://chillflixvibes.vercel.app"

    private let session: URLSession = {
        let config = URLSessionConfiguration.default
        config.timeoutIntervalForRequest = 20
        config.urlCache = URLCache(memoryCapacity: 16 << 20, diskCapacity: 128 << 20)
        return URLSession(configuration: config)
    }()

    /// How long a response is reused before it is asked for again.
    nonisolated static let freshFor: TimeInterval = 60 * 60

    private var memo: [String: (data: Data, savedAt: Date)] = [:]
    private let decoder = JSONDecoder()

    private func data(path: String, query: [String: String] = [:]) async throws -> Data {
        var components = URLComponents(string: Self.siteURL + path)!
        if !query.isEmpty {
            components.queryItems = query.map { URLQueryItem(name: $0.key, value: $0.value) }
        }
        let url = components.url!
        let kept = memo[url.absoluteString]
        if let kept, Date().timeIntervalSince(kept.savedAt) < Self.freshFor { return kept.data }

        var request = URLRequest(url: url)
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        do {
            let (data, response) = try await session.data(for: request)
            guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else {
                throw URLError(.badServerResponse)
            }
            // `no-store` marks an answer put together around a failed lookup,
            // which must not be the one that sticks.
            if http.value(forHTTPHeaderField: "Cache-Control")?.contains("no-store") != true {
                if memo.count > 250 { memo.removeAll(keepingCapacity: true) }
                memo[url.absoluteString] = (data, Date())
            }
            return data
        } catch {
            if let kept { return kept.data }
            throw error
        }
    }

    private func get<T: Decodable>(_ path: String, _ query: [String: String] = [:]) async throws -> T {
        try decoder.decode(T.self, from: await data(path: "/api/tmdb" + path, query: query))
    }

    /// Mixed movies and shows, each tagged with its own `media_type`.
    func trending(window: String = "day") async throws -> [MediaItem] {
        let page: Paged<MediaItem> = try await get("/trending/all/\(window)")
        return page.results.filter { $0.mediaTypeRaw == "movie" || $0.mediaTypeRaw == "tv" }
    }

    func discover(_ type: MediaType, filters: [String: String], page: Int = 1) async throws -> Paged<MediaItem> {
        try await get("/discover/\(type.rawValue)", filters.merging(["page": String(page)]) { _, new in new })
    }

    func search(_ type: MediaType, query: String) async throws -> Paged<MediaItem> {
        try await get("/search/\(type.rawValue)", ["query": query, "page": "1", "include_adult": "false"])
    }

    func details(_ type: MediaType, id: Int) async throws -> MediaDetails {
        try await get("/\(type.rawValue)/\(id)", ["append_to_response": "credits"])
    }

    func season(tvId: Int, number: Int) async throws -> SeasonDetails {
        try await get("/tv/\(tvId)/season/\(number)")
    }

    func recommendations(_ type: MediaType, id: Int) async throws -> [MediaItem] {
        let page: Paged<MediaItem> = try await get("/\(type.rawValue)/\(id)/recommendations")
        return page.results
    }

    /// TMDB id → anime ids, via the site's `/api/anime-id` handler. The anime
    /// players are keyed by these; nil means "use the TMDB players".
    ///
    /// The type goes along because TMDB numbers films and series separately, and
    /// the site searches by title only when it knows which of the two to ask.
    func animeIds(_ type: MediaType, id: Int) async -> AnimeIds? {
        guard let data = try? await data(path: "/api/anime-id/\(id)", query: ["type": type.rawValue]) else { return nil }
        return try? decoder.decode(AnimeIds.self, from: data)
    }
}
