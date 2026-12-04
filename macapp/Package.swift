// swift-tools-version:5.9
import PackageDescription

let package = Package(
    name: "ClaudePerfectUI",
    platforms: [.macOS(.v12)],
    targets: [
        .executableTarget(
            name: "ClaudePerfectUI",
            path: "Sources/ClaudeView"
        )
    ]
)
