import Foundation

public struct StayFocusedConfigurationPatch: Codable, Equatable, Sendable {
    public var blockingEnabled: Bool?
    public var blockedSites: [String]?
    public var blockedCategories: [String]?
    public var cooldownSeconds: Int?
    public var pauseSeconds: Int?
    public var upstreamDNSServers: [String]?

    public init(
        blockingEnabled: Bool? = nil,
        blockedSites: [String]? = nil,
        blockedCategories: [String]? = nil,
        cooldownSeconds: Int? = nil,
        pauseSeconds: Int? = nil,
        upstreamDNSServers: [String]? = nil
    ) {
        self.blockingEnabled = blockingEnabled
        self.blockedSites = blockedSites
        self.blockedCategories = blockedCategories
        self.cooldownSeconds = cooldownSeconds
        self.pauseSeconds = pauseSeconds
        self.upstreamDNSServers = upstreamDNSServers
    }

    public var isEmpty: Bool {
        blockingEnabled == nil
            && blockedSites == nil
            && blockedCategories == nil
            && cooldownSeconds == nil
            && pauseSeconds == nil
            && upstreamDNSServers == nil
    }

    public func applying(
        to configuration: StayFocusedConfiguration
    ) throws -> StayFocusedConfiguration {
        var result = configuration
        if let blockingEnabled {
            result.blockingEnabled = blockingEnabled
        }
        if let blockedSites {
            result.blockedSites = blockedSites
        }
        if let blockedCategories {
            result.blockedCategories = blockedCategories
        }
        if let cooldownSeconds {
            result.cooldownSeconds = cooldownSeconds
        }
        if let pauseSeconds {
            result.pauseSeconds = pauseSeconds
        }
        if let upstreamDNSServers {
            result.upstreamDNSServers = upstreamDNSServers
        }
        return try result.canonicalized()
    }

    public static func difference(
        from baseline: StayFocusedConfiguration,
        to edited: StayFocusedConfiguration
    ) -> StayFocusedConfigurationPatch {
        StayFocusedConfigurationPatch(
            blockingEnabled: edited.blockingEnabled == baseline.blockingEnabled
                ? nil : edited.blockingEnabled,
            blockedSites: edited.blockedSites == baseline.blockedSites
                ? nil : edited.blockedSites,
            blockedCategories: edited.blockedCategories == baseline.blockedCategories
                ? nil : edited.blockedCategories,
            cooldownSeconds: edited.cooldownSeconds == baseline.cooldownSeconds
                ? nil : edited.cooldownSeconds,
            pauseSeconds: edited.pauseSeconds == baseline.pauseSeconds
                ? nil : edited.pauseSeconds,
            upstreamDNSServers: edited.upstreamDNSServers == baseline.upstreamDNSServers
                ? nil : edited.upstreamDNSServers
        )
    }
}
