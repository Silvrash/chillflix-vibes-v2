import WebKit

/// Keeps the player's page where it is. Ads inside a player try to send the
/// whole page to their own, which would replace the film; the frame the player
/// lives in is left alone, and a window an ad opens never had anywhere to go.
final class NavigationGuard: NSObject, WKNavigationDelegate {
    func webView(
        _ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
        guard let frame = action.targetFrame else { return decisionHandler(.cancel) }
        decisionHandler(!frame.isMainFrame || staysOnSite(action.request.url) ? .allow : .cancel)
    }
}
