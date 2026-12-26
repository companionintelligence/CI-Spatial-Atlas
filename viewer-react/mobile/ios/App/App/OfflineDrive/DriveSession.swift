import CoreLocation
import SwiftUI
import UIKit

@MainActor
final class DriveSession: NSObject, ObservableObject, @preconcurrency CLLocationManagerDelegate {
    let regions = DriveRegion.installed
    @Published private(set) var region = ""
    @Published private(set) var choices: [DrivePlace] = []
    private var choosingStart = false
    @Published var origin = "" { didSet { choices = [] } }
    @Published var destination = "" { didSet { choices = [] } }
    @Published private(set) var tiles: DriveTiles?
    @Published private(set) var route: [[Double]] = []
    @Published private(set) var position: CLLocationCoordinate2D?
    @Published private(set) var status = "Preparing map…"
    @Published private(set) var summary = ""
    @Published private(set) var busy = false
    @Published private(set) var driving = false
    @Published private(set) var locating = false
    @Published private(set) var voiceIssue = false
    @Published var audible = true {
        didSet {
            if audible { repeatCue() } else { voice.stop(); voiceIssue = false }
        }
    }
    private let gps = CLLocationManager()
    private let voice = DriveVoice()
    private let engine = DriveEngine()
    private var lastCue: [String] = []
    private var epoch = 0
    private var waiting = false
    private var calculating = false
    private var latest: CLLocation?
    private var stamp = Date.distantPast
    private var alarm: DispatchWorkItem?
    private var lost = false

    init(origin: String = "", destination: String = "") {
        super.init()
        self.origin = origin
        self.destination = destination
        gps.delegate = self
        gps.activityType = .automotiveNavigation
        gps.desiredAccuracy = kCLLocationAccuracyBestForNavigation
        gps.pausesLocationUpdatesAutomatically = false
        gps.distanceFilter = kCLDistanceFilterNone
        voice.unavailable = { [weak self] in self?.voiceIssue = true }
        if let first = regions.first { select(first) } else { status = "No regional map installed." }
    }

    func select(_ item: DriveRegion) {
        guard !driving else { return }
        stop()
        region = item.id
        tiles = nil
        busy = true
        status = "Checking \(item.name)…"
        let token = epoch
        engine.load(item) { [weak self] map in
            guard let self, token == self.epoch else { return }
            self.busy = false
            self.tiles = map
            self.status = map == nil ? "Could not verify this map." : "Enter a local place or latitude, longitude."
            #if CI_DRIVE_TEST && targetEnvironment(simulator)
            DriveAudit.event(map == nil ? "invalid" : "ready", ["sha256": item.id])
            #endif
        }
    }

    func choose(_ place: DrivePlace) {
        if choosingStart { origin = place.coordinates } else { destination = place.coordinates }
        preview()
    }

    func preview() {
        guard !busy, !driving, !locating, tiles != nil else { return }
        voice.stop()
        busy = true
        status = "Finding a drive…"
        let token = epoch
        engine.send("preview", [origin, destination]) { [weak self] result in
            guard let self, token == self.epoch else { return }
            self.busy = false
            if let options = result?.choices {
                self.choosingStart = result?.state == "origin"
                self.choices = options
                self.status = result?.label ?? ""
                return
            }
            guard let result, let points = result.points, !points.isEmpty else {
                self.status = "No local route. Check the region and use precise coordinates for ambiguous names."
                return
            }
            self.present(result)
        }
    }

    private func present(_ value: DriveResponse) {
        if let points = value.points, let meters = value.meters, let seconds = value.seconds {
            route = points
            summary = "\(Self.distance(meters)) · \(max(1, (seconds + 30) / 60)) min"
        }
        if let remaining = value.remaining { summary = "\(Self.distance(remaining)) left" }
        status = (value.next.map { Self.distance($0) + " · " } ?? "") + value.label
        lastCue = value.repeatClips ?? value.clips
        #if CI_DRIVE_TEST && targetEnvironment(simulator)
        DriveAudit.event(value.state, ["meters": value.meters ?? 0, "seconds": value.seconds ?? 0,
            "remaining": value.remaining ?? 0, "points": value.points?.count ?? 0, "clips": value.clips])
        #endif
        say(value.clips)
    }

    private static func distance(_ m: Int) -> String {
        m < 1000 ? "\(m) m" : String(format: "%.1f km", Double(m) / 1000)
    }

