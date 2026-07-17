import Combine
import Foundation
import NetworkExtension
import OSLog
import StayFocusedCore
import StayFocusedPlatform
import SystemExtensions

@MainActor
final class DNSProxyController: ObservableObject {
    enum State: Equatable {
        case loading
        case disabled
        case awaitingApproval
        case enabling
        case enabled
        case restartRequired
        case conflict(String)
        case failed(String)

        var label: String {
            switch self {
            case .loading:
                "Checking filter"
            case .disabled:
                "Protection off"
            case .awaitingApproval:
                "Approval required"
            case .enabling:
                "Enabling protection"
            case .enabled:
                "Protection on"
            case .restartRequired:
                "Restart required"
            case .conflict:
                "System filter conflict"
            case .failed:
                "Filter error"
            }
        }

        var isEnabled: Bool {
            self == .enabled
        }
    }

    @Published private(set) var state: State = .loading
    private let manager = NEDNSProxyManager.shared()
    private let contentFilterManager = NEFilterManager.shared()
    private var activationCoordinator: SystemExtensionActivationCoordinator?
    private var monitorTask: Task<Void, Never>?
    private var isSynchronizingSnapshot = false
    private var snapshotSynchronizationGeneration = 0
    private var lastAppliedLivePolicySnapshot: DNSProxyBootstrapConfiguration?
    private let policySnapshotClient = PolicySnapshotClient()
    private let logger = Logger(subsystem: PlatformConstants.appBundleIdentifier, category: "policy-sync")

    init(monitoringIntervalSeconds: TimeInterval? = 1) {
        if let monitoringIntervalSeconds {
            monitorTask = Task { @MainActor [weak self] in
                while !Task.isCancelled {
                    do {
                        try await Task.sleep(for: .seconds(monitoringIntervalSeconds))
                    } catch {
                        return
                    }
                    self?.synchronizeSnapshotIfNeeded()
                }
            }
        }
    }

    deinit {
        monitorTask?.cancel()
    }

    func refresh(repairEnabledProxy: Bool = false) {
        invalidateSnapshotSynchronization()
        manager.loadFromPreferences { [weak self] error in
            Task { @MainActor [weak self] in
                guard let self else {
                    return
                }
                if let error {
                    self.state = .failed(Self.diagnosticDescription(for: error))
                    return
                }
                self.loadContentFilterForRefresh(repairEnabledProxy: repairEnabledProxy)
            }
        }
    }

    private func loadContentFilterForRefresh(repairEnabledProxy: Bool) {
        contentFilterManager.loadFromPreferences { [weak self] error in
            Task { @MainActor [weak self] in
                guard let self else {
                    return
                }
                if let error {
                    self.state = .failed(Self.diagnosticDescription(for: error))
                    return
                }
                let isOurs = self.manager.providerProtocol?.providerBundleIdentifier
                    == PlatformConstants.dnsProxyBundleIdentifier
                if repairEnabledProxy, isOurs, self.manager.isEnabled {
                    self.activateSystemExtension()
                    return
                }
                self.updateStateFromPreferences()
            }
        }
    }

    func enable() {
        invalidateSnapshotSynchronization()
        state = .loading
        manager.loadFromPreferences { [weak self] error in
            Task { @MainActor [weak self] in
                guard let self else {
                    return
                }
                if let error {
                    self.state = .failed(Self.diagnosticDescription(for: error))
                    return
                }
                if let conflict = self.activeConflict() {
                    self.state = .conflict(conflict)
                    return
                }
                self.activateSystemExtension()
            }
        }
    }

