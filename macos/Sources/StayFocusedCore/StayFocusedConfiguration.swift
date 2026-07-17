import Foundation
import Darwin

public struct StayFocusedConfiguration: Codable, Equatable, Sendable {
    public static let currentVersion = GeneratedPolicyContract.version
    public static let maximumBlockedSiteCount = GeneratedPolicyContract.maximumBlockedSiteCount
    public static let supportedCategoryIDs = GeneratedPolicyContract.supportedCategoryIDs

    public static let `default` = StayFocusedConfiguration(
        version: GeneratedPolicyContract.version,
        blockingEnabled: GeneratedPolicyContract.defaultBlockingEnabled,
        blockedSites: GeneratedPolicyContract.defaultBlockedSites,
        blockedCategories: GeneratedPolicyContract.defaultBlockedCategories,
        cooldownSeconds: GeneratedPolicyContract.defaultCooldownSeconds,
        pauseSeconds: GeneratedPolicyContract.defaultPauseSeconds,
        upstreamDNSServers: GeneratedPolicyContract.defaultUpstreamDNSServers
    )

    public var version: Int
    public var blockingEnabled: Bool
    public var blockedSites: [String]
    public var blockedCategories: [String]
    public var cooldownSeconds: Int
    public var pauseSeconds: Int
    public var upstreamDNSServers: [String]

    public init(
        version: Int = GeneratedPolicyContract.version,
        blockingEnabled: Bool = GeneratedPolicyContract.defaultBlockingEnabled,
        blockedSites: [String] = GeneratedPolicyContract.defaultBlockedSites,
        blockedCategories: [String] = GeneratedPolicyContract.defaultBlockedCategories,
        cooldownSeconds: Int = GeneratedPolicyContract.defaultCooldownSeconds,
        pauseSeconds: Int = GeneratedPolicyContract.defaultPauseSeconds,
        upstreamDNSServers: [String] = GeneratedPolicyContract.defaultUpstreamDNSServers
    ) {
        self.version = version
        self.blockingEnabled = blockingEnabled
        self.blockedSites = blockedSites
        self.blockedCategories = blockedCategories
        self.cooldownSeconds = cooldownSeconds
        self.pauseSeconds = pauseSeconds
        self.upstreamDNSServers = upstreamDNSServers
    }

    public func canonicalized() throws -> StayFocusedConfiguration {
        guard version == Self.currentVersion else {
            throw ConfigurationError.invalidVersion(version)
        }
        guard blockedSites.count <= Self.maximumBlockedSiteCount else {
            throw ConfigurationError.tooManyBlockedSites(blockedSites.count)
        }
        guard (GeneratedPolicyContract.minimumDurationSeconds
            ... GeneratedPolicyContract.maximumDurationSeconds).contains(cooldownSeconds)
        else {
            throw ConfigurationError.invalidCooldown(cooldownSeconds)
        }
        guard (GeneratedPolicyContract.minimumDurationSeconds
            ... GeneratedPolicyContract.maximumDurationSeconds).contains(pauseSeconds)
        else {
            throw ConfigurationError.invalidPauseDuration(pauseSeconds)
        }

        let sites = try Set(blockedSites.map(DomainNormalizer.normalize)).sorted()
        let categories = Set(
            blockedCategories
                .map { $0.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() }
                .filter { !$0.isEmpty }
        )
        if let unsupportedCategory = categories.subtracting(Self.supportedCategoryIDs).sorted().first {
            throw ConfigurationError.unsupportedCategory(unsupportedCategory)
        }
        let upstreamServers = Self.uniqued(
            upstreamDNSServers
                .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
                .filter { !$0.isEmpty }
        )

        guard !upstreamServers.isEmpty else {
            throw ConfigurationError.missingUpstreamDNSServer
        }
        guard upstreamServers.count <= GeneratedPolicyContract.maximumUpstreamDNSServerCount else {
            throw ConfigurationError.tooManyUpstreamDNSServers(upstreamServers.count)
        }
        if let invalidServer = upstreamServers.first(where: { !Self.isIPAddress($0) }) {
            throw ConfigurationError.invalidUpstreamDNSServer(invalidServer)
        }

        return StayFocusedConfiguration(
            version: version,
            blockingEnabled: blockingEnabled,
            blockedSites: sites,
            blockedCategories: categories.sorted(),
            cooldownSeconds: cooldownSeconds,
            pauseSeconds: pauseSeconds,
            upstreamDNSServers: upstreamServers
        )
    }

