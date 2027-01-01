import Compression
import Darwin
import Foundation

// Writes a downloaded .mcpack straight into Minecraft's resource_packs folder,
// so the share sheet is not needed. For a resource pack, it also adds the pack
// to minecraftpe/global_resource_packs.json, so the pack is already on when
// Minecraft opens. This works only when the app runs without the filesystem
// sandbox: the IPA carries the entitlements in App.entitlements, and
// TrollStore keeps them. When the app cannot reach the game folder, install
// throws a Failure and the caller opens the share sheet as before.
enum SakuraMinecraftImport {
    enum Failure: Error {
        case notMcpack
        case noAccess
        case noMinecraft
        case badArchive
        case tooLarge
        case writeFailed
        case minecraftOpen

        // One line for the page, so the user knows why the share sheet opened.
        var note: String {
            switch self {
            case .notMcpack:
                return "This file is not a Bedrock pack, so the share sheet opened."
            case .noAccess:
                return "The app cannot reach Minecraft's folder. Install the app with TrollStore, then try again. The share sheet opened."
            case .noMinecraft:
                return "The app did not find Minecraft's folder. Open Minecraft once, then try again. The share sheet opened."
            case .badArchive:
                return "The app could not unpack the pack file. The share sheet opened."
            case .tooLarge:
                return "The pack is too large for the app to unpack. The share sheet opened."
            case .writeFailed:
                return "The app could not write the pack into Minecraft. The share sheet opened."
            case .minecraftOpen:
                return "Minecraft is open. Close Minecraft, then tap Download pack again. The pack is saved on this iPad."
            }
        }
    }

    // Minecraft Bedrock on iOS, from the App Store.
    private static let bundleIdentifier = "com.mojang.minecraftpe"
    private static let maxEntrySize = 512 * 1024 * 1024
    private static let maxTotalSize = 2 * 1024 * 1024 * 1024
    private static let maxEntries = 50_000

