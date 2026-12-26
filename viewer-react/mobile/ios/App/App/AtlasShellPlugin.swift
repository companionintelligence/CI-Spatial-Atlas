import Capacitor
import CoreML
import ImageIO
import UIKit
import UniformTypeIdentifiers
import Vision
import WebKit

/// What the iPhone and iPad app adds to the bundled viewer: the share sheet for its files and
/// links, the map files other apps open in Atlas, and a second copy of what people make. The
/// viewer's half is viewer-react/src/native/atlasShell.ts and, for the copy, keptData.ts beside it.
@objc(AtlasShellPlugin)
final class AtlasShellPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "AtlasShellPlugin"
    let jsName = "AtlasShell"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "classifyPhoto", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "save", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "share", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "keep", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "kept", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "readKept", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "forget", returnType: CAPPluginReturnPromise)
    ]

    /// Where files wait on their way in or out. Emptied at every start, because the page can take
    /// its time to read one, and iOS may end the app before a share sheet closes.
    private let passing = FileManager.default.temporaryDirectory.appendingPathComponent("AtlasShell", isDirectory: true)
    private let photoQueue = DispatchQueue(label: "AtlasShell.photos", qos: .utility, autoreleaseFrequency: .workItem)

    override func load() {
        try? FileManager.default.removeItem(at: passing)
        NotificationCenter.default.addObserver(self, selector: #selector(openFile(_:)),
                                               name: .capacitorOpenURL, object: nil)
    }

    /// One thumbnail at a time, entirely in memory. Distinguish a failed
    /// classifier from a photo that has no confident scene suggestions.
    @objc func classifyPhoto(_ call: CAPPluginCall) {
        photoQueue.async {
            call.resolve(AtlasPhotoHints.classify(call.getString("jpeg") ?? ""))
        }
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

    /// Keeps a copy, in place of an earlier one with the same name.
    @objc func keep(_ call: CAPPluginCall) {
        answer(call) { copies in
            try Data(call.getString("text", "").utf8).write(to: self.file(for: call, in: copies), options: .atomic)
            return [:]
        }
    }

    /// The names of the copies.
    @objc func kept(_ call: CAPPluginCall) {
        answer(call) { copies in
            ["names": try FileManager.default.contentsOfDirectory(atPath: copies.path).filter(self.isCopy)]
        }
    }

    @objc func readKept(_ call: CAPPluginCall) {
        answer(call) { copies in
            ["text": try String(contentsOf: self.file(for: call, in: copies), encoding: .utf8)]
        }
    }

    /// Deletes one copy, or all of them when no name is given. Then the files on their way in or out
    /// go too, and what the web view saved of the servers it asked, because map pictures show where
    /// someone has looked.
    @objc func forget(_ call: CAPPluginCall) {
        guard call.getString("name") == nil else { return deleteCopies(call) }
        let saved: Set = [WKWebsiteDataTypeDiskCache, WKWebsiteDataTypeMemoryCache, WKWebsiteDataTypeCookies]
        DispatchQueue.main.async {
            WKWebsiteDataStore.default().removeData(ofTypes: saved, modifiedSince: .distantPast) {
                self.deleteCopies(call)
            }
        }
    }

    private func deleteCopies(_ call: CAPPluginCall) {
        answer(call) { copies in
            let gone = call.getString("name") == nil ? [copies, self.passing] : [try self.file(for: call, in: copies)]
            for item in gone where FileManager.default.fileExists(atPath: item.path) {
                try FileManager.default.removeItem(at: item)
            }
            return [:]
        }
    }

    private func answer(_ call: CAPPluginCall, _ work: (URL) throws -> [String: Any]) {
        do {
            var copies = try FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask,
                                                     appropriateFor: nil, create: true)
                .appendingPathComponent("kept", isDirectory: true)
            try FileManager.default.createDirectory(at: copies, withIntermediateDirectories: true)
            // What people make stays on this device, so it goes into no backup either.
            var values = URLResourceValues()
            values.isExcludedFromBackup = true
            try copies.setResourceValues(values)
            call.resolve(try work(copies))
        } catch {
            call.reject("The copies on this device couldn’t be reached.", nil, error)
        }
    }

    private func file(for call: CAPPluginCall, in copies: URL) throws -> URL {
        guard let name = call.getString("name"), isCopy(name) else { throw CocoaError(.fileNoSuchFile) }
        return copies.appendingPathComponent(name)
    }

    private func isCopy(_ name: String) -> Bool {
        name.range(of: "^[A-Za-z0-9-]+$", options: .regularExpression) != nil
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
            sheet.completionWithItemsHandler = { [weak sheet] _, _, _, _ in
                // Older iOS may also say that an app in the sheet was cancelled, while the sheet stays open.
                guard sheet?.presentingViewController == nil || sheet?.isBeingDismissed == true else { return }
                done()
                call.resolve()
            }
            controller.present(sheet, animated: true)
        }
    }

    /// iOS leaves a copy of an opened file in Documents/Inbox. It is moved out, so the copies don’t
    /// pile up there.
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
        let folder = passing.appendingPathComponent(UUID().uuidString, isDirectory: true)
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

