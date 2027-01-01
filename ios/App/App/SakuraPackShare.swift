import Foundation
import UIKit
import WebKit

// A web page cannot save a file, and it cannot hand one to another app. A pack
// download comes here instead: this handler fetches the file, then gives it to
// Minecraft. When the app has file access (see SakuraMinecraftImport), the pack
// goes straight into Minecraft's folder. When it does not, the app opens the
// iOS share sheet, where Minecraft takes the .mcpack and imports it.
//
// The handler keeps the downloaded file on the iPad, in Application Support.
// The next tap on Download pack tries the direct write again with that file,
// so the pack is added and turned on without a new download. When the direct
// write cannot work, the share sheet opens with the saved file.
//
// The page talks to this handler with window.webkit.messageHandlers.sakuraImport.
// WebKit puts that object in every page of the web view, so nothing has to be
// loaded or registered in the page first. A Capacitor plugin would need its
// JavaScript copy added to the page, which can fail while a page loads.
final class SakuraPackShare: NSObject, WKScriptMessageHandler, URLSessionDownloadDelegate {
    static let messageName = "sakuraImport"

    // The controller that shows the share sheet, and the page that hears the
    // result. Both are weak, so the handler holds nothing alive.
    private weak var host: UIViewController?
    private weak var webView: WKWebView?

    // Delegate calls come on the main queue, so these maps need no lock.
    private var requestIds: [Int: String] = [:]
    private var givenNames: [Int: String] = [:]
    private var lastProgress: [Int: Date] = [:]

    // The delegate queue is the main queue, so progress updates can go to the
    // web view at once, and the state above stays on one thread.
    private lazy var session: URLSession = {
        let configuration = URLSessionConfiguration.default
        configuration.timeoutIntervalForRequest = 120
        // A pack can be 100 MB, so the whole transfer may take longer.
        configuration.timeoutIntervalForResource = 600
        let queue = OperationQueue.main
        queue.maxConcurrentOperationCount = 1
        return URLSession(configuration: configuration, delegate: self, delegateQueue: queue)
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

        // A saved copy goes through delivery again, so the user does not wait
        // for the download a second time. If the direct write cannot work,
        // delivery opens the share sheet with the saved file.
        if let saved = SakuraPackShare.savedFile(for: url) {
            print("SakuraPackShare: reusing saved file \(saved.path)")
            note("The pack is saved on this iPad. Adding it to Minecraft…")
            DispatchQueue.global(qos: .userInitiated).async { [weak self] in
                self?.deliver(saved, requestId: requestId)
            }
            return
        }

        print("SakuraPackShare: downloading \(url.absoluteString)")
        download(url, given: body["filename"] as? String, requestId: requestId)
    }

    // MARK: - Download

    private func download(_ url: URL, given: String?, requestId: String) {
        let task = session.downloadTask(with: url)
        requestIds[task.taskIdentifier] = requestId
        if let given = given, !given.isEmpty {
            givenNames[task.taskIdentifier] = given
        }
        task.resume()
    }

    // Called often while the file comes in. The page shows the bytes so far
    // and the full size in the status line under the Download pack button.
    func urlSession(
        _ session: URLSession,
        downloadTask: URLSessionDownloadTask,
        didWriteData bytesWritten: Int64,
        totalBytesWritten: Int64,
        totalBytesExpectedToWrite: Int64
    ) {
        let id = downloadTask.taskIdentifier
        guard let requestId = requestIds[id] else { return }

        // The main queue is busy enough without a web call for every packet.
        let now = Date()
        if let last = lastProgress[id], now.timeIntervalSince(last) < 0.15 {
            return
        }
        lastProgress[id] = now

        let expected = totalBytesExpectedToWrite > 0
            ? totalBytesExpectedToWrite
            : max(0, downloadTask.response?.expectedContentLength ?? 0)
        progress(requestId: requestId, received: max(0, totalBytesWritten), expected: max(0, expected))
    }

    func urlSession(
        _ session: URLSession,
        downloadTask: URLSessionDownloadTask,
        didFinishDownloadingTo location: URL
    ) {
        let id = downloadTask.taskIdentifier
        guard let requestId = requestIds[id] else { return }
        guard let url = downloadTask.originalRequest?.url else {
            finish(requestId, ok: false, message: "The download finished with no file.")
            return
        }

        let name = SakuraPackShare.fileName(
            for: url,
            response: downloadTask.response as? HTTPURLResponse,
            given: givenNames[id]
        )

        do {
            let fileURL = try SakuraPackShare.save(location, as: name, for: url)
            print("SakuraPackShare: saved \(fileURL.path)")
            progress(
                requestId: requestId,
                received: max(0, downloadTask.countOfBytesReceived),
                expected: max(0, downloadTask.countOfBytesReceived)
            )
            note("The pack is downloaded. Adding it to Minecraft…")
            DispatchQueue.global(qos: .userInitiated).async { [weak self] in
                self?.deliver(fileURL, requestId: requestId)
            }
        } catch {
            print("SakuraPackShare: save failed: \(error.localizedDescription)")
            finish(requestId, ok: false, message: "The app could not save the pack file.")
        }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        let id = task.taskIdentifier
        let requestId = requestIds[id]
        requestIds[id] = nil
        givenNames[id] = nil
        lastProgress[id] = nil

        guard let error = error, let requestId = requestId else { return }
        print("SakuraPackShare: download failed: \(error.localizedDescription)")
        finish(requestId, ok: false, message: "The download failed. Check the network, then try again.")
    }