    func disable() {
        invalidateSnapshotSynchronization()
        state = .loading
        manager.loadFromPreferences { [weak self] error in
            Task { @MainActor [weak self] in
                guard let self else {
                    return
                }
                if let error {
                    self.state = .failed(Self.diagnosticDescription(for: error))
                    return
                }
                guard self.manager.providerProtocol?.providerBundleIdentifier
                    == PlatformConstants.dnsProxyBundleIdentifier
                else {
                    self.disableContentFilter()
                    return
                }
                self.manager.isEnabled = false
                self.manager.saveToPreferences { error in
                    Task { @MainActor [weak self] in
                        guard let self else {
                            return
                        }
                        if let error {
                            self.state = .failed(Self.diagnosticDescription(for: error))
                            return
                        }
                        self.disableContentFilter()
                    }
                }
            }
        }
    }

    private func disableContentFilter() {
        contentFilterManager.loadFromPreferences { [weak self] error in
            Task { @MainActor [weak self] in
                guard let self else {
                    return
                }
                if let error {
                    self.state = .failed(Self.diagnosticDescription(for: error))
                    return
                }
                guard self.isOurContentFilter else {
                    self.state = .disabled
                    return
                }
                self.contentFilterManager.isEnabled = false
                self.contentFilterManager.saveToPreferences { error in
                    Task { @MainActor [weak self] in
                        self?.state = error.map {
                            .failed(Self.diagnosticDescription(for: $0))
                        } ?? .disabled
                    }
                }
            }
        }
    }

    private func activateSystemExtension() {
        state = .enabling
        let coordinator = SystemExtensionActivationCoordinator(
            extensionIdentifier: PlatformConstants.dnsProxyBundleIdentifier,
            approvalHandler: { [weak self] in
                Task { @MainActor [weak self] in
                    self?.state = .awaitingApproval
                }
            },
            completion: { [weak self] result in
                Task { @MainActor [weak self] in
                    guard let self else {
                        return
                    }
                    switch result {
                    case .success(.completed):
                        self.configureAndEnableProxy()
                    case .success(.restartRequired):
                        self.state = .restartRequired
                    case .failure(let error):
                        self.state = .failed(Self.diagnosticDescription(for: error))
                    }
                    self.activationCoordinator = nil
                }
            }
        )
        activationCoordinator = coordinator
        coordinator.submit()
    }

    private func configureAndEnableProxy() {
        state = .enabling
        manager.loadFromPreferences { [weak self] error in
            Task { @MainActor [weak self] in
                guard let self else {
                    return
                }
                if let error {
                    self.state = .failed(Self.diagnosticDescription(for: error))
                    return
                }
                if let conflict = self.activeConflict() {
                    self.state = .conflict(conflict)
                    return
                }

                let bootstrapConfiguration: DNSProxyBootstrapConfiguration
                do {
                    bootstrapConfiguration = try self.currentBootstrapConfiguration()
                } catch {
                    self.state = .failed(Self.diagnosticDescription(for: error))
                    return
                }

                do {
                    try self.applyDNSProxyConfiguration(bootstrapConfiguration)
                } catch {
                    self.state = .failed(Self.diagnosticDescription(for: error))
                    return
                }
                self.manager.saveToPreferences { error in
                    Task { @MainActor [weak self] in
                        guard let self else {
                            return
                        }
                        if let error {
                            self.state = .failed(Self.diagnosticDescription(for: error))
                            return
                        }
                        self.configureAndEnableContentFilter(
                            bootstrapConfiguration: bootstrapConfiguration
                        )
                    }
                }
            }
        }
    }

    private func applyDNSProxyConfiguration(
        _ bootstrapConfiguration: DNSProxyBootstrapConfiguration
    ) throws {
        let providerProtocol = manager.providerProtocol ?? NEDNSProxyProviderProtocol()
        providerProtocol.providerBundleIdentifier = PlatformConstants.dnsProxyBundleIdentifier
        providerProtocol.providerConfiguration = try bootstrapConfiguration.providerConfiguration()
        manager.providerProtocol = providerProtocol
        manager.localizedDescription = "Stay Focused"
        manager.isEnabled = true
    }

