// swift-tools-version:5.9
import PackageDescription

let package = Package(
    name: "ClaudeView",
    platforms: [.macOS(.v12)],
    targets: [
        .executableTarget(
            name: "ClaudeView",
            path: "Sources/ClaudeView"
        )
    ]
)
