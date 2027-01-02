import Foundation
import UIKit
import WebKit

// A web page cannot save a file, and it cannot hand one to another app. A pack
// download comes here instead: this handler fetches the file, then gives it to
// Minecraft. When the app has file access (see SakuraMinecraftImport), the pack
// goes straight into Minecraft's folder. When it does not, the app opens the
// iOS share sheet, where Minecraft takes the .mcpack and imports it.
//
// The page talks to this handler with window.webkit.messageHandlers.sakuraImport.
// WebKit puts that object in every page of the web view, so nothing has to be
// loaded or registered in the page first. A Capacitor plugin would need its
// JavaScript copy added to the page, which can fail while a page loads.
final class SakuraPackShare: NSObject, WKScriptMessageHandler {
    static let messageName = "sakuraImport"

    // The controller that shows the share sheet, and the page that hears the
    // result. Both are weak, so the handler holds nothing alive.
    private weak var host: UIViewController?
    private weak var webView: WKWebView?

    private let session: URLSession = {
        let configuration = URLSessionConfiguration.default
        configuration.timeoutIntervalForRequest = 120
        // A pack can be 100 MB, so the whole transfer may take longer.
        configuration.timeoutIntervalForResource = 600
        return URLSession(configuration: configuration)
    }()

    init(host: UIViewController, webView: WKWebView) {
        self.host = host
        self.webView = webView
        super.init()
    }

    // MARK: - Message from the page

    func userContentController(
        _ controller: WKUserContentController,
        didReceive message: WKScriptMessage
    ) {
        guard let body = message.body as? [String: Any] else {
            print("SakuraPackShare: the page sent no fields")
            return
        }

        let requestId = body["requestId"] as? String ?? ""
        let address = body["url"] as? String ?? ""

        guard let url = URL(string: address),
              let scheme = url.scheme?.lowercased(),
              scheme == "https" || scheme == "http" else {
            finish(requestId, ok: false, message: "The page sent no download address.")
            return
        }

        print("SakuraPackShare: downloading \(url.absoluteString)")
        download(url, given: body["filename"] as? String, requestId: requestId)
    }

    // MARK: - Download

    private func download(_ url: URL, given: String?, requestId: String) {
        session.downloadTask(with: url) { [weak self] location, response, error in
            guard let self = self else { return }

            if let error = error {
                print("SakuraPackShare: download failed: \(error.localizedDescription)")
                self.finish(requestId, ok: false, message: "The download failed. Check the network, then try again.")
                return
            }

            guard let location = location else {
                self.finish(requestId, ok: false, message: "The download finished with no file.")
                return
            }

            let name = SakuraPackShare.fileName(
                for: url,
                response: response as? HTTPURLResponse,
                given: given
            )

            do {
                let fileURL = try SakuraPackShare.store(location, as: name)
                print("SakuraPackShare: saved \(fileURL.path)")
                do {
                    let pack = try SakuraMinecraftImport.install(fileURL)
                    SakuraPackShare.remove(fileURL)
                    print("SakuraPackShare: wrote \(pack) into Minecraft")
                    self.finish(
                        requestId,
                        ok: true,
                        message: "\(pack) is in Minecraft. Close Minecraft if it is open, then open it again. Go to Settings, then Global Resources, to turn the pack on."
                    )
                } catch let failure as SakuraMinecraftImport.Failure {
                    // The share sheet still gets the pack to Minecraft when the
                    // direct write cannot work.
                    print("SakuraPackShare: direct import skipped: \(failure.note)")
                    self.note(failure.note)
                    self.present(fileURL, requestId: requestId)
                } catch {
                    print("SakuraPackShare: direct import failed: \(error.localizedDescription)")
                    self.note("The app could not write the pack into Minecraft. The share sheet opened.")
                    self.present(fileURL, requestId: requestId)
                }
            } catch {
                print("SakuraPackShare: save failed: \(error.localizedDescription)")
                self.finish(requestId, ok: false, message: "The app could not save the pack file.")
            }
        }.resume()
    }

    // MARK: - Share sheet