    // Returns the folder name of the pack after it is in Minecraft. Throws
    // Failure when the direct import cannot work.
    static func install(_ fileURL: URL) throws -> String {
        let fileName = fileURL.lastPathComponent
        guard fileName.lowercased().hasSuffix(".mcpack") else { throw Failure.notMcpack }

        let container = try minecraftContainer()
        guard let game = gameFolder(in: container) else { throw Failure.noMinecraft }

        // Minecraft holds its global pack list in memory while it runs and
        // writes it back when it quits. A change made now would be lost, or the
        // game could stop in the middle of a world save. So the import stops
        // here and the user closes Minecraft first.
        if isMinecraftRunning() { throw Failure.minecraftOpen }

        let data: Data
        do {
            data = try Data(contentsOf: fileURL, options: .mappedIfSafe)
        } catch {
            print("SakuraMinecraftImport: cannot read the download: \(error.localizedDescription)")
            throw Failure.writeFailed
        }

        let archive = ZipArchive(data: data)
        let entries: [ZipArchive.Entry]
        do {
            entries = try archive.entries()
        } catch {
            print("SakuraMinecraftImport: cannot read the archive: \(error)")
            throw Failure.badArchive
        }

        guard entries.count <= maxEntries else { throw Failure.tooLarge }
        var total = 0
        for entry in entries {
            guard entry.size >= 0, entry.size <= maxEntrySize else { throw Failure.tooLarge }
            total += entry.size
            if total > maxTotalSize { throw Failure.tooLarge }
        }

        // A pack puts manifest.json at the root, or in one folder. Most packs
        // on the site have the manifest at the root.
        let manifestEntry: ZipArchive.Entry
        var prefix = ""
        if let root = entries.first(where: { $0.path == "manifest.json" }) {
            manifestEntry = root
        } else if let nested = singleNestedManifest(in: entries) {
            manifestEntry = nested.entry
            prefix = nested.prefix
        } else {
            throw Failure.badArchive
        }

        guard let raw = try? archive.content(of: manifestEntry),
              let parsed = try? JSONSerialization.jsonObject(with: raw),
              let manifest = parsed as? [String: Any],
              let header = manifest["header"] as? [String: Any],
              let uuid = header["uuid"] as? String, !uuid.isEmpty else {
            throw Failure.badArchive
        }
        let version = versionNumbers(header["version"]) ?? [1, 0, 0]

        // A texture pack goes in resource_packs. A behavior pack goes in
        // behavior_packs.
        let modules = manifest["modules"] as? [[String: Any]] ?? []
        let types = modules.compactMap { ($0["type"] as? String)?.lowercased() }
        let targetFolder = (types.contains("data") || types.contains("script")) && !types.contains("resources")
            ? "behavior_packs"
            : "resource_packs"

        let fm = FileManager.default
        let targetRoot = game.appendingPathComponent(targetFolder, isDirectory: true)
        do {
            try fm.createDirectory(at: targetRoot, withIntermediateDirectories: true)
        } catch {
            print("SakuraMinecraftImport: cannot create \(targetRoot.path): \(error.localizedDescription)")
            throw Failure.writeFailed
        }

        // Replace an older copy of the same pack, found by its pack UUID.
        removeExistingCopy(of: uuid, in: targetRoot)

        let staging = targetRoot.appendingPathComponent(".sakura-\(UUID().uuidString)", isDirectory: true)
        do {
            try fm.createDirectory(at: staging, withIntermediateDirectories: true)
            for entry in entries {
                var path = entry.path
                if path.hasPrefix("__MACOSX/") { continue }
                if !prefix.isEmpty {
                    guard path.hasPrefix(prefix) else { continue }
                    path = String(path.dropFirst(prefix.count))
                }
                guard !path.isEmpty else { continue }

                let file = staging.appendingPathComponent(path)
                let parent = file.deletingLastPathComponent()
                try fm.createDirectory(at: parent, withIntermediateDirectories: true)
                let bytes = try archive.content(of: entry)
                try bytes.write(to: file, options: [])
            }
        } catch {
            try? fm.removeItem(at: staging)
            print("SakuraMinecraftImport: unpack failed: \(error)")
            if error is ZipArchive.ParseError { throw Failure.badArchive }
            throw Failure.writeFailed
        }

        let base = cleanName((fileName as NSString).deletingPathExtension, fallback: uuid)
        var finalName = base
        var destination = targetRoot.appendingPathComponent(finalName, isDirectory: true)
        if fm.fileExists(atPath: destination.path) {
            finalName = "\(base)-\(uuid.prefix(8))"
            destination = targetRoot.appendingPathComponent(finalName, isDirectory: true)
            if fm.fileExists(atPath: destination.path) {
                try? fm.removeItem(at: destination)
            }
        }

        do {
            try fm.moveItem(at: staging, to: destination)
        } catch {
            try? fm.removeItem(at: staging)
            print("SakuraMinecraftImport: move failed: \(error.localizedDescription)")
            throw Failure.writeFailed
        }

        // A resource pack becomes a global pack, so Minecraft turns it on by
        // itself at the next start. Behavior packs have no global list.
        if targetFolder == "resource_packs" {
            try enableResourcePack(in: game, uuid: uuid, version: version)
        }

        print("SakuraMinecraftImport: pack \(uuid) is at \(destination.path)")
        return finalName
    }

    // Adds the pack to Minecraft's global pack list, which Minecraft reads when
    // it opens. An older entry for the same pack is replaced. The rest of the
    // list stays as it is.
    private static func enableResourcePack(in game: URL, uuid: String, version: [Int]) throws {
        let fm = FileManager.default
        let folder = game.appendingPathComponent("minecraftpe", isDirectory: true)
        let file = folder.appendingPathComponent("global_resource_packs.json")

        do {
            try fm.createDirectory(at: folder, withIntermediateDirectories: true)
        } catch {
            print("SakuraMinecraftImport: cannot create \(folder.path): \(error.localizedDescription)")
            throw Failure.writeFailed
        }

        var entries: [[String: Any]] = []
        if fm.fileExists(atPath: file.path) {
            guard let data = try? Data(contentsOf: file) else {
                print("SakuraMinecraftImport: cannot read \(file.path)")
                throw Failure.writeFailed
            }
            let text = String(data: data, encoding: .utf8) ?? ""
            if !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                // A file that holds bad JSON stays untouched, so the app does
                // not erase packs the user turned on. The share sheet opens.
                guard let parsed = try? JSONSerialization.jsonObject(with: data),
                      let list = parsed as? [[String: Any]] else {
                    print("SakuraMinecraftImport: \(file.path) is not a pack list")
                    throw Failure.writeFailed
                }
                entries = list
            }
        }