    func requestLocation(forDrive: Bool) {
        guard !driving, !busy, !locating, !waiting, !forDrive || !route.isEmpty,
              UIApplication.shared.applicationState == .active else { return }
        locating = !forDrive
        waiting = true
        if gps.authorizationStatus == .notDetermined {
            gps.requestWhenInUseAuthorization()
        } else { authorize() }
    }

    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        if manager.authorizationStatus == .notDetermined { return }
        if waiting || driving || locating { authorize() }
    }

    private func authorize() {
        guard (gps.authorizationStatus == .authorizedWhenInUse || gps.authorizationStatus == .authorizedAlways),
              gps.accuracyAuthorization == .fullAccuracy else {
            stop("Allow precise location while using this app to get driving guidance.")
            return
        }
        guard waiting else { return }
        guard UIApplication.shared.applicationState != .background else { stop("Start driving while the app is open."); return }
        waiting = false
        driving = !locating
        if driving {
            gps.showsBackgroundLocationIndicator = true
            gps.allowsBackgroundLocationUpdates = true
        }
        status = "Waiting for accurate GPS…"
        gps.startUpdatingLocation()
        watchdog()
        #if CI_DRIVE_TEST && targetEnvironment(simulator)
        DriveAudit.event(driving ? "started" : "locating", ["backgroundGPS": gps.allowsBackgroundLocationUpdates])
        #endif
    }

    private func watchdog() {
        alarm?.cancel()
        let task = DispatchWorkItem { [weak self] in
            if self?.locating == true { self?.stop("GPS unavailable. Try again outdoors.") }
            else { self?.missing() }
        }
        alarm = task
        DispatchQueue.main.asyncAfter(deadline: .now() + (locating ? 30 : 18), execute: task)
    }

    private func missing() {
        guard driving, !lost else { return }
        lost = true
        latest = nil
        position = nil
        status = "Waiting for accurate GPS…"
        lastCue = ["lost"]
        say(lastCue)
    }

    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        guard driving || locating else { return }
        // Core Location can report a transient gap just before the next usable fix.
        // Let the outstanding watchdog report sustained loss.
        if (error as? CLError)?.code != .locationUnknown { stop("Location unavailable. Check your permissions.") }
    }

    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard driving || locating, let fix = locations.last, fix.timestamp > stamp else { return }
        guard CLLocationCoordinate2DIsValid(fix.coordinate),
              (0...30).contains(fix.horizontalAccuracy), (-15...2).contains(fix.timestamp.timeIntervalSinceNow)
        else { return }
        stamp = fix.timestamp
        let point = fix.coordinate
        if locating {
            endUpdates()
            origin = "\(point.latitude), \(point.longitude)"
            status = "Using current position."
            return
        }
        lost = false
        position = point
        watchdog()
        latest = fix
        advance()
    }

    // Coalesce updates during a search. Never deliver a queued result to a later trip.
    private func advance() {
        guard !calculating, driving, let fix = latest else { return }
        latest = nil
        calculating = true
        let token = epoch
        let args = [fix.coordinate.latitude, fix.coordinate.longitude, max(0, fix.speed), ProcessInfo.processInfo.systemUptime]
        engine.send("fix", args) { [weak self] value in
            guard let self, token == self.epoch, self.driving else { return }
            self.calculating = false
            guard let value else { self.stop("Unable to continue this route."); return }
            if !self.lost && fix.timestamp.timeIntervalSinceNow >= -15 {
                if value.state == "arrived" {
                    self.endUpdates()
                    self.route = []
                    self.summary = ""
                }
                self.present(value)
            }
            self.advance()
        }
    }

    private func say(_ clips: [String]) {
        guard audible, !clips.isEmpty else { return }
        voiceIssue = false
        voice.say(clips)
    }

    func repeatCue() { say(lastCue) }

    private func endUpdates() {
        let active = driving || locating || waiting
        epoch += 1
        driving = false
        locating = false
        waiting = false
        calculating = false
        latest = nil
        position = nil
        alarm?.cancel()
        alarm = nil
        lost = false
        stamp = .distantPast
        gps.stopUpdatingLocation()
        gps.allowsBackgroundLocationUpdates = false
        gps.showsBackgroundLocationIndicator = false
        #if CI_DRIVE_TEST && targetEnvironment(simulator)
        if active { DriveAudit.event("gps-stopped", ["backgroundGPS": gps.allowsBackgroundLocationUpdates]) }
        #endif
    }

    func stop(_ message: String = "Ready for a new drive.") {
        endUpdates()
        voice.stop()
        lastCue = []
        busy = false
        voiceIssue = false
        summary = ""
        route = []
        choices = []
        status = message
    }
}