    // The share sheet must show from the main thread, and on an iPad it needs a
    // place to point at, or the app crashes.
    private func present(_ fileURL: URL, requestId: String) {
        DispatchQueue.main.async { [weak self] in
            guard let self = self, let host = self.host else {
                SakuraPackShare.remove(fileURL)
                self?.finish(requestId, ok: false, message: "The app has no window to show the share sheet.")
                return
            }

            let top = SakuraPackShare.topController(host)
            let sheet = UIActivityViewController(activityItems: [fileURL], applicationActivities: nil)
            sheet.popoverPresentationController?.sourceView = top.view
            sheet.popoverPresentationController?.sourceRect = CGRect(
                x: top.view.bounds.midX,
                y: top.view.bounds.midY,
                width: 0,
                height: 0
            )
            sheet.popoverPresentationController?.permittedArrowDirections = []

            sheet.completionWithItemsHandler = { [weak self] activity, completed, _, error in
                // The target app has its copy now, so the temp file can go.
                SakuraPackShare.remove(fileURL)

                if let error = error {
                    print("SakuraPackShare: share failed: \(error.localizedDescription)")
                    self?.finish(requestId, ok: false, message: "The pack did not reach another app.")
                    return
                }

                if completed {
                    let target = activity?.rawValue ?? "another app"
                    print("SakuraPackShare: shared with \(target)")
                    self?.finish(requestId, ok: true, message: "Minecraft has the pack. Open Minecraft, then Settings, then Global Resources, to turn it on.")
                } else {
                    self?.finish(requestId, ok: false, message: "The share sheet closed before you picked Minecraft.")
                }
            }

            top.present(sheet, animated: true)
        }
    }

    // MARK: - Answer to the page

    // Shows a step in the status line while the request is still open, for
    // example when the share sheet opens as a fallback.
    private func note(_ message: String) {
        let script = "window.sakuraImportNote && window.sakuraImportNote(\(SakuraPackShare.text(message)));"
        DispatchQueue.main.async { [weak self] in
            self?.webView?.evaluateJavaScript(script, completionHandler: nil)
        }
    }

    // The page shows this line under the download button, so a failure is never
    // silent.
    private func finish(_ requestId: String, ok: Bool, message: String) {
        let script = "window.sakuraImportResult && window.sakuraImportResult("
            + "\(SakuraPackShare.text(requestId)), \(ok ? "true" : "false"), \(SakuraPackShare.text(message)));"

        DispatchQueue.main.async { [weak self] in
            self?.webView?.evaluateJavaScript(script, completionHandler: nil)
        }
    }

    // A Swift string is not safe inside a script, so it goes through JSON.
    private static func text(_ value: String) -> String {
        guard let data = try? JSONSerialization.data(withJSONObject: [value], options: []),
              let list = String(data: data, encoding: .utf8) else {
            return "\"\""
        }
        return String(list.dropFirst().dropLast())
    }

    private static func topController(_ controller: UIViewController) -> UIViewController {
        var top = controller
        while let presented = top.presentedViewController, !presented.isBeingDismissed {
            top = presented
        }
        return top
    }

    // MARK: - Files

    private static func fileName(for url: URL, response: HTTPURLResponse?, given: String?) -> String {
        if let given = given?.trimmingCharacters(in: .whitespacesAndNewlines), !given.isEmpty {
            return sanitized(given)
        }
        if let header = response?.value(forHTTPHeaderField: "Content-Disposition"),
           let fromHeader = nameFromDisposition(header) {
            return sanitized(fromHeader)
        }
        let fromPath = url.lastPathComponent
        return sanitized(fromPath.isEmpty ? "pack.mcpack" : fromPath)
    }

    // A header looks like: attachment; filename="Night Sky.mcpack"
    private static func nameFromDisposition(_ header: String) -> String? {
        guard let marker = header.range(of: "filename=") else { return nil }
        var rest = String(header[marker.upperBound...])
        if let semicolon = rest.firstIndex(of: ";") {
            rest = String(rest[..<semicolon])
        }
        rest = rest.trimmingCharacters(in: .whitespaces)
        rest = rest.trimmingCharacters(in: CharacterSet(charactersIn: "\"'"))
        return rest.isEmpty ? nil : rest
    }

    private static func sanitized(_ name: String) -> String {
        let bad = CharacterSet(charactersIn: "/\\:?%*|\"<>")
        var cleaned = name.components(separatedBy: bad).joined(separator: "-")
        cleaned = cleaned.trimmingCharacters(in: .whitespacesAndNewlines)
        if cleaned.isEmpty {
            cleaned = "pack.mcpack"
        }
        if !cleaned.contains(".") {
            cleaned += ".mcpack"
        }
        return cleaned
    }

    private static func store(_ location: URL, as name: String) throws -> URL {
        // FileManager.temporaryDirectory is iOS 10 only, so use NSTemporaryDirectory.
        let folder = URL(fileURLWithPath: NSTemporaryDirectory(), isDirectory: true)
            .appendingPathComponent("SakuraImports", isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)

        let target = folder.appendingPathComponent(name)
        try? FileManager.default.removeItem(at: target)
        do {
            try FileManager.default.moveItem(at: location, to: target)
        } catch {
            // The download can sit on another volume, where a move fails.
            try FileManager.default.copyItem(at: location, to: target)
            try? FileManager.default.removeItem(at: location)
        }
        return target
    }

    private static func remove(_ fileURL: URL) {
        try? FileManager.default.removeItem(at: fileURL)
    }
}
