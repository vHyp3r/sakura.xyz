import UIKit
import WebKit

// Shows the local start page in a WebKit view. The page opens the live gallery,
// and this controller keeps the app look: a back button in the top left corner
// and the pack import handler. It uses only APIs from iOS 9 and later, so the
// app runs on iOS 9 devices.
final class SakuraWebViewController: UIViewController, WKNavigationDelegate {
    private var webView: WKWebView!
    private var backButton: UIButton?
    private var backButtonTimer: Timer?
    private var pageStylesAdded = false
    private var packShare: SakuraPackShare?

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(red: 0.043, green: 0.043, blue: 0.063, alpha: 1)

        let configuration = WKWebViewConfiguration()
        configuration.allowsInlineMediaPlayback = true
        if #available(iOS 10.0, *) {
            configuration.mediaTypesRequiringUserActionForPlayback = []
        }

        let webView = WKWebView(frame: view.bounds, configuration: configuration)
        webView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        webView.isOpaque = false
        webView.backgroundColor = view.backgroundColor
        webView.scrollView.backgroundColor = view.backgroundColor
        webView.allowsBackForwardNavigationGestures = true
        webView.navigationDelegate = self
        if #available(iOS 11.0, *) {
            webView.scrollView.contentInsetAdjustmentBehavior = .never
        }
        view.addSubview(webView)
        self.webView = webView

        // The page cannot tell a browser from the app by itself, so the app
        // marks every page it loads. native-pack.js reads the mark.
        installPackShare()
        addPageStyles()
        addBackButton()
        loadStartPage()
    }

    override var preferredStatusBarStyle: UIStatusBarStyle {
        return .lightContent
    }

    // MARK: - Start page

    private func loadStartPage() {
        guard let folder = Bundle.main.url(forResource: "public", withExtension: nil) else {
            print("SakuraWebViewController: the public folder is missing from the app")
            return
        }
        let index = folder.appendingPathComponent("index.html")
        webView.loadFileURL(index, allowingReadAccessTo: folder)
    }

    // MARK: - Back button

    private func addBackButton() {
        guard backButton == nil else { return }

        let button = UIButton(type: .custom)
        button.translatesAutoresizingMaskIntoConstraints = false
        if #available(iOS 13.0, *) {
            button.setImage(
                UIImage(
                    systemName: "chevron.backward",
                    withConfiguration: UIImage.SymbolConfiguration(pointSize: 17, weight: .semibold)
                ),
                for: .normal
            )
        } else {
            // SF Symbols do not exist before iOS 13, so use a text chevron.
            button.setTitle("\u{2039}", for: .normal)
            button.titleLabel?.font = UIFont.systemFont(ofSize: 30, weight: .medium)
        }
        button.tintColor = .white
        button.setTitleColor(.white, for: .normal)
        button.backgroundColor = UIColor(white: 0.05, alpha: 0.72)
        button.layer.cornerRadius = 20
        button.layer.borderWidth = 0.5
        button.layer.borderColor = UIColor(white: 1, alpha: 0.22).cgColor
        button.clipsToBounds = true
        button.accessibilityLabel = "Back"
        button.accessibilityIdentifier = "SakuraBack"
        button.isHidden = true
        button.addTarget(self, action: #selector(goBack), for: .touchUpInside)

        view.addSubview(button)
        if #available(iOS 11.0, *) {
            NSLayoutConstraint.activate([
                button.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: 12),
                button.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor, constant: 10),
                button.widthAnchor.constraint(equalToConstant: 40),
                button.heightAnchor.constraint(equalToConstant: 40),
            ])
        } else {
            NSLayoutConstraint.activate([
                button.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 12),
                button.topAnchor.constraint(equalTo: view.topAnchor, constant: 30),
                button.widthAnchor.constraint(equalToConstant: 40),
                button.heightAnchor.constraint(equalToConstant: 40),
            ])
        }

        backButton = button

        // The timer API with a closure is iOS 10 only, so use the selector form.
        backButtonTimer = Timer.scheduledTimer(
            timeInterval: 0.4,
            target: self,
            selector: #selector(updateBackButton),
            userInfo: nil,
            repeats: true
        )
    }

    @objc private func updateBackButton() {
        guard let button = backButton else { return }
        let canGoBack = webView?.canGoBack ?? false
        if button.isHidden == canGoBack {
            button.isHidden = !canGoBack
            if canGoBack {
                view.bringSubviewToFront(button)
                button.alpha = 0
                UIView.animate(withDuration: 0.15) { button.alpha = 1 }
            }
        }
    }

    @objc private func goBack() {
        webView?.goBack()
    }

    // MARK: - Page styles and tab bar

    // Every page in the app, not only the mobile view, gets this script. It adds
    // the app stylesheet and the tab bar, so a pack or shop page keeps the app
    // look. The script runs in the page, so it stops on the local start page and
    // on the mobile view, which has its own tab bar.
    private func addPageStyles() {
        guard !pageStylesAdded else { return }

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
            link.href = '/mobile-app.css?v=20261218a';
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

    // MARK: - Pack import handler

    private func installPackShare() {
        guard packShare == nil, let webView = webView else { return }

        let handler = SakuraPackShare(host: self, webView: webView)
        webView.configuration.userContentController.add(handler, name: SakuraPackShare.messageName)
        packShare = handler

        let mark = """
        (function () {
          window.sakuraApp = true;
          try { document.documentElement.setAttribute('data-sakura-app', '1'); } catch (e) {}
        })();
        """
        let markScript = WKUserScript(source: mark, injectionTime: .atDocumentStart, forMainFrameOnly: true)
        webView.configuration.userContentController.addUserScript(markScript)
    }

    // MARK: - Navigation

    func webView(
        _ webView: WKWebView,
        didFailProvisionalNavigation navigation: WKNavigation!,
        withError error: Error
    ) {
        let failure = error as NSError
        // -999 is a cancelled load, for example a new page before this one finishes.
        if failure.domain == NSURLErrorDomain && failure.code == NSURLErrorCancelled { return }
        print("SakuraWebViewController: page load failed: \(failure.localizedDescription)")
    }
}