        var updated = entries.filter { entry in
            let id = entry["pack_id"] as? String ?? ""
            return id.lowercased() != uuid.lowercased()
        }
        updated.append(["pack_id": uuid, "version": version])

        guard JSONSerialization.isValidJSONObject(updated),
              let out = try? JSONSerialization.data(withJSONObject: updated, options: [.prettyPrinted]) else {
            throw Failure.writeFailed
        }

        do {
            try out.write(to: file, options: .atomic)
        } catch {
            print("SakuraMinecraftImport: cannot write \(file.path): \(error.localizedDescription)")
            throw Failure.writeFailed
        }
        print("SakuraMinecraftImport: pack \(uuid) is on in global_resource_packs.json")
    }

    // Reads the manifest version [major, minor, patch]. The game needs the same
    // numbers to match the pack with the global pack list.
    private static func versionNumbers(_ value: Any?) -> [Int]? {
        guard let list = value as? [Any], !list.isEmpty else { return nil }
        var numbers: [Int] = []
        for item in list {
            guard let number = item as? NSNumber else { return nil }
            numbers.append(number.intValue)
        }
        return numbers
    }

    // True when a process named Minecraft is running. iOS gives the app no
    // clean way to quit another app, and a forced stop can lose world saves,
    // so the caller asks the user to close Minecraft instead. When the app
    // cannot read the process list, this returns false and the import goes on.
    private static func isMinecraftRunning() -> Bool {
        var mib: [Int32] = [CTL_KERN, KERN_PROC, KERN_PROC_ALL]
        var size = 0
        guard sysctl(&mib, UInt32(mib.count), nil, &size, nil, 0) == 0, size > 0 else {
            return false
        }
        let stride = MemoryLayout<kinfo_proc>.stride
        guard stride > 0 else { return false }
        var processes = [kinfo_proc](repeating: kinfo_proc(), count: size / stride + 1)
        let listed = processes.withUnsafeMutableBytes { raw -> Bool in
            sysctl(&mib, UInt32(mib.count), raw.baseAddress, &size, nil, 0) == 0
        }
        guard listed, size > 0 else { return false }

        let own = getpid()
        let count = min(size / stride, processes.count)
        for index in 0..<count {
            var info = processes[index]
            if info.kp_proc.p_pid == own || info.kp_proc.p_pid == 0 { continue }
            let name = withUnsafeBytes(of: &info.kp_proc.p_comm) { raw -> String in
                let bytes = raw.prefix { $0 != 0 }
                return String(decoding: bytes, as: UTF8.self)
            }
            if name.lowercased().contains("minecraft") { return true }
        }
        return false
    }

    // Finds Minecraft's data container by its metadata plist. The container
    // UUID changes when the app is installed again, so the app looks it up
    // on each import.
    private static func minecraftContainer() throws -> URL {
        let fm = FileManager.default
        let root = URL(fileURLWithPath: "/private/var/mobile/Containers/Data/Application", isDirectory: true)
        let folders: [URL]
        do {
            folders = try fm.contentsOfDirectory(at: root, includingPropertiesForKeys: nil, options: [])
        } catch {
            print("SakuraMinecraftImport: cannot list app containers: \(error.localizedDescription)")
            throw Failure.noAccess
        }

        for folder in folders {
            let meta = folder.appendingPathComponent(".com.apple.mobile_container_manager.metadata.plist")
            guard let plist = NSDictionary(contentsOf: meta) as? [String: Any],
                  let identifier = plist["MCMMetadataIdentifier"] as? String else { continue }
            if identifier == bundleIdentifier {
                return folder
            }
        }
        throw Failure.noMinecraft
    }

    private static func gameFolder(in container: URL) -> URL? {
        let fm = FileManager.default
        let candidates = [
            "Documents/games/com.mojang",
            "Library/Application Support/minecraft/games/com.mojang",
            "Library/Application Support/games/com.mojang",
            "Documents/minecraft/games/com.mojang",
        ]
        for path in candidates {
            let url = container.appendingPathComponent(path, isDirectory: true)
            if fm.fileExists(atPath: url.path) { return url }
        }

        // This folder moved in older game versions. Look for a games/com.mojang
        // folder, but skip the large world and cache folders.
        guard let walker = fm.enumerator(
            at: container,
            includingPropertiesForKeys: [.isDirectoryKey],
            options: [.skipsHiddenFiles],
            errorHandler: { _, _ in true }
        ) else { return nil }

        for case let url as URL in walker {
            let name = url.lastPathComponent
            if name == "minecraftWorlds" || name == "Caches" || name == "tmp" {
                walker.skipDescendants()
                continue
            }
            if name == "com.mojang", url.deletingLastPathComponent().lastPathComponent == "games" {
                return url
            }
        }
        return nil
    }

    private static func removeExistingCopy(of uuid: String, in targetRoot: URL) {
        let fm = FileManager.default
        guard let children = try? fm.contentsOfDirectory(
            at: targetRoot,
            includingPropertiesForKeys: [.isDirectoryKey],
            options: [.skipsHiddenFiles]
        ) else { return }

        for child in children {
            let manifestURL = child.appendingPathComponent("manifest.json")
            guard let data = try? Data(contentsOf: manifestURL),
                  let parsed = try? JSONSerialization.jsonObject(with: data),
                  let json = parsed as? [String: Any],
                  let header = json["header"] as? [String: Any],
                  let existing = header["uuid"] as? String,
                  existing.lowercased() == uuid.lowercased() else { continue }
            try? fm.removeItem(at: child)
        }
    }

    private static func singleNestedManifest(
        in entries: [ZipArchive.Entry]
    ) -> (entry: ZipArchive.Entry, prefix: String)? {
        let nested = entries.filter { entry in
            let parts = entry.path.split(separator: "/")
            return parts.count == 2 && parts[1] == "manifest.json"
        }
        guard nested.count == 1 else { return nil }
        let top = String(nested[0].path.split(separator: "/")[0])
        let prefix = top + "/"
        guard entries.allSatisfy({ $0.path.hasPrefix(prefix) }) else { return nil }
        return (nested[0], prefix)
    }

    private static func cleanName(_ name: String, fallback: String) -> String {
        var bad = CharacterSet(charactersIn: "/\\:*?\"<>|")
        bad.formUnion(.controlCharacters)
        var cleaned = name.components(separatedBy: bad).joined(separator: "-")
        cleaned = cleaned.trimmingCharacters(in: .whitespacesAndNewlines)
        if cleaned.isEmpty || cleaned.hasPrefix(".") {
            cleaned = fallback
        }
        if cleaned.count > 64 {
            cleaned = String(cleaned.prefix(64))
        }
        return cleaned
    }
}

