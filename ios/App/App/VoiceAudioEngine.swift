import AVFoundation
import Foundation

/// iOS 实时音频引擎：AVAudioEngine 采集 → 16kHz mono s16le base64 事件；
/// 播放：AVAudioPlayerNode 播放 24kHz mono s16le TTS PCM。不做网络/业务逻辑。
final class VoiceAudioEngine {
    var onAudioFrame: ((String, Int, Int) -> Void)?
    var onPlaybackDrained: ((String) -> Void)?
    var onRouteChange: ((String, Bool, Bool) -> Void)?
    var onInterruption: ((String) -> Void)?
    var onError: ((String) -> Void)?

    private let engine = AVAudioEngine()
    private let player = AVAudioPlayerNode()
    private let session = AVAudioSession.sharedInstance()
    private let captureFormat = AVAudioFormat(
        commonFormat: .pcmFormatInt16,
        sampleRate: 16000,
        channels: 1,
        interleaved: true
    )!
    private let playbackFormat = AVAudioFormat(
        commonFormat: .pcmFormatFloat32,
        sampleRate: 24000,
        channels: 1,
        interleaved: false
    )!

    private var converter: AVAudioConverter?
    private var tapInstalled = false
    private var graphReady = false
    private var observers: [NSObjectProtocol] = []
    private var running = false
    private var captureEnabled = true
    private var muted = false
    private var speakerOn = true
    private var interrupted = false
    private var seq = 0

    private var pendingBuffers = 0
    private var finishRequested = false
    private var finishToken: String?
    private var playbackEpoch = 0
    private var routeName = "speaker"

    var isRunning: Bool { running }
    var isMutedState: Bool { muted }
    var isCaptureEnabledState: Bool { captureEnabled }
    var isSpeakerOn: Bool { speakerOn }
    var currentRoute: String { routeName }
    var hasHeadsetNow: Bool { headsetConnected() }

    func start() throws {
        if running { return }
        captureEnabled = true
        muted = false
        speakerOn = true
        interrupted = false
        try configureSession()
        setupGraphIfNeeded()
        running = true
        installTapIfNeeded()
        engine.prepare()
        do {
            try engine.start()
        } catch {
            running = false
            removeTapIfNeeded()
            throw error
        }
        observeAudioSession()
        applySpeaker()
        updateRoute()
        heartbeatRoute()
    }

    func stop() {
        running = false
        removeTapIfNeeded()
        if engine.isRunning {
            engine.stop()
        }
        player.stop()
        playbackEpoch += 1
        pendingBuffers = 0
        finishRequested = false
        finishToken = nil
        removeObservers()
        do {
            try session.setActive(false, options: .notifyOthersOnDeactivation)
        } catch {
            // 其他音频应用可能仍占用会话
        }
    }

    /// CallKit 激活音频会话后调用：重新配置会话并确保引擎仍在运行。
    func callKitActivated() {
        try? configureSession()
        if running {
            if !engine.isRunning {
                try? engine.start()
            }
            installTapIfNeeded()
            applySpeaker()
            updateRoute()
        }
    }

    func setCaptureEnabled(_ enabled: Bool) {
        captureEnabled = enabled
        installTapIfNeeded()
    }

    func setMuted(_ value: Bool) {
        muted = value
        installTapIfNeeded()
    }

    func setSpeaker(_ enabled: Bool) {
        speakerOn = enabled
        applySpeaker()
        updateRoute()
    }

    func play(pcmBase64: String, sampleRate: Int) throws {
        guard sampleRate == 24000 else {
            throw NSError(
                domain: "VoiceCall",
                code: 1001,
                userInfo: [NSLocalizedDescriptionKey: "仅支持 24000Hz 的 TTS PCM"]
            )
        }
        guard let data = Data(base64Encoded: pcmBase64), data.count >= 2 else {
            throw NSError(
                domain: "VoiceCall",
                code: 1002,
                userInfo: [NSLocalizedDescriptionKey: "音频数据不是合法 base64"]
            )
        }
        let frames = data.count / 2
        guard frames > 0, let buffer = AVAudioPCMBuffer(
            pcmFormat: playbackFormat,
            frameCapacity: AVAudioFrameCount(frames)
        ) else {
            return
        }
        buffer.frameLength = AVAudioFrameCount(frames)
        guard let out = buffer.floatChannelData?[0] else { return }
        data.withUnsafeBytes { raw in
            let samples = raw.bindMemory(to: Int16.self)
            for i in 0..<frames {
                out[i] = Float(Int16(littleEndian: samples[i])) / 32768.0
            }
        }
        guard engine.isRunning else {
            throw NSError(
                domain: "VoiceCall",
                code: 1003,
                userInfo: [NSLocalizedDescriptionKey: "音频引擎尚未启动"]
            )
        }
        let epoch = playbackEpoch
        pendingBuffers += 1
        player.scheduleBuffer(buffer, at: nil, options: [], completionCallbackType: .dataPlayedBack) {
            [weak self] _ in
            DispatchQueue.main.async {
                guard let self = self, self.playbackEpoch == epoch else { return }
                self.pendingBuffers = max(0, self.pendingBuffers - 1)
                self.notifyDrainedIfNeeded()
            }
        }
        if !player.isPlaying {
            player.play()
        }
    }

    func finishPlayback(token: String) {
        finishRequested = true
        finishToken = token
        notifyDrainedIfNeeded()
    }

    func stopPlayback() {
        playbackEpoch += 1
        player.stop()
        pendingBuffers = 0
        finishRequested = false
        finishToken = nil
    }

