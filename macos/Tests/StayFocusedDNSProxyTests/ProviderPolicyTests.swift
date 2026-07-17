import Foundation
import Testing
@testable import StayFocusedCore
@testable import StayFocusedDNSProxy
@testable import StayFocusedPlatform

@Suite
struct ProviderPolicyTests {
    @Test
    func policyBlocksCustomAndCategoryDomainsAndForwardsAllowedQueries() throws {
        let rootURL = try temporaryDirectory()
        defer { try? FileManager.default.removeItem(at: rootURL) }

        let configurationStore = ConfigurationStore(
            fileURL: rootURL.appendingPathComponent("config.json")
        )
        try configurationStore.save(
            StayFocusedConfiguration(
                blockedSites: ["linkedin.com"],
                blockedCategories: ["social-networks"],
                upstreamDNSServers: ["9.9.9.9"]
            )
        )
        let categoryURL = rootURL.appendingPathComponent("categories", isDirectory: true)
        try FileManager.default.createDirectory(
            at: categoryURL,
            withIntermediateDirectories: true
        )
        try Data("x.com\n".utf8).write(
            to: categoryURL.appendingPathComponent("social-networks.txt")
        )
        let runtimeStore = RuntimeStateStore(
            fileURL: rootURL.appendingPathComponent("runtime.json")
        )
        let policy = ProviderPolicy(
            configurationStore: configurationStore,
            runtimeStateStore: runtimeStore,
            categoryDirectoryURL: categoryURL
        )

        try expectBlocked(policy.decision(for: query(name: "www.linkedin.com")))
        try expectBlocked(policy.decision(for: query(name: "api.x.com")))
        switch policy.decision(for: query(name: "example.com")) {
        case .forward(let upstreamServers):
            #expect(upstreamServers == ["9.9.9.9"])
        case .block:
            Issue.record("An allowed domain was blocked.")
        }
    }

    @Test
    func activePauseBypassesBlocking() throws {
        let rootURL = try temporaryDirectory()
        defer { try? FileManager.default.removeItem(at: rootURL) }
        let configurationStore = ConfigurationStore(
            fileURL: rootURL.appendingPathComponent("config.json")
        )
        try configurationStore.save(
            StayFocusedConfiguration(
                blockedSites: ["x.com"],
                upstreamDNSServers: ["1.1.1.1"]
            )
        )
        let runtimeStore = RuntimeStateStore(
            fileURL: rootURL.appendingPathComponent("runtime.json")
        )
        try runtimeStore.pause(until: Date().addingTimeInterval(60))
        let policy = ProviderPolicy(
            configurationStore: configurationStore,
            runtimeStateStore: runtimeStore,
            categoryDirectoryURL: nil
        )

        switch policy.decision(for: query(name: "x.com")) {
        case .forward(let upstreamServers):
            #expect(upstreamServers == ["1.1.1.1"])
        case .block:
            Issue.record("An active pause did not bypass blocking.")
        }
    }

    @Test
    func invalidReloadRetainsLastValidBlockingPolicy() throws {
        let rootURL = try temporaryDirectory()
        defer { try? FileManager.default.removeItem(at: rootURL) }
        let configurationStore = ConfigurationStore(
            fileURL: rootURL.appendingPathComponent("config.json")
        )
        try configurationStore.save(
            StayFocusedConfiguration(
                blockedSites: ["x.com"],
                upstreamDNSServers: ["9.9.9.9"]
            )
        )
        let policy = ProviderPolicy(
            configurationStore: configurationStore,
            runtimeStateStore: RuntimeStateStore(
                fileURL: rootURL.appendingPathComponent("runtime.json")
            ),
            categoryDirectoryURL: nil
        )

        try policy.validate()
        try Data("{ invalid".utf8).write(to: configurationStore.fileURL, options: .atomic)

        try expectBlocked(policy.decision(for: query(name: "x.com")))
        switch policy.decision(for: query(name: "example.com")) {
        case .forward(let upstreamServers):
            #expect(upstreamServers == ["9.9.9.9"])
        case .block:
            Issue.record("The last valid policy should continue forwarding allowed domains.")
        }
    }

    @Test
    func malformedDNSQueryReturnsFormatError() throws {
        let rootURL = try temporaryDirectory()
        defer { try? FileManager.default.removeItem(at: rootURL) }
        let configurationStore = ConfigurationStore(
            fileURL: rootURL.appendingPathComponent("config.json")
        )
        try configurationStore.save(.default)
        let policy = ProviderPolicy(
            configurationStore: configurationStore,
            runtimeStateStore: RuntimeStateStore(
                fileURL: rootURL.appendingPathComponent("runtime.json")
            ),
            categoryDirectoryURL: nil
        )
        try policy.validate()

        switch policy.decision(for: Data([0x12, 0x34, 0x01, 0x00])) {
        case .block(let response):
            let bytes = [UInt8](response)
            #expect(bytes.count == 12)
            #expect(bytes[3] & 0x0f == 1)
        case .forward:
            Issue.record("Malformed DNS must not fail open to an upstream resolver.")
        }
    }