    private func configureAndEnableContentFilter(
        bootstrapConfiguration: DNSProxyBootstrapConfiguration
    ) {
        contentFilterManager.loadFromPreferences { [weak self] error in
            Task { @MainActor [weak self] in
                guard let self else {
                    return
                }
                if let error {
                    self.state = .failed(Self.diagnosticDescription(for: error))
                    return
                }
                if let conflict = self.activeConflict() {
                    self.state = .conflict(conflict)
                    return
                }
                do {
                    try self.applyContentFilterConfiguration(bootstrapConfiguration)
                } catch {
                    self.state = .failed(Self.diagnosticDescription(for: error))
                    return
                }
                self.contentFilterManager.saveToPreferences { error in
                    Task { @MainActor [weak self] in
                        guard let self else {
                            return
                        }
                        if let error {
                            self.state = .failed(Self.diagnosticDescription(for: error))
                            return
                        }
                        self.pushLivePolicySnapshot(bootstrapConfiguration)
                        self.state = .enabled
                    }
                }
            }
        }
    }

    private func applyContentFilterConfiguration(
        _ bootstrapConfiguration: DNSProxyBootstrapConfiguration
    ) throws {
        let providerConfiguration = NEFilterProviderConfiguration()
        providerConfiguration.filterSockets = true
        providerConfiguration.filterDataProviderBundleIdentifier =
            PlatformConstants.dnsProxyBundleIdentifier
        providerConfiguration.vendorConfiguration = try bootstrapConfiguration
            .providerConfiguration()
        contentFilterManager.providerConfiguration = providerConfiguration
        contentFilterManager.localizedDescription = "Stay Focused"
        contentFilterManager.grade = .firewall
        contentFilterManager.disableEncryptedDNSSettings = true
        contentFilterManager.isEnabled = true
    }

    private func synchronizeSnapshotIfNeeded() {
        guard state == .enabled, !isSynchronizingSnapshot else {
            return
        }
        isSynchronizingSnapshot = true
        let generation = snapshotSynchronizationGeneration
        manager.loadFromPreferences { [weak self] error in
            Task { @MainActor [weak self] in
                guard let self,
                      self.snapshotSynchronizationGeneration == generation
                else {
                    return
                }
                if let error {
                    self.isSynchronizingSnapshot = false
                    self.state = .failed(Self.diagnosticDescription(for: error))
                    return
                }
                let isOurs = self.manager.providerProtocol?.providerBundleIdentifier
                    == PlatformConstants.dnsProxyBundleIdentifier
                guard isOurs, self.manager.isEnabled else {
                    self.isSynchronizingSnapshot = false
                    return
                }

                let desiredConfiguration: DNSProxyBootstrapConfiguration
                let encodedConfiguration: [String: Any]
                do {
                    desiredConfiguration = try self.currentBootstrapConfiguration()
                    encodedConfiguration = try desiredConfiguration.providerConfiguration()
                } catch {
                    self.isSynchronizingSnapshot = false
                    self.state = .failed(Self.diagnosticDescription(for: error))
                    return
                }

                let currentConfiguration = try? DNSProxyBootstrapConfiguration(
                    providerConfiguration: self.manager.providerProtocol?.providerConfiguration
                )
                guard currentConfiguration != desiredConfiguration else {
                    self.synchronizeContentFilterSnapshot(
                        desiredConfiguration,
                        generation: generation
                    )
                    return
                }

                self.manager.providerProtocol?.providerConfiguration = encodedConfiguration
                self.manager.saveToPreferences { error in
                    Task { @MainActor [weak self] in
                        guard let self,
                              self.snapshotSynchronizationGeneration == generation
                        else {
                            return
                        }
                        if let error {
                            self.finishSnapshotSynchronization(
                                generation: generation,
                                error: error
                            )
                            return
                        }
                        self.synchronizeContentFilterSnapshot(
                            desiredConfiguration,
                            generation: generation
                        )
                    }
                }
            }
        }
    }