    // MARK: - private

    private func configureSession() throws {
        try session.setCategory(
            .playAndRecord,
            mode: .voiceChat,
            options: [.allowBluetooth, .defaultToSpeaker]
        )
        try session.setActive(true)
    }

    private func setupGraphIfNeeded() {
        guard !graphReady else { return }
        engine.attach(player)
        engine.connect(player, to: engine.mainMixerNode, format: playbackFormat)
        graphReady = true
    }

    private func installTapIfNeeded() {
        let shouldCapture = running && captureEnabled && !muted && !interrupted
        if !shouldCapture {
            removeTapIfNeeded()
            return
        }
        guard !tapInstalled else { return }
        let input = engine.inputNode
        let format = input.outputFormat(forBus: 0)
        guard format.sampleRate > 0, format.channelCount > 0 else { return }
        guard let converter = AVAudioConverter(from: format, to: captureFormat) else {
            onError?("无法创建音频采集转换器")
            return
        }
        self.converter = converter
        input.installTap(onBus: 0, bufferSize: 2048, format: format) { [weak self] buffer, _ in
            self?.handleInput(buffer, converter: converter)
        }
        tapInstalled = true
    }

    private func removeTapIfNeeded() {
        if tapInstalled {
            engine.inputNode.removeTap(onBus: 0)
            tapInstalled = false
        }
    }

    private func handleInput(_ buffer: AVAudioPCMBuffer, converter: AVAudioConverter) {
        guard captureEnabled, !muted, !interrupted else { return }
        let ratio = captureFormat.sampleRate / buffer.format.sampleRate
        let capacity = AVAudioFrameCount(Double(buffer.frameLength) * ratio) + 32
        guard let output = AVAudioPCMBuffer(pcmFormat: captureFormat, frameCapacity: capacity) else { return }
        var fed = false
        var conversionError: NSError?
        converter.convert(to: output, error: &conversionError) { _, status in
            if fed {
                status.pointee = .noDataNow
                return nil
            }
            fed = true
            status.pointee = .haveData
            return buffer
        }
        if conversionError != nil || output.frameLength == 0 {
            return
        }
        guard let samples = output.int16ChannelData?[0] else { return }
        let data = Data(bytes: samples, count: Int(output.frameLength) * 2)
        let base64 = data.base64EncodedString()
        let currentSeq = seq
        seq += 1
        DispatchQueue.main.async { [weak self] in
            self?.onAudioFrame?(base64, 16000, currentSeq)
        }
    }

    private func notifyDrainedIfNeeded() {
        guard finishRequested, pendingBuffers == 0 else { return }
        finishRequested = false
        let token = finishToken ?? ""
        finishToken = nil
        onPlaybackDrained?(token)
    }

    private func applySpeaker() {
        do {
            try session.overrideOutputAudioPort(speakerOn ? .speaker : .none)
        } catch {
            // 模拟器或没有扬声器路由时会失败，保持系统默认路由
        }
    }

    private func observeAudioSession() {
        removeObservers()
        let center = NotificationCenter.default
        observers.append(
            center.addObserver(
                forName: .AVAudioSessionRouteChange,
                object: nil,
                queue: .main
            ) { [weak self] _ in
                self?.updateRoute()
            }
        )
        observers.append(
            center.addObserver(
                forName: .AVAudioSessionInterruption,
                object: nil,
                queue: .main
            ) { [weak self] notification in
                guard
                    let self = self,
                    let info = notification.userInfo,
                    let raw = info[AVAudioSessionInterruptionTypeKey] as? UInt,
                    let type = AVAudioSession.InterruptionType(rawValue: raw)
                else { return }
                if type == .began {
                    self.interrupted = true
                    self.removeTapIfNeeded()
                    self.onInterruption?("interruptionBegan")
                } else {
                    self.interrupted = false
                    self.installTapIfNeeded()
                }
            }
        )
        observers.append(
            center.addObserver(
                forName: .AVAudioSessionMediaServicesWereReset,
                object: nil,
                queue: .main
            ) { [weak self] _ in
                self?.onError?("媒体服务已重置")
            }
        )
    }

    private func removeObservers() {
        for token in observers {
            NotificationCenter.default.removeObserver(token)
        }
        observers.removeAll()
    }

    private func updateRoute() {
        let outputs = session.currentRoute.outputs
        let headset = headsetConnected()
        var name = speakerOn ? "speaker" : "earpiece"
        if let first = outputs.first {
            switch first.portType {
            case .builtInSpeaker:
                name = "speaker"
            case .builtInReceiver:
                name = "earpiece"
            case .headphones, .headsetMic:
                name = "headset"
            case .usbAudio:
                name = "usb"
            case .bluetoothHFP, .bluetoothA2DP, .bluetoothLE:
                name = "bluetooth"
            default:
                break
            }
        }
        routeName = name
        onRouteChange?(name, speakerOn, headset)
    }

    private func heartbeatRoute() {
        // 首次启动时 currentRoute 可能还没更新，稍后再发一次
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { [weak self] in
            guard let self = self, self.running else { return }
            self.updateRoute()
        }
    }

    private func headsetConnected() -> Bool {
        let headsetPorts: Set<AVAudioSession.Port> = [
            .headphones,
            .headsetMic,
            .usbAudio,
            .bluetoothHFP,
            .bluetoothA2DP,
            .bluetoothLE,
            .carAudio,
        ]
        return session.currentRoute.outputs.contains { headsetPorts.contains($0.portType) }
    }
}
