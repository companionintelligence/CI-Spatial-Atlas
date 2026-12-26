import Capacitor
import WebKit

/// The web view's controller. It adds the app's own plugins to the ones Capacitor finds, and shows
/// the page in the text size the person chose for their device.
final class AtlasViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(AtlasKeychainPlugin())
        bridge?.registerPluginInstance(AtlasShellPlugin())
        bridge?.registerPluginInstance(OfflineDrivePlugin())
        NotificationCenter.default.addObserver(self, selector: #selector(matchTextSize),
                                               name: UIContentSizeCategory.didChangeNotification, object: nil)
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        matchTextSize()
    }

    /// A web page takes no notice of the text size in Settings. Zooming it does what a browser's own
    /// zoom does: everything grows, and the page lays itself out again for the narrower width. It
    /// stops at 160 percent, and before the page would be narrower or lower than 320 points.
    @objc private func matchTextSize() {
        guard let webView, webView.bounds.width > 0 else { return }
        let size = UITraitCollection(preferredContentSizeCategory: UIApplication.shared.preferredContentSizeCategory)
        let chosen = UIFontMetrics.default.scaledValue(for: 100, compatibleWith: size) / 100
        let zoom = max(1, min(chosen, 1.6, min(webView.bounds.width, webView.bounds.height) / 320))
        if abs(webView.pageZoom - zoom) > 0.01 { webView.pageZoom = zoom }
    }

    #if targetEnvironment(simulator)
    /// The iOS 27 simulators have no working Safe Browsing service. A web view waits for its
    /// answer, so the page never appears (Safari's doesn't either). Devices keep the check.
    override func webViewConfiguration(for instanceConfiguration: InstanceConfiguration) -> WKWebViewConfiguration {
        let configuration = super.webViewConfiguration(for: instanceConfiguration)
        configuration.preferences.isFraudulentWebsiteWarningEnabled = false
        return configuration
    }
    #endif
}
