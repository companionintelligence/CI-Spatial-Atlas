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

/// Building even an empty WKWebView can contact the system resolver. Leave
/// the Capacitor controller unconstructed until the person opens the explorer.
@MainActor
struct OfflineLaunch: View {
    let client: String
    let explorerTitle: String
    let symbol: String
    let openExplorer: () -> Void
    private let maps = DriveRegion.installed.map(\.name)
    @State private var showPlanner = false

    private static var localOnly: Bool {
        #if CI_LOCAL_ONLY
        return true
        #else
        // Vite persists the policy in the signed HTML, including when Xcode
        // runs in a different environment from the web build.
        guard let index = Bundle.main.url(forResource: "index", withExtension: "html", subdirectory: "public"),
              let html = try? String(contentsOf: index, encoding: .utf8) else { return true }
        return html.contains(#"<meta name="ci-local-only""#)
        #endif
    }

    static func install(in window: UIWindow, explorerTitle: String, symbol: String,
                        makeExplorer: @escaping () -> UIViewController) {
        guard localOnly else {
            window.rootViewController = makeExplorer()
            return
        }
        let client = Bundle.main.object(forInfoDictionaryKey: "CFBundleDisplayName") as? String ?? "Companion"
        let home = OfflineLaunch(client: client, explorerTitle: explorerTitle, symbol: symbol) { [weak window] in
            window?.rootViewController = makeExplorer()
        }
        window.rootViewController = UIHostingController(rootView: home)
    }

    var body: some View {
        GeometryReader { geometry in
            ScrollView {
                VStack(spacing: 24) {
                    Image(systemName: symbol)
                        .font(.system(size: 60, weight: .light))
                        .foregroundStyle(.mint)
                        .accessibilityHidden(true)
                    Text(client).font(.largeTitle.bold()).accessibilityAddTraits(.isHeader)
                    VStack(spacing: 14) {
                        if maps.isEmpty {
                            Label("No regional map installed", systemImage: "map")
                        } else {
                            Label(maps.joined(separator: " · "), systemImage: "map.fill").font(.headline)
                            Text("Plan a drive and hear directions with the screen locked. Maps and voice stay on this device.")
                                .foregroundStyle(.secondary)
                            Button { showPlanner = true } label: {
                                Label("Offline directions", systemImage: "car.fill")
                                    .frame(maxWidth: .infinity)
                            }
                            .buttonStyle(.borderedProminent)
                            .tint(.mint)
                            .foregroundStyle(.black)
                        }
                    }
                    .padding(20)
                    .background(.white.opacity(0.08), in: RoundedRectangle(cornerRadius: 22))
                    VStack(spacing: 10) {
                        Button(explorerTitle, action: openExplorer).buttonStyle(.bordered).tint(.mint)
                        Text("Opening the explorer starts the system web view, which may contact the DNS resolver.")
                            .font(.footnote).foregroundStyle(.secondary)
                    }
                }
                .controlSize(.large)
                .multilineTextAlignment(.center)
                .frame(maxWidth: 420)
                .padding(24)
                .frame(maxWidth: .infinity, minHeight: geometry.size.height)
            }
        }
        .background(Color(red: 0.016, green: 0.086, blue: 0.125).ignoresSafeArea())
        .environment(\.colorScheme, .dark)
        .fullScreenCover(isPresented: $showPlanner) {
            OfflineDriveView(client: client) { showPlanner = false }
        }
    }
}
