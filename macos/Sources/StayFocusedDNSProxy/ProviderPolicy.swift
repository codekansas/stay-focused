import Foundation
import OSLog
import StayFocusedCore
import StayFocusedPlatform

enum DNSPolicyDecision {
    case block(Data)
    case forward(upstreamServers: [String])
}

enum ProviderPolicyError: Error, Equatable, LocalizedError {
    case missingCategoryResources

    var errorDescription: String? {
        switch self {
        case .missingCategoryResources:
            "Enabled block categories are unavailable in the network extension bundle."
        }
    }
}

final class ProviderPolicy: @unchecked Sendable {
    private struct FileSignature: Equatable {
        let modificationDate: Date?
        let size: UInt64?
    }

    private struct Snapshot {
        let configuration: StayFocusedConfiguration
        let matcher: DomainMatcher
        let runtimeState: RuntimeState?
        let fileSignature: FileSignature
    }

    private struct FixedBootstrap {
        let configuration: StayFocusedConfiguration
        let runtimeState: RuntimeState
    }

    private let configurationStore: ConfigurationStore?
    private let runtimeStateStore: RuntimeStateStore?
    private let fixedBootstrap: FixedBootstrap?
    private let categoryDirectoryURL: URL?
    private let lock = NSLock()
    private var cachedSnapshot: Snapshot?
    private var failedReloadSignature: FileSignature?
    private let logger = Logger(subsystem: PlatformConstants.dnsProxyBundleIdentifier, category: "policy")

    init(
        configurationStore: ConfigurationStore,
        runtimeStateStore: RuntimeStateStore,
        categoryDirectoryURL: URL?
    ) {
        self.configurationStore = configurationStore
        self.runtimeStateStore = runtimeStateStore
        fixedBootstrap = nil
        self.categoryDirectoryURL = categoryDirectoryURL
    }

    init(
        configuration: StayFocusedConfiguration,
        runtimeState: RuntimeState,
        categoryDirectoryURL: URL?
    ) {
        configurationStore = nil
        runtimeStateStore = nil
        fixedBootstrap = FixedBootstrap(
            configuration: configuration,
            runtimeState: runtimeState
        )
        self.categoryDirectoryURL = categoryDirectoryURL
    }

    func update(
        configuration: StayFocusedConfiguration,
        runtimeState: RuntimeState
    ) throws {
        precondition(
            fixedBootstrap != nil,
            "Only fixed-bootstrap policies support in-place updates."
        )
        // Category expansion can load large bundled lists. Build an immutable
        // replacement before briefly publishing it to packet-processing threads.
        let snapshot = try makeSnapshot(
            configuration: configuration,
            runtimeState: runtimeState,
            fileSignature: FileSignature(modificationDate: nil, size: nil)
        )
        lock.lock()
        defer { lock.unlock() }
        cachedSnapshot = snapshot
        failedReloadSignature = nil
    }

    func validate() throws {
        _ = try snapshot()
    }

    func requiresHostnameInspection() -> Bool {
        do {
            let snapshot = try snapshot()
            return snapshot.configuration.blockingEnabled
                && !isPaused(snapshot: snapshot)
                && !snapshot.matcher.domains.isEmpty
        } catch {
            logger.error("Policy loading failed; enabling fail-closed inspection: \(error.localizedDescription, privacy: .public)")
            return true
        }
    }

    func shouldBlock(hostname: String) -> Bool {
        do {
            let snapshot = try snapshot()
            return snapshot.configuration.blockingEnabled
                && !isPaused(snapshot: snapshot)
                && snapshot.matcher.matches(hostname)
        } catch {
            logger.error("Policy loading failed; blocking inspected hostname: \(error.localizedDescription, privacy: .public)")
            return true
        }
    }