    @Test
    func enabledCategoryWithoutPackagedListsDoesNotSilentlyAllow() throws {
        let rootURL = try temporaryDirectory()
        defer { try? FileManager.default.removeItem(at: rootURL) }
        let configurationStore = ConfigurationStore(
            fileURL: rootURL.appendingPathComponent("config.json")
        )
        try configurationStore.save(
            StayFocusedConfiguration(blockedCategories: ["social-networks"])
        )
        let policy = ProviderPolicy(
            configurationStore: configurationStore,
            runtimeStateStore: RuntimeStateStore(
                fileURL: rootURL.appendingPathComponent("runtime.json")
            ),
            categoryDirectoryURL: nil
        )

        do {
            try policy.validate()
            Issue.record("Expected missing category resources to reject provider startup.")
        } catch {
            #expect(error as? ProviderPolicyError == .missingCategoryResources)
        }
    }

    @Test
    func missingConfigurationFailsClosedAndRecoversWhenMirrorAppears() throws {
        let rootURL = try temporaryDirectory()
        defer { try? FileManager.default.removeItem(at: rootURL) }
        let configurationStore = ConfigurationStore(
            fileURL: rootURL.appendingPathComponent("config.json")
        )
        let policy = ProviderPolicy(
            configurationStore: configurationStore,
            runtimeStateStore: RuntimeStateStore(
                fileURL: rootURL.appendingPathComponent("runtime.json")
            ),
            categoryDirectoryURL: nil
        )

        switch policy.decision(for: query(name: "example.com")) {
        case .block(let response):
            #expect([UInt8](response)[3] & 0x0f == 2)
        case .forward:
            Issue.record("A missing policy mirror must fail closed.")
        }

        try configurationStore.save(
            StayFocusedConfiguration(
                blockedSites: ["linkedin.com"],
                upstreamDNSServers: ["9.9.9.9"]
            )
        )
        try expectBlocked(policy.decision(for: query(name: "www.linkedin.com")))
        switch policy.decision(for: query(name: "example.com")) {
        case .forward(let upstreamServers):
            #expect(upstreamServers == ["9.9.9.9"])
        case .block:
            Issue.record("The policy did not recover after its mirror appeared.")
        }
    }

    @Test
    func snapshotPolicyBlocksWithoutProviderFilesystemAccess() throws {
        let policy = ProviderPolicy(
            configuration: StayFocusedConfiguration(
                blockedSites: ["linkedin.com"],
                upstreamDNSServers: ["9.9.9.9"]
            ),
            runtimeState: RuntimeState(),
            categoryDirectoryURL: nil
        )

        try policy.validate()
        try expectBlocked(policy.decision(for: query(name: "www.linkedin.com")))
        switch policy.decision(for: query(name: "example.com")) {
        case .forward(let upstreamServers):
            #expect(upstreamServers == ["9.9.9.9"])
        case .block:
            Issue.record("The snapshot policy blocked an allowed domain.")
        }
    }

    @Test
    func snapshotPolicyFiltersInspectedHostnamesAndHonorsPause() throws {
        let activePolicy = ProviderPolicy(
            configuration: StayFocusedConfiguration(blockedSites: ["linkedin.com"]),
            runtimeState: RuntimeState(),
            categoryDirectoryURL: nil
        )
        let pausedPolicy = ProviderPolicy(
            configuration: StayFocusedConfiguration(blockedSites: ["linkedin.com"]),
            runtimeState: RuntimeState(
                pauseUntilEpochSeconds: Date().addingTimeInterval(60).timeIntervalSince1970
            ),
            categoryDirectoryURL: nil
        )

        #expect(activePolicy.requiresHostnameInspection())
        #expect(activePolicy.shouldBlock(hostname: "www.linkedin.com"))
        #expect(!activePolicy.shouldBlock(hostname: "example.com"))
        #expect(!pausedPolicy.requiresHostnameInspection())
        #expect(!pausedPolicy.shouldBlock(hostname: "linkedin.com"))
    }

    private func expectBlocked(_ decision: DNSPolicyDecision) throws {
        switch decision {
        case .block(let response):
            let bytes = [UInt8](response)
            #expect(bytes.count >= 12)
            #expect(bytes[3] & 0x0f == 3)
        case .forward:
            Issue.record("A restricted domain was forwarded.")
        }
    }

    private func query(name: String) -> Data {
        var bytes: [UInt8] = [
            0x12, 0x34, 0x01, 0x00,
            0x00, 0x01, 0x00, 0x00,
            0x00, 0x00, 0x00, 0x00,
        ]
        for label in name.split(separator: ".") {
            bytes.append(UInt8(label.utf8.count))
            bytes.append(contentsOf: label.utf8)
        }
        bytes.append(contentsOf: [0x00, 0x00, 0x01, 0x00, 0x01])
        return Data(bytes)
    }

    private func temporaryDirectory() throws -> URL {
        let url = FileManager.default.temporaryDirectory
            .appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(
            at: url,
            withIntermediateDirectories: true
        )
        return url
    }
}