private enum AtlasPhotoHints {
    // Only general scenery may cross the bridge. Ignore all other categories, including people,
    // places of worship, identifiable objects, and any new categories future Vision models add.
    private static let scenes = [
        "beach": "beach", "bridge": "bridge", "building": "buildings", "skyscraper": "buildings",
        "cityscape": "cityscape", "street": "street", "road": "street", "tower": "tower",
        "boat": "boat", "sailboat": "boat", "train": "train", "airplane": "airplane",
        "forest": "forest", "tree": "trees", "garden": "garden", "flower": "flowers",
        "park": "park", "trail": "trail", "path": "path", "mountain": "mountains",
        "desert": "desert", "island": "island", "cliff": "cliffs", "snow": "snow",
        "waterfall": "waterfall", "river": "river", "lake": "lake", "ocean": "ocean",
        "interior_room": "interior", "restaurant": "restaurant", "food": "food",
        "fountain": "fountain", "statue": "statue", "museum": "museum", "concert": "concert",
        "stadium": "stadium", "blue_sky": "blue sky", "night_sky": "night sky"
    ]

    static func classify(_ jpeg: String) -> [String: Any] {
        // Bound both the bridge payload and the actual pixel dimensions before decoding any pixels.
        let maxBytes = 1_048_576
        guard !jpeg.isEmpty, jpeg.utf8.count <= ((maxBytes + 2) / 3) * 4,
              let data = Data(base64Encoded: jpeg), data.count <= maxBytes,
              // ImageIO can accept a truncated scan and fill the missing rows in gray.
              data.starts(with: [0xff, 0xd8]), data.suffix(2).elementsEqual([0xff, 0xd9]),
              let source = CGImageSourceCreateWithData(data as CFData, [kCGImageSourceShouldCache: false] as CFDictionary),
              CGImageSourceGetType(source) as String? == UTType.jpeg.identifier,
              CGImageSourceGetCount(source) == 1, CGImageSourceGetStatus(source) == .statusComplete,
              let info = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
              let width = info[kCGImagePropertyPixelWidth] as? Int, (1...640).contains(width),
              let height = info[kCGImagePropertyPixelHeight] as? Int, (1...640).contains(height),
              let image = CGImageSourceCreateImageAtIndex(source, 0, [kCGImageSourceShouldCacheImmediately: true] as CFDictionary),
              CGImageSourceGetStatusAtIndex(source, 0) == .statusComplete,
              image.width == width, image.height == height else { return ["labels": [String]()] }

        let orientation = CGImagePropertyOrientation(rawValue: info[kCGImagePropertyOrientation] as? UInt32 ?? 1) ?? .up
        func classifyFrame(cpuOnly: Bool) throws -> [VNClassificationObservation] {
            let request = VNClassifyImageRequest()
            if cpuOnly {
                if #available(iOS 17.0, *) {
                    let devices = try request.supportedComputeStageDevices[.main] ?? []
                    for device in devices {
                        guard case .cpu = device else { continue }
                        request.setComputeDevice(device, for: .main)
                        break
                    }
                } else {
                    request.usesCPUOnly = true
                }
            }
            try VNImageRequestHandler(cgImage: image, orientation: orientation).perform([request])
            return request.results ?? []
        }

