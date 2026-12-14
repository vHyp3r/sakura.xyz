import Foundation
import Capacitor
import UIKit

// A web page cannot save a file, and it cannot hand one to another app. A pack
// download comes here instead: the plugin fetches the file, then opens the iOS
// share sheet. Minecraft is one of the targets there, and Minecraft imports a
// .mcpack it is given. So the app never writes into the game's folder, and no
// jailbreak trick is needed.
//
// The page finds this plugin as Capacitor.Plugins.SakuraImport. Capacitor adds
// that object to every page it loads, so the site needs no Capacitor package.
@objc(SakuraImportPlugin)
public class SakuraImportPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "SakuraImportPlugin"
    public let jsName = "SakuraImport"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "saveAndShare", returnType: CAPPluginReturnPromise)
    ]

    private let session: URLSession = {
        let configuration = URLSessionConfiguration.default
        configuration.timeoutIntervalForRequest = 120
        // A pack can be 100 MB, so the whole transfer may take longer.
        configuration.timeoutIntervalForResource = 600
        return URLSession(configuration: configuration)
    }()

    @objc func saveAndShare(_ call: CAPPluginCall) {
        let address = call.getString("url") ?? ""
        guard let url = URL(string: address), url.scheme == "https" || url.scheme == "http" else {
            call.reject("The page sent no download address.")
            return
        }

        CAPLog.print("SakuraImport: downloading \(url.absoluteString)")

        session.downloadTask(with: url) { [weak self] location, response, error in
            if let error = error {
                call.reject("The download failed: \(error.localizedDescription)")
                return
            }
            guard let location = location else {
                call.reject("The download finished with no file.")
                return
            }

            let name = SakuraImportPlugin.fileName(
                for: url,
                response: response as? HTTPURLResponse,
                given: call.getString("filename")
            )

            do {
                let fileURL = try SakuraImportPlugin.store(location, as: name)
                CAPLog.print("SakuraImport: saved \(fileURL.path)")
                self?.present(fileURL, call: call)
            } catch {
                call.reject("The download could not be saved: \(error.localizedDescription)")
            }
        }.resume()
    }

    // The share sheet must be shown from the main thread, and on an iPad it
    // needs a place to point at, or the app crashes.
    private func present(_ fileURL: URL, call: CAPPluginCall) {
        DispatchQueue.main.async { [weak self] in
            guard let host = self?.bridge?.viewController else {
                SakuraImportPlugin.remove(fileURL)
                call.reject("The app has no window to show the share sheet.")
                return
            }

            let sheet = UIActivityViewController(activityItems: [fileURL], applicationActivities: nil)
            if let popover = sheet.popoverPresentationController {
                popover.sourceView = host.view
                popover.sourceRect = CGRect(
                    x: host.view.bounds.midX,
                    y: host.view.bounds.midY,
                    width: 0,
                    height: 0
                )
                popover.permittedArrowDirections = []
            }

            sheet.completionWithItemsHandler = { activity, completed, _, error in
                // The target app has its copy now, so the temp file can go.
                SakuraImportPlugin.remove(fileURL)

                if let error = error {
                    call.reject("The file was not passed on: \(error.localizedDescription)")
                    return
                }
                call.resolve([
                    "completed": completed,
                    "target": activity?.rawValue ?? ""
                ])
            }

            host.present(sheet, animated: true)
        }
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
        let folder = FileManager.default.temporaryDirectory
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
