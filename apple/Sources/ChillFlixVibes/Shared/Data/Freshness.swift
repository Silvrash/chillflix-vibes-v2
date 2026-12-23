import SwiftUI

#if os(iOS)
import UIKit
#else
import AppKit
#endif

/// The app coming back to the front, on either platform.
let appBecameActive: Notification.Name = {
    #if os(iOS)
    UIApplication.didBecomeActiveNotification
    #else
    NSApplication.didBecomeActiveNotification
    #endif
}()

/// Goes up when the app comes back to the front after its lists have gone
/// stale. Screens use it as a task id, so "Trending Today" on an app left open
/// overnight is today's.
@MainActor
final class Freshness: ObservableObject {
    static let shared = Freshness()

    @Published private(set) var stamp = 0
    private var loadedAt = Date()
    private var observer: NSObjectProtocol?

    private init() {
        observer = NotificationCenter.default.addObserver(forName: appBecameActive, object: nil, queue: .main) { [weak self] _ in
            Task { @MainActor in self?.check() }
        }
    }

    private func check() {
        guard Date().timeIntervalSince(loadedAt) >= TmdbClient.freshFor else { return }
        loadedAt = Date()
        stamp += 1
    }
}