        let observations: [VNClassificationObservation]
        var retried = false
        do {
            observations = try classifyFrame(cpuOnly: false)
        } catch {
            // Some runtimes expose a compute device but fail to execute on
            // it. Retry once on CPU, without changing the confidence filter.
            retried = true
            observations = (try? classifyFrame(cpuOnly: true)) ?? []
        }
        var labels: [String] = []
        for result in observations.sorted(by: { $0.confidence > $1.confidence }) {
            guard result.confidence >= 0.70, let scene = scenes[result.identifier],
                  !labels.contains(scene) else { continue }
            labels.append(scene)
            if labels.count == 2 { break }
        }
        var reply: [String: Any] = ["labels": labels]
        if labels.isEmpty {
            // A failed request followed by an unusable retry is different
            // from a healthy classifier abstaining on a difficult photo.
            if retried { reply["visionUnavailable"] = true }
            let colors = palette(image)
            if !colors.isEmpty { reply["palette"] = colors }
        }
        return reply
    }

    /// Most frequent swatches in a tiny sRGB rendering. These describe pixels
    /// only and must never become Vision labels or inferred scene details.
    private static func palette(_ image: CGImage) -> [String] {
        let side = 32
        let format = CGBitmapInfo.byteOrder32Big.rawValue | CGImageAlphaInfo.premultipliedLast.rawValue
        var bytes = [UInt8](repeating: 0, count: side * side * 4)
        let rendered = bytes.withUnsafeMutableBytes { buffer -> Bool in
            guard let space = CGColorSpace(name: CGColorSpace.sRGB),
                  let context = CGContext(data: buffer.baseAddress, width: side, height: side, bitsPerComponent: 8,
                                          bytesPerRow: side * 4, space: space, bitmapInfo: format) else { return false }
            context.interpolationQuality = .high
            context.draw(image, in: CGRect(x: 0, y: 0, width: side, height: side))
            return true
        }
        guard rendered else { return [] }
        let swatches: [(String, Int, Int, Int)] = [
            ("black", 20, 20, 20), ("charcoal", 65, 65, 65), ("gray", 132, 132, 132),
            ("silver", 193, 193, 193), ("white", 241, 241, 241), ("beige", 216, 193, 154),
            ("brown", 117, 78, 47), ("red", 191, 48, 48), ("orange", 224, 125, 49),
            ("yellow", 232, 206, 67), ("green", 76, 132, 60), ("teal", 37, 143, 143),
            ("navy", 31, 52, 102), ("slate blue", 101, 126, 160), ("blue", 51, 129, 214),
            ("sky blue", 153, 203, 241), ("purple", 128, 78, 165), ("pink", 225, 144, 179)
        ]
        var counts = [Int](repeating: 0, count: swatches.count)
        for offset in stride(from: 0, to: side * side * 4, by: 4) {
            var closest = 0, best = Int.max
            for (index, swatch) in swatches.enumerated() {
                let r = Int(bytes[offset]) - swatch.1
                let g = Int(bytes[offset + 1]) - swatch.2
                let b = Int(bytes[offset + 2]) - swatch.3
                let distance = r * r + g * g + b * b
                if distance < best {
                    closest = index
                    best = distance
                }
            }
            counts[closest] += 1
        }
        return counts.indices.filter { counts[$0] * 20 >= side * side }
            .sorted { counts[$0] == counts[$1] ? $0 < $1 : counts[$0] > counts[$1] }
            .prefix(3).map { swatches[$0].0 }
    }
}
