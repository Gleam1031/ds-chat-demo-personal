import AVFoundation
import CallKit
import Capacitor
import Foundation
import UIKit

/// Capacitor iOS 语音通话插件（AVAudioEngine + CallKit + AVAudioSession）。
/// Web 层负责 WebSocket / 状态机；这里只负责权限、采集、播放、路由和系统通话桥接。
@objc(VoiceCallPlugin)
public class VoiceCallPlugin: CAPPlugin, CAPBridgedPlugin, CXProviderDelegate {
    public let identifier = "VoiceCallPlugin"
    public let jsName = "VoiceCall"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "checkPermissions", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "requestPermissions", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "start", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setCaptureEnabled", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setMuted", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setSpeaker", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "play", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "finishPlayback", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stopPlayback", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getState", returnType: CAPPluginReturnPromise),
    ]

    private var engine: VoiceAudioEngine?
    private var provider: CXProvider?
    private let callController = CXCallController()
    private var callUUID: UUID?

    private func ensureEngine() -> VoiceAudioEngine {
        if let engine = engine {
            return engine
        }
        let created = VoiceAudioEngine()
        created.onAudioFrame = { [weak self] pcm, sampleRate, seq in
            self?.notifyListeners(
                "audioFrame",
                data: [
                    "pcm": pcm,
                    "sampleRate": sampleRate,
                    "channels": 1,
                    "seq": seq,
                ]
            )
        }
        created.onPlaybackDrained = { [weak self] token in
            self?.notifyListeners("playbackDrained", data: ["token": token])
        }
        created.onRouteChange = { [weak self] output, speaker, headset in
            self?.notifyListeners(
                "routeChange",
                data: [
                    "output": output,
                    "speaker": speaker,
                    "headset": headset,
                ]
            )
        }
        created.onInterruption = { [weak self] reason in
            self?.notifyListeners("audioInterruption", data: ["reason": reason])
        }
        created.onError = { [weak self] message in
            self?.notifyListeners("error", data: ["message": message])
        }
        engine = created
        return created
    }

    private func permissionState() -> String {
        switch AVAudioSession.sharedInstance().recordPermission {
        case .granted:
            return "granted"
        case .denied:
            return "denied"
        case .undetermined:
            return "prompt"
        @unknown default:
            return "prompt"
        }
    }

    private func permissionObject() -> [String: Any] {
        return [
            "microphone": permissionState(),
            "notifications": "granted",
        ]
    }

    private func stateObject() -> [String: Any] {
        let current = ensureEngine()
        return [
            "running": current.isRunning,
            "sampleRate": 16000,
            "channels": 1,
            "muted": current.isMutedState,
            "captureEnabled": current.isCaptureEnabledState,
            "speaker": current.isSpeakerOn,
            "output": current.currentRoute,
            "headset": current.hasHeadsetNow,
        ]
    }

    // MARK: - Capacitor methods

    @objc func checkPermissions(_ call: CAPPluginCall) {
        call.resolve(permissionObject())
    }

    @objc func requestPermissions(_ call: CAPPluginCall) {
        let session = AVAudioSession.sharedInstance()
        if session.recordPermission == .granted || session.recordPermission == .denied {
            call.resolve(permissionObject())
            return
        }
        session.requestRecordPermission { [weak self] _ in
            DispatchQueue.main.async {
                guard let self = self else { return }
                call.resolve(self.permissionObject())
            }
        }
    }

    @objc func start(_ call: CAPPluginCall) {
        guard permissionState() == "granted" else {
            call.reject("需要麦克风权限才能开始语音通话", "MICROPHONE_PERMISSION_DENIED")
            return
        }
        do {
            let current = ensureEngine()
            try current.start()
            startCallKitIfNeeded()
            call.resolve(stateObject())
        } catch {
            endCallKit()
            call.reject("启动语音通话失败: \(error.localizedDescription)", "START_FAILED", error)
        }
    }

    @objc func stop(_ call: CAPPluginCall) {
        endCallKit()
        ensureEngine().stop()
        call.resolve(stateObject())
    }

    @objc func setCaptureEnabled(_ call: CAPPluginCall) {
        ensureEngine().setCaptureEnabled(call.getBool("enabled", true))
        call.resolve(stateObject())
    }

    @objc func setMuted(_ call: CAPPluginCall) {
        ensureEngine().setMuted(call.getBool("muted", true))
        call.resolve(stateObject())
    }

    @objc func setSpeaker(_ call: CAPPluginCall) {
        ensureEngine().setSpeaker(call.getBool("enabled", true))
        call.resolve(stateObject())
    }

    @objc func play(_ call: CAPPluginCall) {
        guard let pcm = call.getString("pcm"), !pcm.isEmpty else {
            call.reject("缺少 pcm 数据", "BAD_AUDIO")
            return
        }
        let sampleRate = call.getInt("sampleRate") ?? 24000
        do {
            try ensureEngine().play(pcmBase64: pcm, sampleRate: sampleRate)
            call.resolve(["queued": true])
        } catch {
            call.reject("音频数据非法: \(error.localizedDescription)", "BAD_AUDIO", error)
        }
    }

    @objc func finishPlayback(_ call: CAPPluginCall) {
        ensureEngine().finishPlayback(token: call.getString("token") ?? "")
        call.resolve(["ok": true])
    }

    @objc func stopPlayback(_ call: CAPPluginCall) {
        ensureEngine().stopPlayback()
        call.resolve(["ok": true])
    }

    @objc func getState(_ call: CAPPluginCall) {
        call.resolve(stateObject())
    }

    // MARK: - CallKit

    private func startCallKitIfNeeded() {
        if provider != nil {
            return
        }
        let configuration = CXProviderConfiguration(localizedName: "DS Demo")
        configuration.supportsVideo = false
        configuration.maximumCallGroups = 1
        configuration.maximumCallsPerCallGroup = 1
        configuration.supportedHandleTypes = [.generic]
        let created = CXProvider(configuration: configuration)
        created.setDelegate(self, queue: nil)
        provider = created
        let uuid = UUID()
        callUUID = uuid
        let action = CXStartCallAction(
            call: uuid,
            handle: CXHandle(type: .generic, value: "DeepSeek 语音助手")
        )
        action.contactIdentifier = "DeepSeek"
        let transaction = CXTransaction()
        transaction.addAction(action)
        callController.request(transaction) { [weak self] error in
            guard error == nil else {
                return
            }
            DispatchQueue.main.async {
                self?.provider?.reportOutgoingCall(with: uuid, startedConnectingAt: Date())
                self?.provider?.reportOutgoingCall(with: uuid, connectedAt: Date())
            }
        }
    }

    private func endCallKit() {
        if let uuid = callUUID {
            let action = CXEndCallAction(call: uuid)
            let transaction = CXTransaction()
            transaction.addAction(action)
            callController.request(transaction) { _ in }
            provider?.reportCall(with: uuid, endedAt: Date(), reason: .remoteEnded)
        }
        provider?.invalidate()
        provider = nil
        callUUID = nil
    }

    public func providerDidReset(_ provider: CXProvider) {
        // 系统重置通话状态时，音频引擎在 JS 结束通话时统一清理
    }

    public func provider(_ provider: CXProvider, didActivate audioSession: AVAudioSession) {
        DispatchQueue.main.async { [weak self] in
            self?.ensureEngine().callKitActivated()
        }
    }

    public func provider(_ provider: CXProvider, didDeactivate audioSession: AVAudioSession) {
        // JS 在通话结束时调用 stop()，这里不主动结束 Web 侧会话
    }
}
