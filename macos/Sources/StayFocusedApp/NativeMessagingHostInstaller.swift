import Foundation
import OSLog
import StayFocusedPlatform

enum NativeMessagingHostInstaller {
    private static let logger = Logger(
        subsystem: PlatformConstants.appBundleIdentifier,
        category: "native-messaging"
    )

    static func install() {
        do {
            let fileManager = FileManager.default
            let hostDirectoryURL = fileManager.homeDirectoryForCurrentUser
                .appendingPathComponent("Library/Application Support/Google/Chrome", isDirectory: true)
                .appendingPathComponent("NativeMessagingHosts", isDirectory: true)
            try fileManager.createDirectory(
                at: hostDirectoryURL,
                withIntermediateDirectories: true,
                attributes: [.posixPermissions: 0o700]
            )

            let bridgeURL = Bundle.main.bundleURL
                .appendingPathComponent("Contents/Helpers", isDirectory: true)
                .appendingPathComponent("StayFocusedNativeBridge", isDirectory: false)
            guard fileManager.isExecutableFile(atPath: bridgeURL.path) else {
                throw InstallerError.missingBridge(bridgeURL.path)
            }

            let manifest: [String: Any] = [
                "name": PlatformConstants.nativeMessagingHostName,
                "description": "Stay Focused configuration bridge",
                "path": bridgeURL.path,
                "type": "stdio",
                "allowed_origins": [
                    "chrome-extension://\(PlatformConstants.chromeExtensionIdentifier)/",
                ],
            ]
            var data = try JSONSerialization.data(
                withJSONObject: manifest,
                options: [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]
            )
            data.append(0x0a)
            let manifestURL = hostDirectoryURL
                .appendingPathComponent(PlatformConstants.nativeMessagingHostName)
                .appendingPathExtension("json")
            try data.write(to: manifestURL, options: .atomic)
            try fileManager.setAttributes(
                [.posixPermissions: 0o600],
                ofItemAtPath: manifestURL.path
            )
            logger.notice("Installed Chrome native-messaging manifest at \(manifestURL.path, privacy: .public)")
        } catch {
            logger.error("Could not install Chrome native-messaging manifest: \(error.localizedDescription, privacy: .public)")
        }
    }
}

private enum InstallerError: Error, LocalizedError {
    case missingBridge(String)

    var errorDescription: String? {
        switch self {
        case .missingBridge(let path):
            "The native messaging bridge is missing or not executable at \(path)."
        }
    }
}