    private func synchronizeContentFilterSnapshot(
        _ desiredConfiguration: DNSProxyBootstrapConfiguration,
        generation: Int
    ) {
        contentFilterManager.loadFromPreferences { [weak self] error in
            Task { @MainActor [weak self] in
                guard let self,
                      self.snapshotSynchronizationGeneration == generation
                else {
                    return
                }
                if let error {
                    self.finishSnapshotSynchronization(
                        generation: generation,
                        error: error
                    )
                    return
                }
                let currentConfiguration = try? DNSProxyBootstrapConfiguration(
                    providerConfiguration: self.contentFilterManager.providerConfiguration?
                        .vendorConfiguration
                )
                guard !self.isOurContentFilter
                    || !self.contentFilterManager.isEnabled
                    || currentConfiguration != desiredConfiguration
                else {
                    self.synchronizeLivePolicySnapshot(
                        desiredConfiguration,
                        generation: generation
                    )
                    return
                }

                do {
                    try self.applyContentFilterConfiguration(desiredConfiguration)
                } catch {
                    self.finishSnapshotSynchronization(
                        generation: generation,
                        error: error
                    )
                    return
                }
                self.contentFilterManager.saveToPreferences { error in
                    Task { @MainActor [weak self] in
                        guard let self,
                              self.snapshotSynchronizationGeneration == generation
                        else {
                            return
                        }
                        if let error {
                            self.finishSnapshotSynchronization(
                                generation: generation,
                                error: error
                            )
                            return
                        }
                        self.synchronizeLivePolicySnapshot(
                            desiredConfiguration,
                            generation: generation
                        )
                    }
                }
            }
        }
    }

    private func finishSnapshotSynchronization(
        generation: Int,
        error: Error? = nil
    ) {
        guard snapshotSynchronizationGeneration == generation else {
            return
        }
        isSynchronizingSnapshot = false
        state = error.map {
            .failed(Self.diagnosticDescription(for: $0))
        } ?? .enabled
    }

    private func invalidateSnapshotSynchronization() {
        snapshotSynchronizationGeneration &+= 1
        isSynchronizingSnapshot = false
        lastAppliedLivePolicySnapshot = nil
    }

    private func synchronizeLivePolicySnapshot(
        _ bootstrapConfiguration: DNSProxyBootstrapConfiguration,
        generation: Int
    ) {
        guard lastAppliedLivePolicySnapshot != bootstrapConfiguration else {
            finishSnapshotSynchronization(generation: generation)
            return
        }
        pushLivePolicySnapshot(bootstrapConfiguration) { [weak self] error in
            Task { @MainActor [weak self] in
                guard let self,
                      self.snapshotSynchronizationGeneration == generation
                else {
                    return
                }
                if let error {
                    self.logger.error(
                        "Live policy update deferred: \(Self.diagnosticDescription(for: error), privacy: .public)"
                    )
                }
                // Persisted provider preferences remain authoritative. Retrying on the
                // next monitor tick lets a briefly restarting provider catch up.
                self.finishSnapshotSynchronization(generation: generation)
            }
        }
    }

    private func pushLivePolicySnapshot(
        _ bootstrapConfiguration: DNSProxyBootstrapConfiguration,
        completion: (@Sendable (Error?) -> Void)? = nil
    ) {
        do {
            try policySnapshotClient.apply(bootstrapConfiguration) { [weak self] error in
                if error == nil {
                    Task { @MainActor [weak self] in
                        self?.lastAppliedLivePolicySnapshot = bootstrapConfiguration
                    }
                }
                completion?(error)
            }
        } catch {
            completion?(error)
        }
    }

    private func currentBootstrapConfiguration() throws -> DNSProxyBootstrapConfiguration {
        let configuration = try ConfigurationStore().load()
        let sharedContainerURL = try PlatformConstants.sharedContainerURL()
        let runtimeState = try RuntimeStateStore(
            fileURL: sharedContainerURL.appendingPathComponent(
                PlatformConstants.runtimeStateFilename,
                isDirectory: false
            )
        ).loadAndClearIfExpired()
        return try DNSProxyBootstrapConfiguration(
            configuration: configuration,
            runtimeState: runtimeState
        )
    }

