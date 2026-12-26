import SwiftUI
import CoreLocation

struct OfflineDriveView: View {
    @StateObject private var drive: DriveSession
    private let close: (() -> Void)?
    private let client: String
    @FocusState private var editing: Bool

    @MainActor
    init(client: String, origin: String = "", destination: String = "", close: (() -> Void)? = nil) {
        self.client = client
        self.close = close
        _drive = StateObject(wrappedValue: DriveSession(origin: origin, destination: destination))
    }

    var body: some View {
        VStack(spacing: 16) {
            HStack {
                Label(client, systemImage: "location.north.fill").font(.title2.bold())
                Spacer()
                if !drive.driving, let close {
                    Button("Close") { drive.stop(); close() }
                }
            }
            if drive.route.isEmpty {
                ScrollView {
                    VStack(alignment: .leading, spacing: 18) {
                        HStack {
                            Label("Offline maps", systemImage: "map")
                            Spacer()
                            Picker("Region", selection: Binding(get: { drive.region }, set: { value in
                                if let item = drive.regions.first(where: { $0.id == value }) { drive.select(item) }
                            })) {
                                ForEach(drive.regions) { region in Text(region.name).tag(region.id) }
                            }.labelsHidden()
                        }.disabled(drive.busy || drive.locating)
                        HStack {
                            TextField("From", text: $drive.origin)
                            Button("Use GPS") { editing = false; drive.requestLocation(forDrive: false) }
                        }
                        TextField("To", text: $drive.destination)
                        Button { editing = false; drive.preview() } label: {
                            Label("Find route", systemImage: "car.fill").frame(maxWidth: .infinity)
                        }
                        .buttonStyle(.borderedProminent)
                        .disabled(drive.tiles == nil || drive.busy || drive.locating ||
                                  drive.origin.isEmpty || drive.destination.isEmpty)
                        if drive.busy || drive.locating { ProgressView() }
                        Text(drive.status).font(.headline)
                        ForEach(Array(drive.choices.enumerated()), id: \.offset) { _, place in
                            Button { drive.choose(place) } label: {
                                VStack(alignment: .leading) {
                                    Text(place.name)
                                    Text(place.coordinates).font(.caption)
                                }
                            }.disabled(drive.busy || drive.locating)
                        }
                        Text("Start while parked. GPS and voice guidance continue when the screen locks. Location updates end when you stop or arrive.")
                            .foregroundStyle(.secondary)
                    }
                    .textFieldStyle(.roundedBorder).focused($editing)
                    .textInputAutocapitalization(.never).disableAutocorrection(true)
                    .padding(.vertical, 4)
                }
            } else {
                VStack(alignment: .leading, spacing: 6) {
                    Text(drive.status).font(.title2.bold()).fixedSize(horizontal: false, vertical: true)
                    Text(drive.summary).font(.headline).foregroundStyle(.secondary)
                }.frame(maxWidth: .infinity, alignment: .leading)
                if let tiles = drive.tiles {
                    DriveMap(tiles: tiles, path: drive.route, position: drive.position)
                        .clipShape(RoundedRectangle(cornerRadius: 18))
                        .accessibilityLabel("Local route map")
                }
                if drive.voiceIssue {
                    Text("Audio unavailable. Check the output, then tap Repeat.").foregroundStyle(.secondary)
                }
                HStack {
                    Toggle("Voice", isOn: $drive.audible).fixedSize()
                    Spacer()
                    if drive.driving {
                        Button("Repeat") { drive.repeatCue() }.disabled(!drive.audible)
                    } else {
                        Button("Edit route") { drive.stop() }
                    }
                }
                if drive.driving {
                    Button(role: .destructive) { drive.stop("Drive stopped.") } label: {
                        Label("Stop driving", systemImage: "stop.fill").frame(maxWidth: .infinity)
                    }.buttonStyle(.borderedProminent)
                } else {
                    Button { drive.requestLocation(forDrive: true) } label: {
                        Label("Start driving", systemImage: "location.fill").frame(maxWidth: .infinity)
                    }.buttonStyle(.borderedProminent)
                }
            }
            Text("© OpenStreetMap contributors · ODbL 1.0").font(.caption).foregroundStyle(.secondary)
        }
        .padding(20)
        .controlSize(.large)
        .interactiveDismissDisabled(drive.driving)
        .onDisappear { drive.stop() }
    }
}

private struct DriveMap: View {
    let tiles: DriveTiles
    let path: [[Double]]
    let position: CLLocationCoordinate2D?

    private func mercator(_ lon: Double, _ lat: Double) -> CGPoint {
        let angle = min(max(lat, -85), 85) * Double.pi / 180
        return CGPoint(x: (lon + 180) / 360, y: (1 - asinh(tan(angle)) / Double.pi) / 2)
    }

    var body: some View {
        Canvas { ctx, size in
            guard size.width > 1, size.height > 1, !path.isEmpty else { return }
            let points = path.map { mercator($0[0], $0[1]) }
            let bounds = points.reduce(CGRect.null) { $0.union(CGRect(origin: $1, size: .zero)) }
            let here = position.map { mercator($0.longitude, $0.latitude) }
            let center = here ?? CGPoint(x: bounds.midX, y: bounds.midY)
            var zoom = tiles.zoom
            if here == nil {
                while zoom > 0 && (bounds.width * CGFloat(256 << zoom) > size.width * 0.82 ||
                    bounds.height * CGFloat(256 << zoom) > size.height * 0.82) { zoom -= 1 }
            }
            let scale = CGFloat(256 << zoom)
            let x0 = center.x * scale - size.width / 2
            let y0 = center.y * scale - size.height / 2
            func screen(_ point: CGPoint) -> CGPoint {
                CGPoint(x: point.x * scale - x0, y: point.y * scale - y0)
            }
            for x in Int(floor(x0 / 256))...Int(floor((x0 + size.width) / 256)) {
                for y in Int(floor(y0 / 256))...Int(floor((y0 + size.height) / 256)) {
                    if let span = tiles.spans["\(zoom)/\(x)/\(y)"],
                       let png = UIImage(data: tiles.data.subdata(in: span)) {
                        let rect = CGRect(x: CGFloat(x * 256) - x0, y: CGFloat(y * 256) - y0, width: 256, height: 256)
                        ctx.draw(Image(uiImage: png), in: rect)
                    }
                }
            }
            var line = Path()
            line.addLines(points.map(screen))
            ctx.stroke(line, with: .color(.white), lineWidth: 8)
            ctx.stroke(line, with: .color(.blue), lineWidth: 5)
            for (point, color) in [(points.last!, Color.red), (here ?? points.first!, Color.blue)] {
                let p = screen(point)
                let dot = Path(ellipseIn: CGRect(x: p.x - 8, y: p.y - 8, width: 16, height: 16))
                ctx.fill(dot, with: .color(color))
                ctx.stroke(dot, with: .color(.white), lineWidth: 3)
            }
        }.background(Color.gray.opacity(0.12))
    }
}
