import Foundation

public enum PlatformConstants {
    public static let appBundleIdentifier = "com.f3rqd5h37a.stayfocused"
    public static let dnsProxyBundleIdentifier = "com.f3rqd5h37a.stayfocused.dns-proxy"
    public static let appGroupIdentifier = "F3RQD5H37A.com.stayfocused.shared"
    public static let nativeMessagingHostName = "com.stayfocused.bridge"
    public static let chromeExtensionIdentifier = "koihkdibnjfhgjdenpbmpbfjejfmedhk"

    public static let mirroredConfigurationFilename = "config.json"
    public static let runtimeStateFilename = "runtime.json"

    public static func sharedContainerURL(
        fileManager: FileManager = .default
    ) throws -> URL {
        guard let containerURL = fileManager.containerURL(
            forSecurityApplicationGroupIdentifier: appGroupIdentifier
        ) else {
            throw PlatformError.missingAppGroupContainer(appGroupIdentifier)
        }
        return containerURL
    }
}

public enum PlatformError: Error, LocalizedError, Sendable {
    case missingAppGroupContainer(String)

    public var errorDescription: String? {
        switch self {
        case .missingAppGroupContainer(let identifier):
            "The shared container \(identifier) is unavailable. Check the App Group entitlement."
        }
    }
}
