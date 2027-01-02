import UIKit

// Owns the window on iOS 13 and later. iOS 9 to 12 have no scenes, so AppDelegate
// makes the window on those versions.
@available(iOS 13.0, *)
class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(
        _ scene: UIScene,
        willConnectTo session: UISceneSession,
        options connectionOptions: UIScene.ConnectionOptions
    ) {
        guard let windowScene = scene as? UIWindowScene else { return }
        let window = UIWindow(windowScene: windowScene)
        window.rootViewController = SakuraWebViewController()
        self.window = window
        window.makeKeyAndVisible()
    }
}
