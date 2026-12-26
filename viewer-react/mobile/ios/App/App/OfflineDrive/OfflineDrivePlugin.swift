import Capacitor
import SwiftUI
import WebKit

@objc(OfflineDrivePlugin)
final class OfflineDrivePlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "OfflineDrivePlugin"
    let jsName = "OfflineDrive"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "available", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "open", returnType: CAPPluginReturnPromise)
    ]

    @objc func available(_ call: CAPPluginCall) {
        let regions = DriveRegion.installed.map(\.name)
        call.resolve(["enabled": !regions.isEmpty, "regions": regions])
    }

    @objc func open(_ call: CAPPluginCall) {
        DispatchQueue.main.async { [weak self] in
            guard let bridge = self?.bridge, let url = bridge.webView?.url,
                  url.scheme == "capacitor", url.host == "localhost",
                  !DriveRegion.installed.isEmpty, UIApplication.shared.applicationState == .active,
                  let presenter = bridge.viewController, presenter.presentedViewController == nil else {
                call.reject("Driving is unavailable.")
                return
            }
            let client = Bundle.main.object(forInfoDictionaryKey: "CFBundleDisplayName") as? String ?? "Drive"
            let screen = OfflineDriveView(client: client,
                origin: String((call.getString("origin") ?? "").prefix(120)),
                destination: String((call.getString("destination") ?? "").prefix(120))) { [weak presenter] in
                    presenter?.dismiss(animated: true)
                }
            let controller = UIHostingController(rootView: screen)
            controller.modalPresentationStyle = .fullScreen
            presenter.present(controller, animated: true) { call.resolve() }
        }
    }
}
