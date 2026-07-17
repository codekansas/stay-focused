import Combine
import Foundation
import StayFocusedCore
import StayFocusedPlatform

@MainActor
final class ConfigurationController: ObservableObject {
    @Published var configuration = StayFocusedConfiguration.default
    @Published var blockedSitesDraft = ""
    @Published var statusMessage: String?
    @Published var errorMessage: String?

    let categories = CategoryDescriptor.bundled()

    private let sourceStore: ConfigurationStore
    private let providerStore: ConfigurationStore?
    private var baselineConfiguration: StayFocusedConfiguration?
    private var sourceExists = false
    private var monitorTask: Task<Void, Never>?

    init(
        sourceStore: ConfigurationStore = ConfigurationStore(),
        providerStore: ConfigurationStore? = nil,
        monitoringIntervalSeconds: TimeInterval? = 1
    ) {
        self.sourceStore = sourceStore
        self.providerStore = providerStore
        if let monitoringIntervalSeconds {
            monitorTask = Task { @MainActor [weak self] in
                while !Task.isCancelled {
                    do {
                        try await Task.sleep(for: .seconds(monitoringIntervalSeconds))
                    } catch {
                        return
                    }
                    self?.monitorSourceNow()
                }
            }
        }
    }

    deinit {
        monitorTask?.cancel()
    }

    func load() {
        do {
            let authoritativeConfiguration = try sourceStore.load(
                synchronizingTo: try providerConfigurationStore()
            )
            adopt(
                authoritativeConfiguration,
                rebasingLocalChanges: baselineConfiguration != nil
            )
            sourceExists = true
            statusMessage = "Configuration loaded"
            errorMessage = nil
        } catch {
            if Self.isMissingFileError(error), !sourceExists {
                adopt(.default, rebasingLocalChanges: false)
                sourceExists = false
                statusMessage = "Defaults ready; save to create ~/.stayfocused/config.json"
                errorMessage = nil
                return
            }
            statusMessage = nil
            errorMessage = error.localizedDescription
        }
    }

    func save() {
        do {
            let baselineConfiguration = baselineConfiguration ?? .default

            var editedConfiguration = configuration
            editedConfiguration.blockedSites = parseDomains(blockedSitesDraft)
            let localPatch = StayFocusedConfigurationPatch.difference(
                from: baselineConfiguration,
                to: editedConfiguration
            )
            let mergedConfiguration = try sourceStore.update(
                initializingIfAbsent: .default,
                synchronizingTo: try providerConfigurationStore()
            ) { latestConfiguration in
                try localPatch.applying(to: latestConfiguration)
            }
            adopt(mergedConfiguration, rebasingLocalChanges: false)
            sourceExists = true
            statusMessage = "Saved to ~/.stayfocused/config.json"
            errorMessage = nil
        } catch {
            statusMessage = nil
            errorMessage = error.localizedDescription
        }
    }

    func monitorSourceNow() {
        do {
            let authoritativeConfiguration = try sourceStore.load(
                synchronizingTo: try providerConfigurationStore()
            )
            guard authoritativeConfiguration != baselineConfiguration || errorMessage != nil else {
                sourceExists = true
                return
            }
            adopt(authoritativeConfiguration, rebasingLocalChanges: true)
            sourceExists = true
            statusMessage = "Configuration reloaded from disk"
            errorMessage = nil
        } catch {
            if Self.isMissingFileError(error), !sourceExists {
                return
            }
            statusMessage = nil
            errorMessage = "Configuration reload failed: \(error.localizedDescription)"
        }
    }

    @discardableResult
    func ensureConfigurationAvailable() -> Bool {
        if !sourceExists {
            save()
            return sourceExists && errorMessage == nil
        }

        do {
            let authoritativeConfiguration = try sourceStore.load(
                synchronizingTo: try providerConfigurationStore()
            )
            adopt(authoritativeConfiguration, rebasingLocalChanges: true)
            errorMessage = nil
            return true
        } catch {
            statusMessage = nil
            errorMessage = "Cannot enable protection: \(error.localizedDescription)"
            return false
        }
    }

    func isCategoryEnabled(_ categoryID: String) -> Bool {
        configuration.blockedCategories.contains(categoryID)
    }

    func setCategory(_ categoryID: String, enabled: Bool) {
        if enabled {
            configuration.blockedCategories.append(categoryID)
        } else {
            configuration.blockedCategories.removeAll { $0 == categoryID }
        }
        save()
    }

    func setBlockingEnabled(_ enabled: Bool) {
        configuration.blockingEnabled = enabled
        save()
    }

    private func adopt(
        _ authoritativeConfiguration: StayFocusedConfiguration,
        rebasingLocalChanges: Bool
    ) {
        let previousBaseline = baselineConfiguration
        let sitesDraftWasEdited = previousBaseline.map {
            blockedSitesDraft != $0.blockedSites.joined(separator: "\n")
        } ?? false

        if rebasingLocalChanges, let previousBaseline {
            let localPatch = StayFocusedConfigurationPatch.difference(
                from: previousBaseline,
                to: configuration
            )
            configuration = (try? localPatch.applying(to: authoritativeConfiguration))
                ?? authoritativeConfiguration
        } else {
            configuration = authoritativeConfiguration
        }

        baselineConfiguration = authoritativeConfiguration
        if !sitesDraftWasEdited || !rebasingLocalChanges {
            blockedSitesDraft = authoritativeConfiguration.blockedSites.joined(separator: "\n")
        }
    }

    private func parseDomains(_ draft: String) -> [String] {
        draft
            .components(separatedBy: .whitespacesAndNewlines)
            .flatMap { $0.split(separator: ",").map(String.init) }
            .filter { !$0.isEmpty }
    }

    private func providerConfigurationStore() throws -> ConfigurationStore {
        if let providerStore {
            return providerStore
        }
        let sharedContainerURL = try PlatformConstants.sharedContainerURL()
        return ConfigurationStore(
            fileURL: sharedContainerURL.appendingPathComponent(
                PlatformConstants.mirroredConfigurationFilename,
                isDirectory: false
            )
        )
    }

    private static func isMissingFileError(_ error: Error) -> Bool {
        let error = error as NSError
        return error.domain == NSCocoaErrorDomain
            && error.code == CocoaError.fileReadNoSuchFile.rawValue
    }
}
