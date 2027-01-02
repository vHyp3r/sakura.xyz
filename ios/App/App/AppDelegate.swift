import UIKit

// UIKit entry point. The app must not import SwiftUI: the current SDK links
// SwiftUICore into the binary, and iOS before 16 does not have that library.
//
// On iOS 13 and later the window comes from SceneDelegate. On iOS 9 to 12 there
// are no scenes, so this delegate makes the window itself.
@UIApplicationMain
class AppDelegate: UIResponder, UIApplicationDelegate {
    var window: UIWindow?

    func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
    ) -> Bool {
        if #available(iOS 13.0, *) {
            // SceneDelegate makes the window.
        } else {
            let window = UIWindow(frame: UIScreen.main.bounds)
            window.rootViewController = SakuraWebViewController()
            self.window = window
            window.makeKeyAndVisible()
        }
        return true
    }

    @available(iOS 13.0, *)
    func application(
        _ application: UIApplication,
        configurationForConnecting connectingSceneSession: UISceneSession,
        options: UIScene.ConnectionOptions
    ) -> UISceneConfiguration {
        let configuration = UISceneConfiguration(name: nil, sessionRole: connectingSceneSession.role)
        configuration.delegateClass = SceneDelegate.self
        return configuration
    }

    func application(
        _ application: UIApplication,
        supportedInterfaceOrientationsFor window: UIWindow?
    ) -> UIInterfaceOrientationMask {
        return UIDevice.current.userInterfaceIdiom == .pad ? .all : .allButUpsideDown
    }
}
