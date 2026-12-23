//! ChillFlixVibes for Windows.
//!
//! A window around the site, not a rewrite of it. The Mac and iOS apps share a
//! Swift codebase and the TV app is Kotlin; there is nothing native to share
//! with Windows, and the site is already the best version of the interface —
//! responsive, signed in, playing. So this is that site in WebView2, which
//! every Windows 10 and 11 machine already has: a real window with the app's
//! own icon and taskbar identity, at a few megabytes rather than the hundred
//! and fifty a bundled browser would cost.
//!
//! Sign-in works as it does on the web. The site sends the viewer to TMDB and
//! back in the same window, and the session cookie lands in WebView2's own
//! store under `%LOCALAPPDATA%\com.chillflixvibes.windows`, where it persists
//! between launches.

use tauri::webview::NewWindowResponse;
use tauri::{Theme, Url, WebviewUrl, WebviewWindowBuilder};

/// The deployment this window shows.
const SITE: &str = "https://chillflixvibes.vercel.app";

/// The hosts a new-window request is allowed to reach, and it reaches them in
/// the system browser rather than in a window of ours.
///
/// Everything else is refused, silently. Nearly every new-window request from
/// a streaming page is a popup the embed provider is trying to open, and in a
/// browser those land as tabs; here they land nowhere. The site's own outward
/// links — TMDB's page for a title, the source on GitHub — are the exceptions.
const OPENS_OUTSIDE: &[&str] = &["themoviedb.org", "www.themoviedb.org", "github.com", "www.github.com"];

/// The hosts the window itself may go to: the site, and TMDB for signing in,
/// which sends the viewer there and back in this same window.
const OPENS_INSIDE: &[&str] = &["chillflixvibes.vercel.app", "themoviedb.org", "www.themoviedb.org"];

/// Whether an address is an ordinary web page on one of these hosts.
///
/// The scheme matters as much as the host. `file://github.com/share/x.exe` has
/// an allowed host too, and the system would open it as a network file.
fn is_web_page_on(url: &Url, hosts: &[&str]) -> bool {
    url.scheme() == "https" && url.host_str().is_some_and(|host| hosts.contains(&host))
}

/// Whether the window may go to this address. An ad inside a player that sets
/// `top.location` would otherwise replace the app, which has no Back button.
///
/// WebView2 asks only about the window's own page. The Mac's web view, used
/// for test builds, asks about the frames inside it as well and doesn't say
/// which it is asking about, so there nothing can be refused.
fn may_navigate(url: &Url) -> bool {
    !cfg!(windows) || url.as_str() == "about:blank" || is_web_page_on(url, OPENS_INSIDE)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // Remembers where the window was and how big, between launches. Works
        // from Rust alone; the page never talks to it.
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .setup(|app| {
            // Built here rather than declared in tauri.conf.json so the
            // handlers below can be attached — there is no configuration key
            // for them.
            WebviewWindowBuilder::new(app, "main", WebviewUrl::External(SITE.parse().expect("site url")))
                .title("ChillFlixVibes")
                .inner_size(1280.0, 800.0)
                .min_inner_size(960.0, 600.0)
                .theme(Some(Theme::Dark))
                .center()
                .on_navigation(may_navigate)
                .on_new_window(|url, _features| {
                    if is_web_page_on(&url, OPENS_OUTSIDE) {
                        let _ = tauri_plugin_opener::open_url(url.as_str(), None::<&str>);
                    }
                    NewWindowResponse::Deny
                })
                .build()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running ChillFlixVibes");
}

#[cfg(test)]
mod tests {
    use super::*;

    fn allowed(url: &str, hosts: &[&str]) -> bool {
        is_web_page_on(&url.parse().expect("test url"), hosts)
    }

    #[test]
    fn the_window_stays_on_the_site_and_sign_in() {
        assert!(allowed("https://chillflixvibes.vercel.app/watch/tv/1399?season=1", OPENS_INSIDE));
        assert!(allowed("https://www.themoviedb.org/auth/access?request_token=x", OPENS_INSIDE));
        assert!(!allowed("https://ads.example/landing", OPENS_INSIDE));
        assert!(!allowed("https://chillflixvibes.vercel.app.ads.example/", OPENS_INSIDE));
        assert!(!allowed("http://chillflixvibes.vercel.app/", OPENS_INSIDE));
    }

    #[test]
    fn only_web_pages_open_outside() {
        assert!(allowed("https://github.com/Silvrash", OPENS_OUTSIDE));
        assert!(!allowed("file://github.com/share/x.exe", OPENS_OUTSIDE));
        assert!(!allowed("ms-settings://github.com/", OPENS_OUTSIDE));
    }
}
