import Foundation
import Darwin

public enum StayFocusedPaths {
    public static func userConfigurationDirectory(
        homeDirectory: URL = FileManager.default.homeDirectoryForCurrentUser
    ) -> URL {
        homeDirectory.appendingPathComponent(".stayfocused", isDirectory: true)
    }

    public static func userConfigurationFile(
        homeDirectory: URL = FileManager.default.homeDirectoryForCurrentUser
    ) -> URL {
        userConfigurationDirectory(homeDirectory: homeDirectory)
            .appendingPathComponent("config.json", isDirectory: false)
    }
}

public struct ConfigurationStore: Sendable {
    public let fileURL: URL

    public init(fileURL: URL = StayFocusedPaths.userConfigurationFile()) {
        self.fileURL = fileURL
    }

    public func load() throws -> StayFocusedConfiguration {
        let data = try Data(contentsOf: fileURL)
        return try JSONDecoder().decode(StayFocusedConfiguration.self, from: data).canonicalized()
    }

    public func load(
        synchronizingTo destination: ConfigurationStore
    ) throws -> StayFocusedConfiguration {
        try withExclusiveLock {
            let configuration = try load()
            try synchronizeIfNeeded(configuration, to: destination)
            return configuration
        }
    }

    @discardableResult
    public func loadOrCreateDefault() throws -> StayFocusedConfiguration {
        try initializeIfAbsent(.default)
    }

    @discardableResult
    public func initializeIfAbsent(
        _ initialConfiguration: StayFocusedConfiguration,
        synchronizingTo destination: ConfigurationStore? = nil
    ) throws -> StayFocusedConfiguration {
        try withExclusiveLock {
            let configuration: StayFocusedConfiguration
            if FileManager.default.fileExists(atPath: fileURL.path) {
                configuration = try load()
            } else {
                configuration = try initialConfiguration.canonicalized()
                try saveUnlocked(configuration)
            }
            if let destination {
                try synchronizeIfNeeded(configuration, to: destination)
            }
            return configuration
        }
    }

    public func save(
        _ configuration: StayFocusedConfiguration,
        synchronizingTo destination: ConfigurationStore? = nil
    ) throws {
        try withExclusiveLock {
            try saveUnlocked(configuration)
            if let destination {
                try synchronizeIfNeeded(configuration, to: destination)
            }
        }
    }

    @discardableResult
    public func update(
        initializingIfAbsent initialConfiguration: StayFocusedConfiguration? = nil,
        synchronizingTo destination: ConfigurationStore? = nil,
        _ transform: (StayFocusedConfiguration) throws -> StayFocusedConfiguration
    ) throws -> StayFocusedConfiguration {
        try withExclusiveLock {
            let currentConfiguration: StayFocusedConfiguration
            if FileManager.default.fileExists(atPath: fileURL.path) {
                currentConfiguration = try load()
            } else if let initialConfiguration {
                currentConfiguration = try initialConfiguration.canonicalized()
            } else {
                currentConfiguration = try load()
            }
            let updatedConfiguration = try transform(currentConfiguration).canonicalized()
            try saveUnlocked(updatedConfiguration)
            if let destination {
                try synchronizeIfNeeded(updatedConfiguration, to: destination)
            }
            return updatedConfiguration
        }
    }

    private func saveUnlocked(_ configuration: StayFocusedConfiguration) throws {
        let canonicalConfiguration = try configuration.canonicalized()
        try encoded(canonicalConfiguration).write(to: fileURL, options: .atomic)
        try FileManager.default.setAttributes(
            [.posixPermissions: 0o600],
            ofItemAtPath: fileURL.path
        )
    }

    private func withExclusiveLock<Result>(
        _ operation: () throws -> Result
    ) throws -> Result {
        let directoryURL = fileURL.deletingLastPathComponent()
        try FileManager.default.createDirectory(
            at: directoryURL,
            withIntermediateDirectories: true,
            attributes: [.posixPermissions: 0o700]
        )
        try FileManager.default.setAttributes(
            [.posixPermissions: 0o700],
            ofItemAtPath: directoryURL.path
        )

        let lockURL = fileURL.appendingPathExtension("lock")
        let descriptor = lockURL.path.withCString {
            Darwin.open($0, O_CREAT | O_RDWR | O_CLOEXEC, S_IRUSR | S_IWUSR)
        }
        guard descriptor >= 0 else {
            throw Self.posixError()
        }
        defer {
            _ = flock(descriptor, LOCK_UN)
            _ = Darwin.close(descriptor)
        }
        try FileManager.default.setAttributes(
            [.posixPermissions: 0o600],
            ofItemAtPath: lockURL.path
        )
        guard flock(descriptor, LOCK_EX) == 0 else {
            throw Self.posixError()
        }
        return try operation()
    }

    private func encoded(_ configuration: StayFocusedConfiguration) throws -> Data {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]
        var data = try encoder.encode(configuration)
        data.append(0x0a)
        return data
    }

    private func synchronizeIfNeeded(
        _ configuration: StayFocusedConfiguration,
        to destination: ConfigurationStore
    ) throws {
        if (try? destination.load()) != configuration {
            try destination.save(configuration)
        }
    }

    private static func posixError() -> POSIXError {
        POSIXError(POSIXErrorCode(rawValue: errno) ?? .EIO)
    }
}

public struct ConfigurationMirror: Sendable {
    public let source: ConfigurationStore
    public let destination: ConfigurationStore

    public init(source: ConfigurationStore, destination: ConfigurationStore) {
        self.source = source
        self.destination = destination
    }

    @discardableResult
    public func synchronize() throws -> StayFocusedConfiguration {
        try source.load(synchronizingTo: destination)
    }
}