    private static func isIPAddress(_ value: String) -> Bool {
        var ipv4Address = in_addr()
        if value.withCString({ inet_pton(AF_INET, $0, &ipv4Address) }) == 1 {
            return true
        }
        var ipv6Address = in6_addr()
        return value.withCString({ inet_pton(AF_INET6, $0, &ipv6Address) }) == 1
    }

    private static func uniqued(_ values: [String]) -> [String] {
        var seen = Set<String>()
        return values.filter { seen.insert($0).inserted }
    }

    private enum CodingKeys: String, CodingKey {
        case version
        case blockingEnabled
        case blockedSites
        case blockedCategories
        case cooldownSeconds
        case pauseSeconds
        case upstreamDNSServers
    }

    public init(from decoder: Decoder) throws {
        let values = try decoder.container(keyedBy: CodingKeys.self)
        let defaults = Self.default
        version = try values.decodeIfPresent(Int.self, forKey: .version) ?? defaults.version
        blockingEnabled = try values.decodeIfPresent(Bool.self, forKey: .blockingEnabled)
            ?? defaults.blockingEnabled
        blockedSites = try values.decodeIfPresent([String].self, forKey: .blockedSites)
            ?? defaults.blockedSites
        blockedCategories = try values.decodeIfPresent([String].self, forKey: .blockedCategories)
            ?? defaults.blockedCategories
        cooldownSeconds = try values.decodeIfPresent(Int.self, forKey: .cooldownSeconds)
            ?? defaults.cooldownSeconds
        pauseSeconds = try values.decodeIfPresent(Int.self, forKey: .pauseSeconds)
            ?? defaults.pauseSeconds
        upstreamDNSServers = try values.decodeIfPresent([String].self, forKey: .upstreamDNSServers)
            ?? defaults.upstreamDNSServers
        guard version == Self.currentVersion else {
            throw DecodingError.dataCorruptedError(
                forKey: .version,
                in: values,
                debugDescription: "Unsupported configuration version \(version)."
            )
        }
    }
}

public enum ConfigurationError: Error, Equatable, LocalizedError, Sendable {
    case invalidVersion(Int)
    case tooManyBlockedSites(Int)
    case invalidCooldown(Int)
    case invalidPauseDuration(Int)
    case unsupportedCategory(String)
    case missingUpstreamDNSServer
    case tooManyUpstreamDNSServers(Int)
    case invalidUpstreamDNSServer(String)

    public var errorDescription: String? {
        switch self {
        case .invalidVersion(let version):
            "Unsupported configuration version \(version); expected \(StayFocusedConfiguration.currentVersion)."
        case .tooManyBlockedSites(let count):
            "At most \(StayFocusedConfiguration.maximumBlockedSiteCount) blocked sites are allowed; received \(count)."
        case .invalidCooldown(let seconds):
            "Cooldown must be between \(GeneratedPolicyContract.minimumDurationSeconds) and \(GeneratedPolicyContract.maximumDurationSeconds) seconds; received \(seconds)."
        case .invalidPauseDuration(let seconds):
            "Pause duration must be between \(GeneratedPolicyContract.minimumDurationSeconds) and \(GeneratedPolicyContract.maximumDurationSeconds) seconds; received \(seconds)."
        case .unsupportedCategory(let categoryID):
            "Unsupported blocked category: \(categoryID)"
        case .missingUpstreamDNSServer:
            "At least one upstream DNS server is required."
        case .tooManyUpstreamDNSServers(let count):
            "At most \(GeneratedPolicyContract.maximumUpstreamDNSServerCount) upstream DNS servers are allowed; received \(count)."
        case .invalidUpstreamDNSServer(let server):
            "Upstream DNS server must be an IPv4 or IPv6 address literal: \(server)"
        }
    }
}
