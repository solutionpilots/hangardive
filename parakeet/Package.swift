// swift-tools-version: 6.0
// Speech recognition with Parakeet on this Mac. A package of its own: it needs the source of FluidAudio, which scripts/build-parakeet.sh
// fetches, so that building the rest of HangarDive never needs the network.
import PackageDescription

let package = Package(
  name: "hangardive-parakeet",
  platforms: [.macOS(.v15)],
  dependencies: [.package(path: "../.build/fluidaudio/FluidAudio")],
  targets: [.executableTarget(name: "hangardive-parakeet", dependencies: [.product(name: "FluidAudio", package: "FluidAudio")], path: "Sources", swiftSettings: [.swiftLanguageMode(.v5)])]
)
