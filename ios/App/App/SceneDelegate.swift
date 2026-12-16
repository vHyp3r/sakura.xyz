import UIKit
import Capacitor
import WebKit

// Owns the window and puts the Capacitor web view in it. There is no storyboard
// for the page, so the bridge controller is made here.
//
// The app shows a web page with no browser bar, so there is no way back after
// you open a page. A small round button in the top left corner goes back in the
// web view history. It only shows when the web view can go back.
class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    private weak var bridgeController: CAPBridgeViewController?
    private var backButton: UIButton?
    private var backButtonTimer: Timer?
    private var pageStylesAdded = false
    private var packShare: SakuraPackShare?

    func scene(
        _ scene: UIScene,
        willConnectTo session: UISceneSession,
        options connectionOptions: UIScene.ConnectionOptions
    ) {
        guard let windowScene = scene as? UIWindowScene else { return }
        let window = UIWindow(windowScene: windowScene)
        let controller = CAPBridgeViewController()
        window.rootViewController = controller
        self.window = window
        self.bridgeController = controller
        window.makeKeyAndVisible()

        // The bridge makes its web view when the window shows, so the button is
        // added after one run loop.
        DispatchQueue.main.async { [weak self] in
            self?.addBackButton()
        }
    }

    func sceneDidDisconnect(_ scene: UIScene) {
        backButtonTimer?.invalidate()
        backButtonTimer = nil
    }

    private func addBackButton() {
        guard let root = bridgeController?.view, backButton == nil else { return }

        // A pack page hands its download to this handler, so it must be in the
        // web view before the first pack page opens.
        installPackShare()

        let button = UIButton(type: .system)
        button.translatesAutoresizingMaskIntoConstraints = false
        button.setImage(
            UIImage(
                systemName: "chevron.backward",
                withConfiguration: UIImage.SymbolConfiguration(pointSize: 17, weight: .semibold)
            ),
            for: .normal
        )
        button.tintColor = .white
        button.backgroundColor = UIColor(white: 0.05, alpha: 0.72)
        button.layer.cornerRadius = 20
        button.layer.borderWidth = 0.5
        button.layer.borderColor = UIColor(white: 1, alpha: 0.22).cgColor
        button.clipsToBounds = true
        button.accessibilityLabel = "Back"
        button.accessibilityIdentifier = "SakuraBack"
        button.isHidden = true
        button.addTarget(self, action: #selector(goBack), for: .touchUpInside)

        root.addSubview(button)
        NSLayoutConstraint.activate([
            button.leadingAnchor.constraint(equalTo: root.safeAreaLayoutGuide.leadingAnchor, constant: 12),
            button.topAnchor.constraint(equalTo: root.safeAreaLayoutGuide.topAnchor, constant: 10),
            button.widthAnchor.constraint(equalToConstant: 40),
            button.heightAnchor.constraint(equalToConstant: 40),
        ])

        backButton = button

        // Capacitor keeps its own navigation delegate, so the button asks the web
        // view a few times a second instead of taking the delegate over.
        backButtonTimer = Timer.scheduledTimer(withTimeInterval: 0.4, repeats: true) { [weak self] _ in
            self?.updateBackButton()
        }

        addPageStyles()
    }

    // Every page in the app, not only the mobile view, gets this script. It adds
    // the app stylesheet and the tab bar, so a pack or shop page keeps the app
    // look. The script runs in the page, so it stops on the local start page and
    // on the mobile view, which has its own tab bar.
    private func addPageStyles() {
        guard let webView = bridgeController?.webView else { return }

        let source = """
        (function () {
          if (location.protocol !== 'https:') { return; }
          if (location.pathname.indexOf('/mobile-ui') === 0) { return; }
          if (document.querySelector('.app-tabbar')) { return; }

          // Remember this page so the app reopens here, and keep its scroll
          // position.
          try { localStorage.setItem('sakura-last-url', location.pathname + location.search); } catch (e) {}

          (function () {
            function restore() {
              try {
                var saved = localStorage.getItem('sakura-scroll-' + location.pathname + location.search);
                if (saved) { window.scrollTo(0, Number(saved)); }
              } catch (e) {}
            }
            if (document.readyState === 'loading') {
              document.addEventListener('DOMContentLoaded', function () { setTimeout(restore, 200); });
            } else {
              setTimeout(restore, 200);
            }
          })();

          var saveScrollTimer = null;
          window.addEventListener('scroll', function () {
            if (saveScrollTimer) { clearTimeout(saveScrollTimer); }
            saveScrollTimer = setTimeout(function () {
              try { localStorage.setItem('sakura-scroll-' + location.pathname + location.search, String(window.scrollY)); } catch (e) {}
            }, 250);
          }, { passive: true });

          var icons = {
            home: '<path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/>',
            discover: '<circle cx="11" cy="11" r="8"/><path d="M21 21l-4.35-4.35"/>',
            create: '<line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>',
            shop: '<circle cx="9" cy="21" r="1"/><circle cx="20" cy="21" r="1"/><path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"/>',
            profile: '<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>'
          };
          var tabs = [['home', 'Home'], ['discover', 'Discover'], ['create', 'Create'], ['shop', 'Shop'], ['profile', 'Profile']];

          function mount() {
            if (!document.body || document.querySelector('.app-tabbar')) { return; }

            var link = document.createElement('link');
            link.rel = 'stylesheet';
            link.href = '/mobile-app.css?v=20261211a';
            document.head.appendChild(link);

            var bar = document.createElement('nav');
            bar.className = 'app-tabbar';
            bar.setAttribute('aria-label', 'Sakura sections');

            tabs.forEach(function (tab) {
              var item = document.createElement('a');
              item.href = tab[0] === 'home' ? '/mobile-ui?app=1' : '/mobile-ui/' + tab[0] + '?app=1';
              item.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true">' + icons[tab[0]] + '</svg><span>' + tab[1] + '</span>';
              bar.appendChild(item);
            });

            document.body.appendChild(bar);
          }

          if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', mount);
          } else {
            mount();
          }
        })();
        """

        let script = WKUserScript(source: source, injectionTime: .atDocumentEnd, forMainFrameOnly: true)
        webView.configuration.userContentController.addUserScript(script)
        pageStylesAdded = true
    }

    // WebKit keeps the message name for every page this web view loads, so the
    // page needs no plugin and no script of its own. Registration is native, so
    // it cannot fail halfway through a page load.
    private func installPackShare() {
        guard packShare == nil,
              let controller = bridgeController,
              let webView = controller.webView else { return }

        let handler = SakuraPackShare(host: controller, webView: webView)
        webView.configuration.userContentController.add(handler, name: SakuraPackShare.messageName)
        packShare = handler

        // The page cannot tell a browser from the app by itself, so the app
        // marks every page it loads. native-pack.js reads the mark, so a page in
        // the app can say when the handler is absent.
        let mark = """
        (function () {
          window.sakuraApp = true;
          try { document.documentElement.setAttribute('data-sakura-app', '1'); } catch (e) {}
        })();
        """
        let markScript = WKUserScript(source: mark, injectionTime: .atDocumentStart, forMainFrameOnly: true)
        webView.configuration.userContentController.addUserScript(markScript)
    }

    private func updateBackButton() {
        installPackShare()

        guard let button = backButton else { return }

        // The web view can be made after the button, so try this again until it
        // works.
        if !pageStylesAdded { addPageStyles() }

        let canGoBack = bridgeController?.webView?.canGoBack ?? false
        if button.isHidden == canGoBack {
            button.isHidden = !canGoBack
            if canGoBack {
                button.superview?.bringSubviewToFront(button)
                button.alpha = 0
                UIView.animate(withDuration: 0.15) { button.alpha = 1 }
            }
        }
    }

    @objc private func goBack() {
        bridgeController?.webView?.goBack()
    }
}