    private func activeConflict() -> String? {
        if manager.isEnabled,
           let providerIdentifier = manager.providerProtocol?.providerBundleIdentifier,
           providerIdentifier != PlatformConstants.dnsProxyBundleIdentifier
        {
            return manager.localizedDescription ?? providerIdentifier
        }
        if contentFilterManager.isEnabled,
           let providerIdentifier = contentFilterManager.providerConfiguration?
               .filterDataProviderBundleIdentifier,
           providerIdentifier != PlatformConstants.dnsProxyBundleIdentifier
        {
            return contentFilterManager.localizedDescription ?? providerIdentifier
        }
        return nil
    }

    private func updateStateFromPreferences() {
        if let conflict = activeConflict() {
            state = .conflict(conflict)
            return
        }
        let isOurDNSProxy = manager.providerProtocol?.providerBundleIdentifier
            == PlatformConstants.dnsProxyBundleIdentifier
        state = isOurDNSProxy
            && manager.isEnabled
            && isOurContentFilter
            && contentFilterManager.isEnabled
            ? .enabled
            : .disabled
    }

    private var isOurContentFilter: Bool {
        contentFilterManager.providerConfiguration?.filterDataProviderBundleIdentifier
            == PlatformConstants.dnsProxyBundleIdentifier
    }

    private static func diagnosticDescription(for error: Error) -> String {
        let nsError = error as NSError
        var descriptions = [
            "\(nsError.localizedDescription) [\(nsError.domain):\(nsError.code)]"
        ]
        var underlyingError = nsError.userInfo[NSUnderlyingErrorKey] as? NSError
        var depth = 0
        while let error = underlyingError, depth < 4 {
            descriptions.append(
                "\(error.localizedDescription) [\(error.domain):\(error.code)]"
            )
            underlyingError = error.userInfo[NSUnderlyingErrorKey] as? NSError
            depth += 1
        }
        return descriptions.joined(separator: " <- ")
    }
}

private enum ActivationOutcome: Sendable {
    case completed
    case restartRequired
}

private final class SystemExtensionActivationCoordinator: NSObject,
    OSSystemExtensionRequestDelegate, @unchecked Sendable
{
    private let extensionIdentifier: String
    private let queue = DispatchQueue(label: "com.stayfocused.system-extension-activation")
    private let approvalHandler: @Sendable () -> Void
    private let completion: @Sendable (Result<ActivationOutcome, Error>) -> Void
    private var request: OSSystemExtensionRequest?

    init(
        extensionIdentifier: String,
        approvalHandler: @escaping @Sendable () -> Void,
        completion: @escaping @Sendable (Result<ActivationOutcome, Error>) -> Void
    ) {
        self.extensionIdentifier = extensionIdentifier
        self.approvalHandler = approvalHandler
        self.completion = completion
    }

    func submit() {
        let request = OSSystemExtensionRequest.activationRequest(
            forExtensionWithIdentifier: extensionIdentifier,
            queue: queue
        )
        request.delegate = self
        self.request = request
        OSSystemExtensionManager.shared.submitRequest(request)
    }

    func requestNeedsUserApproval(_ request: OSSystemExtensionRequest) {
        approvalHandler()
    }

    func request(
        _ request: OSSystemExtensionRequest,
        didFinishWithResult result: OSSystemExtensionRequest.Result
    ) {
        switch result {
        case .completed:
            completion(.success(.completed))
        case .willCompleteAfterReboot:
            completion(.success(.restartRequired))
        @unknown default:
            completion(.success(.restartRequired))
        }
    }

    func request(_ request: OSSystemExtensionRequest, didFailWithError error: Error) {
        completion(.failure(error))
    }

    func request(
        _ request: OSSystemExtensionRequest,
        actionForReplacingExtension existing: OSSystemExtensionProperties,
        withExtension extension: OSSystemExtensionProperties
    ) -> OSSystemExtensionRequest.ReplacementAction {
        .replace
    }
}