// Just enough of a ZIP reader for a .mcpack: the central directory, and stored
// or deflated files. A .mcpack is a ZIP file with a different name.
private struct ZipArchive {
    struct Entry {
        let path: String
        let method: Int
        let compressedSize: Int
        let size: Int
        let localOffset: Int
    }

    enum ParseError: Error {
        case damaged
    }

    let data: Data

    init(data: Data) {
        self.data = data
    }

    // Reads the central directory, which lists every file in the archive.
    func entries() throws -> [Entry] {
        let end = try endOfCentralDirectory()
        let count = ZipArchive.u16(data, end + 10)
        let offset = ZipArchive.u32(data, end + 16)
        guard count != 0xFFFF, offset != 0xFFFF_FFFF else { throw ParseError.damaged }

        let base = data.startIndex
        var cursor = offset
        var list: [Entry] = []
        list.reserveCapacity(count)

        for _ in 0..<count {
            guard cursor >= 0, cursor + 46 <= data.count,
                  ZipArchive.u32(data, cursor) == 0x0201_4B50 else { throw ParseError.damaged }

            let flags = ZipArchive.u16(data, cursor + 8)
            let method = ZipArchive.u16(data, cursor + 10)
            let compressed = ZipArchive.u32(data, cursor + 20)
            let size = ZipArchive.u32(data, cursor + 24)
            let nameLength = ZipArchive.u16(data, cursor + 28)
            let extraLength = ZipArchive.u16(data, cursor + 30)
            let commentLength = ZipArchive.u16(data, cursor + 32)
            let local = ZipArchive.u32(data, cursor + 42)

            // Encrypted files and ZIP64 archives are not supported. The caller
            // then opens the share sheet.
            guard flags & 0x1 == 0 else { throw ParseError.damaged }
            guard compressed != 0xFFFF_FFFF, size != 0xFFFF_FFFF, local != 0xFFFF_FFFF else {
                throw ParseError.damaged
            }

            let nameStart = cursor + 46
            let nameEnd = nameStart + nameLength
            guard nameEnd <= data.count else { throw ParseError.damaged }
            let nameData = data.subdata(in: (base + nameStart)..<(base + nameEnd))
            let rawName = String(data: nameData, encoding: .utf8)
                ?? String(data: nameData, encoding: .isoLatin1)
                ?? ""

            if !rawName.hasSuffix("/"), let path = ZipArchive.cleanPath(rawName) {
                list.append(Entry(
                    path: path,
                    method: method,
                    compressedSize: compressed,
                    size: size,
                    localOffset: local
                ))
            }
            cursor = nameEnd + extraLength + commentLength
        }
        return list
    }

