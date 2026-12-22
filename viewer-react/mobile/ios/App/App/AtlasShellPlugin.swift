import Capacitor
import UIKit

/// What the iPhone and iPad app adds to the bundled viewer: the share sheet for its files and
/// links, and the map files other apps open in Atlas. The viewer's half is
/// viewer-react/src/native/atlasShell.ts.
@objc(AtlasShellPlugin)
final class AtlasShellPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "AtlasShellPlugin"
    let jsName = "AtlasShell"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "save", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "share", returnType: CAPPluginReturnPromise)
    ]

    override func load() {
        NotificationCenter.default.addObserver(self, selector: #selector(openFile(_:)),
                                               name: .capacitorOpenURL, object: nil)
    }

    /// Offers a file the viewer made. The share sheet holds Save to Files, AirDrop and the apps
    /// that open the type.
    @objc func save(_ call: CAPPluginCall) {
        guard let name = call.getString("name"), let data = call.getString("data"),
              let contents = Data(base64Encoded: data) else {
            call.reject("A file needs a name and its contents.")
            return
        }
        do {
            let file = try temporaryFile(named: name)
            try contents.write(to: file, options: .atomic)
            present(file, for: call) {
                try? FileManager.default.removeItem(at: file.deletingLastPathComponent())
            }
        } catch {
            report("The file couldn’t be saved.", error)
            call.reject("The file couldn’t be saved.", nil, error)
        }
    }

    @objc func share(_ call: CAPPluginCall) {
        guard let url = call.getString("url").flatMap(URL.init(string:)) else {
            call.reject("A link is needed to share.")
            return
        }
        present(url, for: call) {}
    }

    private func present(_ item: URL, for call: CAPPluginCall, done: @escaping () -> Void) {
        DispatchQueue.main.async { [weak self] in
            guard let controller = self?.bridge?.viewController, let view = controller.view else {
                done()
                call.reject("The app isn’t on screen.")
                return
            }
            let sheet = UIActivityViewController(activityItems: [item], applicationActivities: nil)
            // An iPad shows the sheet as a popover, and raises an exception when it has no anchor.
            sheet.popoverPresentationController?.sourceView = view
            sheet.popoverPresentationController?.sourceRect = CGRect(x: view.bounds.midX, y: view.bounds.midY,
                                                                    width: 0, height: 0)
            sheet.popoverPresentationController?.permittedArrowDirections = []
            sheet.completionWithItemsHandler = { _, _, _, _ in
                done()
                call.resolve()
            }
            controller.present(sheet, animated: true)
        }
    }

    /// iOS leaves a copy of an opened file in Documents/Inbox. It is moved to a temporary folder,
    /// so the copies don’t pile up there.
    @objc private func openFile(_ notification: Notification) {
        guard let opened = (notification.object as? [String: Any])?["url"] as? URL, opened.isFileURL else { return }
        do {
            let file = try temporaryFile(named: opened.lastPathComponent)
            try FileManager.default.moveItem(at: opened, to: file)
            // Kept until the page asks for it: the app may have been started to open the file.
            notifyListeners("fileOpened", data: ["name": file.lastPathComponent, "url": file.absoluteString],
                            retainUntilConsumed: true)
        } catch {
            report("The file couldn’t be opened.", error)
        }
    }

    /// A file of this name in a folder of its own, so two files never meet.
    private func temporaryFile(named name: String) throws -> URL {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        return folder.appendingPathComponent((name as NSString).lastPathComponent)
    }

    private func report(_ title: String, _ error: Error) {
        DispatchQueue.main.async { [weak self] in
            let alert = UIAlertController(title: title, message: error.localizedDescription, preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: "OK", style: .default))
            self?.bridge?.viewController?.present(alert, animated: true)
        }
    }
}
