import Foundation
import Testing
@testable import StayFocusedApp
@testable import StayFocusedCore
@testable import StayFocusedPlatform

@Suite
struct ConfigurationControllerTests {
    @Test @MainActor
    func firstSaveInitializesMissingConfigurationWithoutLoadSideEffects() throws {
        let stores = try makeConfigurationStores()
        defer { try? FileManager.default.removeItem(at: stores.rootURL) }
        let controller = ConfigurationController(
            sourceStore: stores.source,
            providerStore: stores.mirror,
            monitoringIntervalSeconds: nil
        )

        controller.load()
        #expect(!FileManager.default.fileExists(atPath: stores.source.fileURL.path))
        #expect(controller.errorMessage == nil)
        controller.blockedSitesDraft = "standalone.example"
        controller.configuration.cooldownSeconds = 300
        controller.save()

        let persisted = try stores.source.load()
        #expect(persisted.blockedSites == ["standalone.example"])
        #expect(persisted.cooldownSeconds == 300)
        #expect(try stores.mirror.load() == persisted)
        #expect(controller.errorMessage == nil)
    }

    @Test @MainActor
    func saveMergesLocalFieldsOntoLatestDiskConfiguration() throws {
        let stores = try makeConfigurationStores()
        defer { try? FileManager.default.removeItem(at: stores.rootURL) }
        try stores.source.save(
            StayFocusedConfiguration(blockedSites: ["original.example"], cooldownSeconds: 120)
        )
        let controller = ConfigurationController(
            sourceStore: stores.source,
            providerStore: stores.mirror,
            monitoringIntervalSeconds: nil
        )
        controller.load()
        controller.configuration.cooldownSeconds = 300

        try stores.source.save(
            StayFocusedConfiguration(
                blockedSites: ["external.example"],
                blockedCategories: ["dating"],
                cooldownSeconds: 120
            )
        )
        controller.save()

        let persisted = try stores.source.load()
        #expect(persisted.blockedSites == ["external.example"])
        #expect(persisted.blockedCategories == ["dating"])
        #expect(persisted.cooldownSeconds == 300)
        #expect(try stores.mirror.load() == persisted)
        #expect(controller.errorMessage == nil)
    }

    @Test @MainActor
    func monitorMirrorsExternalConfigurationChanges() throws {
        let stores = try makeConfigurationStores()
        defer { try? FileManager.default.removeItem(at: stores.rootURL) }
        try stores.source.save(.default)
        let controller = ConfigurationController(
            sourceStore: stores.source,
            providerStore: stores.mirror,
            monitoringIntervalSeconds: nil
        )
        controller.load()
        try stores.source.save(
            StayFocusedConfiguration(blockedSites: ["external.example"], pauseSeconds: 300)
        )

        controller.monitorSourceNow()

        #expect(controller.configuration.blockedSites == ["external.example"])
        #expect(controller.configuration.pauseSeconds == 300)
        #expect(try stores.mirror.load() == stores.source.load())
        #expect(controller.errorMessage == nil)
    }

    @MainActor
    private func makeConfigurationStores() throws -> (
        rootURL: URL,
        source: ConfigurationStore,
        mirror: ConfigurationStore
    ) {
        let rootURL = FileManager.default.temporaryDirectory
            .appendingPathComponent("StayFocusedAppTests-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: rootURL, withIntermediateDirectories: true)
        return (
            rootURL,
            ConfigurationStore(fileURL: rootURL.appendingPathComponent("source/config.json")),
            ConfigurationStore(fileURL: rootURL.appendingPathComponent("mirror/config.json"))
        )
    }
}

@Suite
struct PauseControllerTests {
    @Test @MainActor
    func focusedPauseExpiryStartsANewCooldown() throws {
        let fixture = try makePauseFixture()
        defer { try? FileManager.default.removeItem(at: fixture.rootURL) }
        let controller = fixture.controller
        controller.configure(cooldownSeconds: 2, pauseSeconds: 5)
        controller.focusGained()
        fixture.clock.uptime += 2
        controller.tick()
        #expect(controller.canPause)
        controller.startPause()

        fixture.clock.advance(by: 6)
        controller.tick()
        #expect(controller.cooldownRemaining == 2)
        #expect(!controller.canPause)

        fixture.clock.advance(by: 2)
        controller.tick()
        #expect(controller.canPause)
    }

    @Test @MainActor
    func focusLossDuringPauseKeepsCooldownResetAfterExpiry() throws {
        let fixture = try makePauseFixture()
        defer { try? FileManager.default.removeItem(at: fixture.rootURL) }
        let controller = fixture.controller
        controller.configure(cooldownSeconds: 2, pauseSeconds: 5)
        controller.focusGained()
        fixture.clock.uptime += 2
        controller.tick()
        controller.startPause()
        controller.focusLost()

        fixture.clock.advance(by: 6)
        controller.tick()

        #expect(controller.cooldownRemaining == 2)
        #expect(!controller.canPause)
    }

    @MainActor
    private func makePauseFixture() throws -> (
        rootURL: URL,
        clock: TestClock,
        controller: PauseController
    ) {
        let rootURL = FileManager.default.temporaryDirectory
            .appendingPathComponent("StayFocusedPauseTests-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: rootURL, withIntermediateDirectories: true)
        let store = RuntimeStateStore(fileURL: rootURL.appendingPathComponent("runtime.json"))
        let clock = TestClock()
        let controller = PauseController(
            runtimeStateStoreProvider: { store },
            now: { clock.now },
            uptime: { clock.uptime },
            schedulesTimer: false
        )
        return (rootURL, clock, controller)
    }
}

private final class TestClock: @unchecked Sendable {
    var now = Date(timeIntervalSince1970: 1_000)
    var uptime: TimeInterval = 100

    func advance(by interval: TimeInterval) {
        now = now.addingTimeInterval(interval)
        uptime += interval
    }
}
