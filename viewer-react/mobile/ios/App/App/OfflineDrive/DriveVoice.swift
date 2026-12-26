import AVFoundation

/// All speech is indexed PCM from the signed app. Audio is active only during a prompt.
@MainActor
final class DriveVoice: NSObject {
    private let audio = AVAudioSession.sharedInstance()
    private var output: AVAudioEngine?
    private var speaker: AVAudioPlayerNode?
    private var generation = 0
    var unavailable: (() -> Void)?

    override init() {
        super.init()
        NotificationCenter.default.addObserver(self, selector: #selector(interruption),
            name: AVAudioSession.interruptionNotification, object: audio)
        NotificationCenter.default.addObserver(self, selector: #selector(routeChange),
            name: AVAudioSession.routeChangeNotification, object: audio)
        NotificationCenter.default.addObserver(self, selector: #selector(reset),
            name: AVAudioSession.mediaServicesWereResetNotification, object: audio)
    }

    @objc private nonisolated func interruption(_ note: Notification) {
        if note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt == AVAudioSession.InterruptionType.began.rawValue {
            reset()
        }
    }

    @objc private nonisolated func routeChange(_ note: Notification) {
        if note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt == AVAudioSession.RouteChangeReason.oldDeviceUnavailable.rawValue {
            reset()
        }
    }

    @objc private nonisolated func reset() {
        DispatchQueue.main.async { [weak self] in
            guard let self, self.output != nil else { return }
            self.stop()
            self.unavailable?()
        }
    }

    func stop() {
        generation += 1
        guard let output else { return }
        speaker?.stop()
        output.stop()
        #if CI_DRIVE_TEST && targetEnvironment(simulator)
        DriveAudit.finish(output)
        #endif
        self.output = nil
        speaker = nil
        try? audio.setActive(false, options: .notifyOthersOnDeactivation)
    }

    private func samples(_ clips: [String]) throws -> AVAudioPCMBuffer {
        var pcm = Data()
        for key in clips {
            guard key.range(of: "^[a-z0-9-]+$", options: .regularExpression) != nil else { throw DriveFailure.voice }
            let segment = try Data(contentsOf: DriveRegion.folder.appendingPathComponent(key + ".pcm"))
            guard !segment.isEmpty, segment.count.isMultiple(of: 2) else { throw DriveFailure.voice }
            if !pcm.isEmpty { pcm.append(Data(count: 3200)) }
            pcm.append(segment)
        }
        let length = AVAudioFrameCount(pcm.count / 2)
        guard let format = AVAudioFormat(standardFormatWithSampleRate: 16000, channels: 1),
              let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: length),
              let channel = buffer.floatChannelData?[0] else { throw DriveFailure.voice }
        buffer.frameLength = length
        pcm.withUnsafeBytes { (bytes: UnsafeRawBufferPointer) in
            for (index, sample) in bytes.bindMemory(to: Int16.self).enumerated() {
                channel[index] = Float(Int16(littleEndian: sample)) / 32768
            }
        }
        return buffer
    }

    func say(_ clips: [String]) {
        guard !clips.isEmpty else { return }
        stop()
        do {
            let buffer = try samples(clips)
            let engine = AVAudioEngine()
            let player = AVAudioPlayerNode()
            let token = generation
            try audio.setCategory(.playback, mode: .voicePrompt, options: [.duckOthers, .interruptSpokenAudioAndMixWithOthers])
            try audio.setActive(true)
            output = engine
            speaker = player
            engine.attach(player)
            engine.connect(player, to: engine.mainMixerNode, format: buffer.format)
            try engine.start()
            #if CI_DRIVE_TEST && targetEnvironment(simulator)
            DriveAudit.listen(engine, clips)
            #endif
            player.scheduleBuffer(buffer, completionCallbackType: .dataPlayedBack) { [weak self] _ in
                DispatchQueue.main.async {
                    guard let self, token == self.generation else { return }
                    #if CI_DRIVE_TEST && targetEnvironment(simulator)
                    DriveAudit.event("played", ["clips": clips])
                    #endif
                    self.stop()
                }
            }
            player.play()
        } catch {
            stop()
            unavailable?()
        }
    }
}
