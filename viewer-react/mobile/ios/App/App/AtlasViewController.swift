import Capacitor
import WebKit

/// The web view's controller. It adds the app's own plugin to the ones Capacitor finds.
final class AtlasViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(AtlasShellPlugin())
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
