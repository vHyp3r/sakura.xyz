import Foundation

struct DeviceInfo {
	let iosMajorVersion: Int
	let architecture: String

	static func detect() throws -> DeviceInfo {
		let version = ProcessInfo.processInfo.operatingSystemVersion
		guard version.majorVersion >= 9 else {
			throw SetupError.unsupportedVersion(version.majorVersion)
		}

		var system = utsname()
		guard uname(&system) == 0 else { throw SetupError.detectionFailed }
		let architecture = withUnsafePointer(to: &system.machine) {
			$0.withMemoryRebound(to: CChar.self, capacity: MemoryLayout.size(ofValue: system.machine)) {
				String(cString: $0)
			}
		}

		let supportedArchitectures = ["arm64", "arm64e", "armv7", "armv7s", "x86_64", "i386"]
		guard supportedArchitectures.contains(architecture) else {
			throw SetupError.unsupportedArchitecture(architecture)
		}

		return DeviceInfo(iosMajorVersion: version.majorVersion, architecture: architecture)
	}
}

enum SetupError: Error, CustomStringConvertible {
	case unsupportedVersion(Int)
	case unsupportedArchitecture(String)
	case detectionFailed
	case packageManagerMissing

	var description: String {
		switch self {
		case .unsupportedVersion(let version): return "iOS 9 or later is required (detected iOS \(version))."
		case .unsupportedArchitecture(let architecture): return "Unsupported device architecture: \(architecture)."
		case .detectionFailed: return "Could not detect the device architecture."
		case .packageManagerMissing: return "No supported package manager (apt-get or apt) was found."
		}
	}
}

private func run(_ executable: String, _ arguments: [String]) throws {
	let process = Process()
	process.executableURL = URL(fileURLWithPath: executable)
	process.arguments = arguments
	try process.run()
	process.waitUntilExit()
	guard process.terminationStatus == 0 else {
		throw NSError(domain: "SystemUtils", code: Int(process.terminationStatus),
					  userInfo: [NSLocalizedDescriptionKey: "Command failed: \(executable) \(arguments.joined(separator: " "))"])
	}
}

func checkDeviceAndInstallDependencies() throws {
	let device = try DeviceInfo.detect()
	print("Detected iOS \(device.iosMajorVersion), architecture \(device.architecture).")

	// apt resolves the correct package builds for the detected device architecture.
	let manager = ["/usr/bin/apt-get", "/usr/bin/apt"].first {
		FileManager.default.isExecutableFile(atPath: $0)
	}
	guard let manager else { throw SetupError.packageManagerMissing }

	try run(manager, ["update"])
	try run(manager, ["install", "-y", "ca-certificates", "curl", "git"])
}

do {
	try checkDeviceAndInstallDependencies()
} catch {
	fputs("System setup failed: \(error)\n", stderr)
	exit(EXIT_FAILURE)
}