    // Returns the unpacked bytes of one file.
    func content(of entry: Entry) throws -> Data {
        guard entry.compressedSize >= 0, entry.size >= 0 else { throw ParseError.damaged }
        let local = entry.localOffset
        guard local + 30 <= data.count,
              ZipArchive.u32(data, local) == 0x0403_4B50 else { throw ParseError.damaged }

        let nameLength = ZipArchive.u16(data, local + 26)
        let extraLength = ZipArchive.u16(data, local + 28)
        let start = local + 30 + nameLength + extraLength
        guard start >= 0, start + entry.compressedSize <= data.count else { throw ParseError.damaged }

        let base = data.startIndex
        let packed = data[(base + start)..<(base + start + entry.compressedSize)]

        switch entry.method {
        case 0:
            guard entry.compressedSize == entry.size else { throw ParseError.damaged }
            return Data(packed)
        case 8:
            guard entry.size > 0 else { return Data() }
            guard entry.compressedSize > 0 else { throw ParseError.damaged }
            var out = [UInt8](repeating: 0, count: entry.size)
            let written = packed.withUnsafeBytes { source -> Int in
                out.withUnsafeMutableBytes { target -> Int in
                    guard let sourcePointer = source.bindMemory(to: UInt8.self).baseAddress,
                          let targetPointer = target.bindMemory(to: UInt8.self).baseAddress else {
                        return 0
                    }
                    // COMPRESSION_ZLIB is raw DEFLATE, the same bytes a ZIP
                    // entry holds.
                    return compression_decode_buffer(
                        targetPointer,
                        entry.size,
                        sourcePointer,
                        entry.compressedSize,
                        nil,
                        COMPRESSION_ZLIB
                    )
                }
            }
            guard written == entry.size else { throw ParseError.damaged }
            return Data(out)
        default:
            throw ParseError.damaged
        }
    }

    private func endOfCentralDirectory() throws -> Int {
        guard data.count >= 22 else { throw ParseError.damaged }
        let minimum = max(0, data.count - 22 - 65535)
        var offset = data.count - 22
        while offset >= minimum {
            if ZipArchive.u32(data, offset) == 0x0605_4B50 {
                let commentLength = ZipArchive.u16(data, offset + 20)
                if offset + 22 + commentLength == data.count {
                    return offset
                }
            }
            offset -= 1
        }
        throw ParseError.damaged
    }

    // Drops empty parts and rejects paths that leave the pack folder.
    private static func cleanPath(_ raw: String) -> String? {
        let name = raw.replacingOccurrences(of: "\\", with: "/")
        guard !name.hasPrefix("/") else { return nil }
        var parts: [String] = []
        for part in name.split(separator: "/", omittingEmptySubsequences: false) {
            if part.isEmpty || part == "." { continue }
            if part == ".." { return nil }
            parts.append(String(part))
        }
        return parts.isEmpty ? nil : parts.joined(separator: "/")
    }

    private static func u16(_ data: Data, _ offset: Int) -> Int {
        let index = data.startIndex + offset
        guard index >= data.startIndex, index + 1 < data.endIndex else { return 0 }
        return Int(data[index]) | (Int(data[index + 1]) << 8)
    }

    private static func u32(_ data: Data, _ offset: Int) -> Int {
        let index = data.startIndex + offset
        guard index >= data.startIndex, index + 3 < data.endIndex else { return 0 }
        return Int(data[index])
            | (Int(data[index + 1]) << 8)
            | (Int(data[index + 2]) << 16)
            | (Int(data[index + 3]) << 24)
    }
}
