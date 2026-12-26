import SwiftUI

// Entry for the standalone, local-only distribution. The full app presents the
// same view from the native plugin without initializing a second UIApplication.
@main
struct DriveApp: App {
    private let client = Bundle.main.object(forInfoDictionaryKey: "CFBundleName") as? String ?? "Drive"
    init() {
        #if CI_DRIVE_TEST && targetEnvironment(simulator)
        DriveAudit.begin()
        #endif
    }
    var body: some Scene {
        WindowGroup {
            #if CI_DRIVE_TEST && targetEnvironment(simulator)
            OfflineDriveView(client: client, origin: "", destination: "42.5098, 1.5381")
            #else
            OfflineDriveView(client: client)
            #endif
        }
    }
}