    // MARK: - Delivery to Minecraft

    // Tries the direct write first. When that does not work, the same saved
    // file goes to the share sheet.
    private func deliver(_ fileURL: URL, requestId: String) {
        do {
            let pack = try SakuraMinecraftImport.install(fileURL)
            print("SakuraPackShare: wrote \(pack) into Minecraft")
            finish(
                requestId,
                ok: true,
                message: "\(pack) is in Minecraft and already on. Open Minecraft to use it."
            )
        } catch SakuraMinecraftImport.Failure.minecraftOpen {
            // The pack stays saved on the iPad. The user closes Minecraft,
            // then taps Download pack again. The share sheet does not help
            // here, because Minecraft is open.
            print("SakuraPackShare: Minecraft is open, so the pack was not written")
            finish(
                requestId,
                ok: false,
                message: SakuraMinecraftImport.Failure.minecraftOpen.note
            )
        } catch let failure as SakuraMinecraftImport.Failure {
            // The share sheet still gets the pack to Minecraft when the
            // direct write cannot work.
            print("SakuraPackShare: direct import skipped: \(failure.note)")
            note(failure.note)
            present(fileURL, requestId: requestId)
        } catch {
            print("SakuraPackShare: direct import failed: \(error.localizedDescription)")
            note("The app could not write the pack into Minecraft. The share sheet opened.")
            present(fileURL, requestId: requestId)
        }
    }

    // MARK: - Share sheet

    // The share sheet must show from the main thread, and on an iPad it needs a
    // place to point at, or the app crashes.
    private func present(_ fileURL: URL, requestId: String) {
        DispatchQueue.main.async { [weak self] in
            guard let self = self, let host = self.host else {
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
                // The saved file stays, so a later tap can share it again.
                if let error = error {
                    print("SakuraPackShare: share failed: \(error.localizedDescription)")
                    self?.finish(requestId, ok: false, message: "The pack did not reach another app. Tap Download pack again to try the saved file.")
                    return
                }

                if completed {
                    let target = activity?.rawValue ?? "another app"
                    print("SakuraPackShare: shared with \(target)")
                    self?.finish(requestId, ok: true, message: "Minecraft has the pack. Open Minecraft, then Settings, then Global Resources, to turn it on. Tap Download pack again to share the saved file.")
                } else {
                    self?.finish(requestId, ok: false, message: "The share sheet closed before you picked Minecraft. Tap Download pack again to share the saved file.")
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

    // Sends the bytes so far and the full size to the status line.
    private func progress(requestId: String, received: Int64, expected: Int64) {
        let script = "window.sakuraImportProgress && window.sakuraImportProgress("
            + "\(SakuraPackShare.text(requestId)), \(received), \(expected));"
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

    // The saved file sits in Application Support, one folder for each download
    // address, so its name stays the same for the share sheet and for Minecraft.
    private static func savedFolder(for url: URL) -> URL {
        let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? FileManager.default.temporaryDirectory
        var hash: UInt64 = 0xcbf29ce484222325
        for byte in url.absoluteString.utf8 {
            hash ^= UInt64(byte)
            hash = hash &* 0x100000001b3
        }
        return support
            .appendingPathComponent("SakuraPacks", isDirectory: true)
            .appendingPathComponent(String(hash, radix: 16), isDirectory: true)
    }

    private static func savedFile(for url: URL) -> URL? {
        let folder = savedFolder(for: url)
        guard let items = try? FileManager.default.contentsOfDirectory(
            at: folder,
            includingPropertiesForKeys: nil,
            options: [.skipsHiddenFiles]
        ) else { return nil }
        return items.first
    }

    private static func save(_ location: URL, as name: String, for url: URL) throws -> URL {
        let fm = FileManager.default
        let folder = savedFolder(for: url)
        try? fm.removeItem(at: folder)
        try fm.createDirectory(at: folder, withIntermediateDirectories: true)

        let target = folder.appendingPathComponent(name)
        do {
            try fm.moveItem(at: location, to: target)
        } catch {
            // The download can sit on another volume, where a move fails.
            try fm.copyItem(at: location, to: target)
            try? fm.removeItem(at: location)
        }
        return target
    }
}