    func decision(for queryData: Data) -> DNSPolicyDecision {
        let snapshot: Snapshot
        do {
            snapshot = try self.snapshot()
        } catch {
            logger.error("Policy loading failed; returning SERVFAIL: \(error.localizedDescription, privacy: .public)")
            let response = (try? DNSResponseBuilder.serverFailure(for: queryData))
                ?? DNSResponseBuilder.serverFailureForUnparsedMessage(queryData)
            return .block(response)
        }

        let upstreamServers = snapshot.configuration.upstreamDNSServers
        guard snapshot.configuration.blockingEnabled else {
            return .forward(upstreamServers: upstreamServers)
        }
        if isPaused(snapshot: snapshot) {
            return .forward(upstreamServers: upstreamServers)
        }

        do {
            let query = try DNSQuery(data: queryData)
            if query.questions.contains(where: { snapshot.matcher.matches($0.name) }) {
                return .block(try DNSResponseBuilder.nxdomain(for: queryData))
            }
            return .forward(upstreamServers: upstreamServers)
        } catch {
            logger.error("Malformed DNS query rejected: \(error.localizedDescription, privacy: .public)")
            return .block(DNSResponseBuilder.formatError(for: queryData))
        }
    }

    private func isPaused(snapshot: Snapshot) -> Bool {
        snapshot.runtimeState?.isPaused()
            ?? (try? runtimeStateStore?.load().isPaused())
            ?? false
    }

    private func snapshot() throws -> Snapshot {
        lock.lock()
        defer { lock.unlock() }

        if let fixedBootstrap {
            if let cachedSnapshot {
                return cachedSnapshot
            }
            let snapshot = try makeSnapshot(
                configuration: fixedBootstrap.configuration,
                runtimeState: fixedBootstrap.runtimeState,
                fileSignature: FileSignature(modificationDate: nil, size: nil)
            )
            cachedSnapshot = snapshot
            return snapshot
        }

        guard let configurationStore else {
            preconditionFailure("ProviderPolicy requires a configuration source.")
        }

        let attributes = try? FileManager.default.attributesOfItem(
            atPath: configurationStore.fileURL.path
        )
        let fileSignature = FileSignature(
            modificationDate: attributes?[.modificationDate] as? Date,
            size: (attributes?[.size] as? NSNumber)?.uint64Value
        )
        if let cachedSnapshot, cachedSnapshot.fileSignature == fileSignature {
            return cachedSnapshot
        }
        if let cachedSnapshot, failedReloadSignature == fileSignature {
            return cachedSnapshot
        }

        do {
            let configuration = try configurationStore.load()
            let snapshot = try makeSnapshot(
                configuration: configuration,
                runtimeState: nil,
                fileSignature: fileSignature
            )
            cachedSnapshot = snapshot
            failedReloadSignature = nil
            return snapshot
        } catch {
            guard let cachedSnapshot else {
                throw error
            }
            if failedReloadSignature != fileSignature {
                logger.error(
                    "Policy reload failed; retaining the last valid snapshot: \(error.localizedDescription, privacy: .public)"
                )
                failedReloadSignature = fileSignature
            }
            return cachedSnapshot
        }
    }

    private func makeSnapshot(
        configuration: StayFocusedConfiguration,
        runtimeState: RuntimeState?,
        fileSignature: FileSignature
    ) throws -> Snapshot {
        var blockedDomains = Set(configuration.blockedSites)
        if !configuration.blockedCategories.isEmpty, categoryDirectoryURL == nil {
            throw ProviderPolicyError.missingCategoryResources
        }
        if let categoryDirectoryURL {
            let categoryDomains = try CategoryListLoader(directoryURL: categoryDirectoryURL)
                .load(categoryIDs: configuration.blockedCategories)
            blockedDomains.formUnion(categoryDomains)
        }
        return Snapshot(
            configuration: configuration,
            matcher: DomainMatcher(domains: Array(blockedDomains)),
            runtimeState: runtimeState,
            fileSignature: fileSignature
        )
    }
}
