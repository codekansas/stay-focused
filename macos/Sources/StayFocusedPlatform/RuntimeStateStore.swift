import Foundation
import Darwin

public struct RuntimeState: Codable, Equatable, Sendable {
    public var pauseUntilEpochSeconds: Double?

    public init(pauseUntilEpochSeconds: Double? = nil) {
        self.pauseUntilEpochSeconds = pauseUntilEpochSeconds
    }

    public var pauseUntil: Date? {
        get {
            pauseUntilEpochSeconds.map(Date.init(timeIntervalSince1970:))
        }
        set {
            pauseUntilEpochSeconds = newValue?.timeIntervalSince1970
        }
    }

    public func isPaused(at date: Date = Date()) -> Bool {
        guard let pauseUntil else {
            return false
        }
        return pauseUntil > date
    }
}

public struct RuntimeStateStore: Sendable {
    public let fileURL: URL

    public init(fileURL: URL) {
        self.fileURL = fileURL
    }

    public static func shared() throws -> RuntimeStateStore {
        let containerURL = try PlatformConstants.sharedContainerURL()
        return RuntimeStateStore(
            fileURL: containerURL.appendingPathComponent(
                PlatformConstants.runtimeStateFilename,
                isDirectory: false
            )
        )
    }

    public func load() throws -> RuntimeState {
        try loadUnlocked()
    }

    public func loadAndClearIfExpired(at date: Date = Date()) throws -> RuntimeState {
        let initialState = try loadUnlocked()
        guard initialState.pauseUntil != nil, !initialState.isPaused(at: date) else {
            return initialState
        }

        return try withExclusiveLock {
            let state = try loadUnlocked()
            guard state.pauseUntil != nil, !state.isPaused(at: date) else {
                return state
            }
            let clearedState = RuntimeState()
            try saveUnlocked(clearedState)
            return clearedState
        }
    }

    public func save(_ state: RuntimeState) throws {
        try withExclusiveLock {
            try saveUnlocked(state)
        }
    }

    public func pause(until date: Date) throws {
        try withExclusiveLock {
            var state = try loadUnlocked()
            state.pauseUntil = date
            try saveUnlocked(state)
        }
    }

    public func clearPause() throws {
        try withExclusiveLock {
            try saveUnlocked(RuntimeState())
        }
    }

    private func loadUnlocked() throws -> RuntimeState {
        guard FileManager.default.fileExists(atPath: fileURL.path) else {
            return RuntimeState()
        }
        let data = try Data(contentsOf: fileURL)
        return try JSONDecoder().decode(RuntimeState.self, from: data)
    }

    private func saveUnlocked(_ state: RuntimeState) throws {
        let directoryURL = fileURL.deletingLastPathComponent()
        try FileManager.default.createDirectory(
            at: directoryURL,
            withIntermediateDirectories: true,
            attributes: [.posixPermissions: 0o700]
        )

        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
        var data = try encoder.encode(state)
        data.append(0x0a)
        try data.write(to: fileURL, options: .atomic)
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

    private static func posixError() -> POSIXError {
        POSIXError(POSIXErrorCode(rawValue: errno) ?? .EIO)
    }
}
