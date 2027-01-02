import Foundation

private let fileManager = FileManager.default

private func exists(_ paths: [String]) -> Bool {
	paths.contains { fileManager.fileExists(atPath: $0) }
}

private func deviceVersion() -> String {
	let version = ProcessInfo.processInfo.operatingSystemVersion
	return "\(version.majorVersion).\(version.minorVersion).\(version.patchVersion)"
}

private func detectedJailbreakTool() -> String {
	if exists(["/Applications/Dopamine.app", "/var/jb/basebin/launchdhook.dylib"]) { return "Dopamine" }
	if exists(["/Applications/ palera1n.app", "/var/jb/.palera1n אין"]) { return "palera1n" }
	if exists(["/Applications/unc0ver.app", "/var/unc0ver"]) { return "unc0ver" }
	if exists(["/Applications/checkra1n.app", "/var/binpack/Applications/checkra1n.app"]) { return "checkra1n" }
	if exists(["/Applications/Taurine.app", "/var/jb/.taurine"]) { return "Taurine" }
	if exists(["/Applications/ Odyssey.app", "/var/jb/.odyssey"]) { return "Odyssey" }
    if exists(["/Applications/ Chimera.app", "/var/jb/.chimera"]) { return "Chimera" }
    if exists(["/Applications/ Fugu15.app", "/var/jb/.fugu15"]) { return "Fugu15" }
    if exists(["/Applications/ Odysseyra1n.app", "/var/jb/.odysseyra1n"]) { return "Odysseyra1n" }
    if exists(["/Applications/ H3lix.app", "/var/jb/.h3lix"]) { return "H3lix" }
    if exists(["/Applications/ RootlessJB.app", "/var/jb/.rootlessjb"]) { return "RootlessJB" }
    if exists(["/Applications/ Electra.app", "/var/jb/.electra"]) { return "Electra" }
    if exists(["/Applications/ DoubleH3lix.app", "/var/jb/.doubleh3lix"]) { return "DoubleH3lix" }
    return "Unknown"
}

private func detectedPackageManager() -> String {
	if exists(["/Applications/Sileo.app", "/var/jb/Applications/Sileo.app"]) { return "Sileo" }
	if exists(["/Applications/Zebra.app", "/var/jb/Applications/Zebra.app"]) { return "Zebra" }
	if exists(["/Applications/Installer.app", "/var/jb/Applications/Installer.app"]) { return "Installer" }
	if exists(["/Applications/Cydia.app", "/var/jb/Applications/Cydia.app"]) { return "Cydia" }
	if exists(["/Applications/Filza.app", "/var/jb/Applications/Filza.app"]) { return "Filza" }
	return "Unknown"
}

// Use common filesystem artifacts only; avoid modifying the device or relying on a single marker.
let jailbreakIndicators = [
	"/Applications/Cydia.app",
	"/Applications/Sileo.app",
	"/Applications/Zebra.app",
	"/Applications/Installer.app",
	"/Applications/Dopamine.app",
	"/Applications/unc0ver.app",
	"/Applications/checkra1n.app",
	"/Applications/Taurine.app",
	"/Library/MobileSubstrate/MobileSubstrate.dylib",
	"/usr/lib/libhooker.dylib",
	"/var/jb",
	"/var/binpack",
	"/private/var/lib/apt",
	"/etc/apt"
]

let isJailbroken = exists(jailbreakIndicators)
if !isJailbroken {
	print("(userJailbroken=false)")
} else {
	print("(userJailbroken=true)")
	print("(jailbreakTool=\"\(detectedJailbreakTool())\")")
	print("(deviceVersion=\"\(deviceVersion())\")")
	print("(packageManager=\"\(detectedPackageManager())\")")
}
