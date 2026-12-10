// Empty on purpose. SceneDelegate.swift puts CAPBridgeViewController in the
// window directly, so no SwiftUI wrapper is needed. Keeping SwiftUI out of the
// build stops the binary from linking SwiftUICore, which iOS 16 does not have.
// The file stays so the Xcode project keeps its file list.
