import UIKit
import Capacitor

class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?
    private var voiceCallPluginRegistered = false

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }

        window = UIWindow(windowScene: windowScene)
        window?.rootViewController = CAPBridgeViewController()
        window?.makeKeyAndVisible()

        // VoiceCall 是本仓库内的 Swift 插件（不是 node_modules 插件包），
        // cap sync 不会把它写进 packageClassList，因此在 bridge 就绪后手动注册。
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(registerVoiceCallPlugin),
            name: .capacitorViewDidAppear,
            object: nil
        )

        SceneDelegateProxy.shared.scene(scene, willConnectTo: session, options: connectionOptions)
    }

    @objc private func registerVoiceCallPlugin() {
        guard !voiceCallPluginRegistered,
              let bridge = (window?.rootViewController as? CAPBridgeViewController)?.bridge
        else { return }
        voiceCallPluginRegistered = true
        bridge.registerPluginInstance(VoiceCallPlugin())
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        SceneDelegateProxy.shared.scene(scene, openURLContexts: URLContexts)
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        SceneDelegateProxy.shared.scene(scene, continue: userActivity)
    }
}
