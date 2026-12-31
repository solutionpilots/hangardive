// swift-tools-version:6.0
import PackageDescription
let package = Package(
    name: "hangardive", platforms: [.macOS(.v15)],
    targets: [
        .executableTarget(name: "hangardive-vm", path: "Sources/hangardive-vm", swiftSettings: [.swiftLanguageMode(.v5)]),
        // macOS shows this name in the Touch ID dialog.
        .executableTarget(name: "HangarDive", path: "Sources/presence", swiftSettings: [.swiftLanguageMode(.v5)]),
        .executableTarget(name: "hangardive-remote", path: "Sources/remote", swiftSettings: [.swiftLanguageMode(.v5)], linkerSettings: [.linkedLibrary("z")]),
        .executableTarget(name: "hangardive-read", path: "Sources/read", swiftSettings: [.swiftLanguageMode(.v5)]),
        .executableTarget(name: "hangardive-voice", path: "Sources/voice", swiftSettings: [.swiftLanguageMode(.v5)]),
    ]
)
