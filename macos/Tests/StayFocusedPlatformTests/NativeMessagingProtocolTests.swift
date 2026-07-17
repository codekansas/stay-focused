import Foundation
import Testing
@testable import StayFocusedCore
@testable import StayFocusedPlatform

@Suite
struct NativeMessagingProtocolTests {
    @Test
    func initializationIsNonDestructiveAndPatchPreservesOtherFields() throws {
        let stores = try makeStores()
        defer { try? FileManager.default.removeItem(at: stores.rootURL) }
        let service = NativeBridgeService(
            configurationStore: stores.source,
            providerConfigurationStore: stores.mirror,
            runtimeStateStore: stores.runtime
        )
        let initial = StayFocusedConfiguration(
            blockedSites: ["facebook.com"],
            blockedCategories: ["dating"],
            cooldownSeconds: 90
        )

        let initialized = try service.handle(
            NativeBridgeRequest(type: "initializeConfig", config: initial)
        )
        let preserved = try service.handle(
            NativeBridgeRequest(type: "initializeConfig", config: .default)
        )
        let patched = try service.handle(
            NativeBridgeRequest(
                type: "patchConfig",
                patch: StayFocusedConfigurationPatch(blockedSites: ["linkedin.com"])
            )
        )

        let canonicalInitial = try initial.canonicalized()
        #expect(initialized.config == canonicalInitial)
        #expect(preserved.config == initialized.config)
        #expect(patched.config?.blockedSites == ["linkedin.com"])
        #expect(patched.config?.blockedCategories == ["dating"])
        #expect(patched.config?.cooldownSeconds == 90)
        #expect(try stores.source.load() == patched.config)
        #expect(try stores.mirror.load() == patched.config)
    }

    @Test
    func runtimePauseStateIsAuthoritative() throws {
        let stores = try makeStores()
        defer { try? FileManager.default.removeItem(at: stores.rootURL) }
        try stores.source.save(StayFocusedConfiguration(pauseSeconds: 600))
        let now = Date(timeIntervalSince1970: 1_000)
        let service = NativeBridgeService(
            configurationStore: stores.source,
            providerConfigurationStore: stores.mirror,
            runtimeStateStore: stores.runtime,
            now: { now }
        )

        let paused = try service.handle(
            NativeBridgeRequest(type: "setPause", pausedUntil: 1_300)
        )
        let status = try service.handle(NativeBridgeRequest(type: "getStatus"))
        let cleared = try service.handle(NativeBridgeRequest(type: "clearPause"))
        let clearedStatus = try service.handle(NativeBridgeRequest(type: "getStatus"))

        #expect(paused.pausedUntil == 1_300)
        #expect(status.pausedUntil == 1_300)
        #expect(cleared.ok)
        #expect(clearedStatus.pausedUntil == nil)
    }

    @Test
    func expiredCleanupCannotEraseAConcurrentPause() async throws {
        let stores = try makeStores()
        defer { try? FileManager.default.removeItem(at: stores.rootURL) }
        try stores.source.save(StayFocusedConfiguration(pauseSeconds: 600))
        let now = Date(timeIntervalSince1970: 1_000)
        let service = NativeBridgeService(
            configurationStore: stores.source,
            providerConfigurationStore: stores.mirror,
            runtimeStateStore: stores.runtime,
            now: { now }
        )

        for _ in 0..<32 {
            try stores.runtime.pause(until: Date(timeIntervalSince1970: 900))
            async let cleanup = service.handle(NativeBridgeRequest(type: "getStatus"))
            async let pause = service.handle(
                NativeBridgeRequest(type: "setPause", pausedUntil: 1_300)
            )
            _ = try await (cleanup, pause)
            #expect(try stores.runtime.load().pauseUntilEpochSeconds == 1_300)
        }
    }

    @Test
    func synchronizationFailuresAreSurfaced() throws {
        let stores = try makeStores()
        defer { try? FileManager.default.removeItem(at: stores.rootURL) }
        try stores.source.save(.default)
        let blockingFileURL = stores.rootURL.appendingPathComponent("not-a-directory")
        try Data("file".utf8).write(to: blockingFileURL)
        let service = NativeBridgeService(
            configurationStore: stores.source,
            providerConfigurationStore: ConfigurationStore(
                fileURL: blockingFileURL.appendingPathComponent("config.json")
            ),
            runtimeStateStore: stores.runtime
        )

        #expect(throws: Error.self) {
            try service.handle(NativeBridgeRequest(type: "getConfig"))
        }
    }

    @Test
    func concurrentPatchesLeaveSourceAndMirrorEquivalent() async throws {
        let stores = try makeStores()
        defer { try? FileManager.default.removeItem(at: stores.rootURL) }
        try stores.source.save(.default, synchronizingTo: stores.mirror)
        let service = NativeBridgeService(
            configurationStore: stores.source,
            providerConfigurationStore: stores.mirror,
            runtimeStateStore: stores.runtime
        )
        let patches = [
            StayFocusedConfigurationPatch(blockedSites: ["example.com"]),
            StayFocusedConfigurationPatch(cooldownSeconds: 300),
        ]

        try await withThrowingTaskGroup(of: Void.self) { group in
            for patch in patches {
                group.addTask {
                    _ = try service.handle(
                        NativeBridgeRequest(type: "patchConfig", patch: patch)
                    )
                }
            }
            try await group.waitForAll()
        }

        let sourceConfiguration = try stores.source.load()
        #expect(sourceConfiguration.blockedSites == ["example.com"])
        #expect(sourceConfiguration.cooldownSeconds == 300)
        #expect(try stores.mirror.load() == sourceConfiguration)
    }

    private func makeStores() throws -> (
        rootURL: URL,
        source: ConfigurationStore,
        mirror: ConfigurationStore,
        runtime: RuntimeStateStore
    ) {
        let rootURL = FileManager.default.temporaryDirectory
            .appendingPathComponent("StayFocusedPlatformTests-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: rootURL, withIntermediateDirectories: true)
        return (
            rootURL,
            ConfigurationStore(fileURL: rootURL.appendingPathComponent("source/config.json")),
            ConfigurationStore(fileURL: rootURL.appendingPathComponent("mirror/config.json")),
            RuntimeStateStore(fileURL: rootURL.appendingPathComponent("runtime/runtime.json"))
        )
    }
}
