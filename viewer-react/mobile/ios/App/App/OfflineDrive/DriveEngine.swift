import Foundation
import CryptoKit
import JavaScriptCore
import zlib

struct DriveRegion: Decodable, Identifiable {
    let name: String
    let sha256: String
    let bytes: Int
    var id: String { sha256 }

    static var folder: URL { Bundle.main.bundleURL.appendingPathComponent("ci-drive") }
    static var installed: [DriveRegion] {
        guard let data = try? Data(contentsOf: folder.appendingPathComponent("catalog.json")),
              let maps = try? JSONDecoder().decode([DriveRegion].self, from: data) else { return [] }
        // The web handoff and native picker must agree on the files present.
        // The engine still verifies the complete digest before using a map.
        return maps.filter { region in
            guard region.sha256.range(of: "^[0-9a-f]{64}$", options: .regularExpression) != nil,
                  !region.name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
                  (13...268435456).contains(region.bytes) else { return false }
            let file = folder.appendingPathComponent(region.sha256 + ".cimap")
            let info = try? file.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey])
            return info?.isRegularFile == true && info?.fileSize == region.bytes
        }
    }
}

struct DrivePlace: Decodable {
    let name: String
    let latitude: Double
    let longitude: Double
    var coordinates: String { "\(latitude), \(longitude)" }
}

struct DriveResponse: Decodable {
    let choices: [DrivePlace]?
    let state: String
    let label: String
    let clips: [String]
    let repeatClips: [String]?
    let points: [[Double]]?
    let meters: Int?
    let seconds: Int?
    let next: Int?
    let remaining: Int?
}

struct DriveTiles {
    struct Index: Decodable { let name: String; let tiles: [[Int]] }
    let data: Data
    var spans: [String: Range<Int>] = [:]
    var zoom = 0

    init(data: Data, index: Index, offset: Int) throws {
        self.data = data
        var cursor = offset
        for row in index.tiles {
            guard row.count == 4, (0...20).contains(row[0]),
                  (0..<(1 << row[0])).contains(row[1]), (0..<(1 << row[0])).contains(row[2]),
                  (1...1048576).contains(row[3]), row[3] <= data.count - cursor else { throw DriveFailure.map }
            let key = "\(row[0])/\(row[1])/\(row[2])"
            guard spans[key] == nil else { throw DriveFailure.map }
            spans[key] = cursor..<(cursor + row[3])
            cursor += row[3]
            zoom = max(zoom, row[0])
        }
        guard !spans.isEmpty, cursor == data.count else { throw DriveFailure.map }
    }
}

enum DriveFailure: Error { case map, route, voice }

// Only the serial queue touches JavaScriptCore. The context has no host bindings.
// Parse verified pack data as JSON, never as executable JavaScript.
final class DriveEngine {
    private let queue = DispatchQueue(label: "ci.drive.routes", qos: .userInitiated)
    private var context: JSContext?

    private func call<T: Decodable>(_ method: String, _ args: [Any]) throws -> T {
        guard let context, let api = context.objectForKeyedSubscript("DriveEngine"),
              let result = api.invokeMethod(method, withArguments: args),
              context.exception == nil, result.isString, let json = result.toString() else {
            context?.exception = nil
            throw DriveFailure.route
        }
        return try JSONDecoder().decode(T.self, from: Data(json.utf8))
    }

    func load(_ region: DriveRegion, complete: @escaping (DriveTiles?) -> Void) {
        queue.async {
            self.context = nil
            let tiles = try? self.open(region)
            if tiles == nil { self.context = nil }
            DispatchQueue.main.async { complete(tiles) }
        }
    }

    func send(_ method: String, _ args: [Any], complete: @escaping (DriveResponse?) -> Void) {
        queue.async {
            let response: DriveResponse? = try? self.call(method, args)
            DispatchQueue.main.async { complete(response) }
        }
    }

    private func open(_ region: DriveRegion) throws -> DriveTiles {
        let folder = DriveRegion.folder
        let data = try Data(contentsOf: folder.appendingPathComponent(region.id + ".cimap"), options: .mappedIfSafe)
        guard data.count == region.bytes, (13...268435456).contains(data.count),
              data.starts(with: "CIMAP01\n".utf8),
              SHA256.hash(data: data).map({ String(format: "%02x", $0) }).joined() == region.id
        else { throw DriveFailure.map }
        let offset = 12 + data[8..<12].reversed().reduce(0) { ($0 << 8) + Int($1) }
        guard offset > 12, offset < data.count, let js = JSContext() else { throw DriveFailure.map }
        let code = try String(contentsOf: folder.appendingPathComponent("engine.js"), encoding: .utf8)
        js.evaluateScript(code)
        guard js.exception == nil else { throw DriveFailure.map }
        context = js
        let index: DriveTiles.Index = try call("load", [try Self.inflateIndex(data.subdata(in: 12..<offset))])
        guard index.name == region.name else { throw DriveFailure.map }
        return try DriveTiles(data: data, index: index, offset: offset)
    }

    private static func inflateIndex(_ compressed: Data) throws -> String {
        var stream = z_stream()
        guard inflateInit2_(&stream, MAX_WBITS + 16, ZLIB_VERSION, Int32(MemoryLayout<z_stream>.size)) == Z_OK
        else { throw DriveFailure.map }
        defer { inflateEnd(&stream) }
        return try compressed.withUnsafeBytes { (raw: UnsafeRawBufferPointer) in
            stream.next_in = UnsafeMutablePointer(mutating: raw.bindMemory(to: Bytef.self).baseAddress)
            stream.avail_in = uInt(raw.count)
            var json = Data()
            var block = [UInt8](repeating: 0, count: 65536)
            repeat {
                let status = block.withUnsafeMutableBufferPointer { buffer -> Int32 in
                    stream.next_out = buffer.baseAddress
                    stream.avail_out = uInt(buffer.count)
                    return inflate(&stream, Z_NO_FLUSH)
                }
                let count = block.count - Int(stream.avail_out)
                guard (status == Z_OK || status == Z_STREAM_END), json.count + count <= 64 * 1024 * 1024
                else { throw DriveFailure.map }
                json.append(contentsOf: block.prefix(count))
                if status == Z_STREAM_END { break }
            } while true
            guard stream.avail_in == 0, let text = String(data: json, encoding: .utf8) else { throw DriveFailure.map }
            return text
        }
    }
}
