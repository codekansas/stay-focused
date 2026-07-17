import Foundation
import StayFocusedCore

public struct NativeBridgeRequest: Decodable, Sendable {
    public let type: String
    public let config: StayFocusedConfiguration?
    public let patch: StayFocusedConfigurationPatch?
    public let pausedUntil: Double?

    public init(
        type: String,
        config: StayFocusedConfiguration? = nil,
        patch: StayFocusedConfigurationPatch? = nil,
        pausedUntil: Double? = nil
    ) {
        self.type = type
        self.config = config
        self.patch = patch
        self.pausedUntil = pausedUntil
    }
}

public struct NativeBridgeResponse: Encodable, Equatable, Sendable {
    public let ok: Bool
    public let config: StayFocusedConfiguration?
    public let pausedUntil: Double?
    public let error: String?

    public static func success(
        config: StayFocusedConfiguration? = nil,
        pausedUntil: Double? = nil
    ) -> NativeBridgeResponse {
        NativeBridgeResponse(ok: true, config: config, pausedUntil: pausedUntil, error: nil)
    }

    public static func failure(_ error: Error) -> NativeBridgeResponse {
        NativeBridgeResponse(
            ok: false,
            config: nil,
            pausedUntil: nil,
            error: error.localizedDescription
        )
    }
}

public struct NativeBridgeService: Sendable {
    private let configurationStore: ConfigurationStore
    private let providerConfigurationStore: ConfigurationStore
    private let runtimeStateStore: RuntimeStateStore
    private let now: @Sendable () -> Date

    public init(
        configurationStore: ConfigurationStore,
        providerConfigurationStore: ConfigurationStore,
        runtimeStateStore: RuntimeStateStore,
        now: @escaping @Sendable () -> Date = Date.init
    ) {
        self.configurationStore = configurationStore
        self.providerConfigurationStore = providerConfigurationStore
        self.runtimeStateStore = runtimeStateStore
        self.now = now
    }

    public static func live() throws -> NativeBridgeService {
        let containerURL = try PlatformConstants.sharedContainerURL()
        return NativeBridgeService(
            configurationStore: ConfigurationStore(),
            providerConfigurationStore: ConfigurationStore(
                fileURL: containerURL.appendingPathComponent(
                    PlatformConstants.mirroredConfigurationFilename,
                    isDirectory: false
                )
            ),
            runtimeStateStore: RuntimeStateStore(
                fileURL: containerURL.appendingPathComponent(
                    PlatformConstants.runtimeStateFilename,
                    isDirectory: false
                )
            )
        )
    }

    public func handle(_ request: NativeBridgeRequest) throws -> NativeBridgeResponse {
        switch request.type {
        case "getConfig":
            let configuration = try configurationStore.load(
                synchronizingTo: providerConfigurationStore
            )
            return .success(config: configuration)
        case "setConfig":
            guard let requestedConfiguration = request.config else {
                throw NativeBridgeProtocolError.missingField("config", request.type)
            }
            let configuration = try requestedConfiguration.canonicalized()
            try configurationStore.save(
                configuration,
                synchronizingTo: providerConfigurationStore
            )
            return .success(config: configuration)
        case "initializeConfig":
            guard let initialConfiguration = request.config else {
                throw NativeBridgeProtocolError.missingField("config", request.type)
            }
            let configuration = try configurationStore.initializeIfAbsent(
                initialConfiguration,
                synchronizingTo: providerConfigurationStore
            )
            return .success(config: configuration)
        case "patchConfig":
            guard let patch = request.patch else {
                throw NativeBridgeProtocolError.missingField("patch", request.type)
            }
            let configuration = try configurationStore.update(
                synchronizingTo: providerConfigurationStore
            ) { currentConfiguration in
                try patch.applying(to: currentConfiguration)
            }
            return .success(config: configuration)
        case "getStatus":
            let state = try runtimeStateStore.loadAndClearIfExpired(at: now())
            return .success(pausedUntil: state.pauseUntilEpochSeconds)
        case "setPause":
            guard let pausedUntil = request.pausedUntil else {
                throw NativeBridgeProtocolError.missingField("pausedUntil", request.type)
            }
            let currentDate = now()
            let maximumPauseSeconds = try configurationStore.load().pauseSeconds
            guard pausedUntil.isFinite,
                  pausedUntil > currentDate.timeIntervalSince1970,
                  pausedUntil <= currentDate.addingTimeInterval(
                      TimeInterval(maximumPauseSeconds + 1)
                  ).timeIntervalSince1970
            else {
                throw NativeBridgeProtocolError.invalidPauseDeadline
            }
            try runtimeStateStore.pause(
                until: Date(timeIntervalSince1970: pausedUntil)
            )
            return .success(pausedUntil: pausedUntil)
        case "clearPause":
            try runtimeStateStore.clearPause()
            return .success()
        default:
            throw NativeBridgeProtocolError.unsupportedMessage(request.type)
        }
    }
}

public enum NativeBridgeProtocolError: Error, Equatable, LocalizedError, Sendable {
    case invalidPauseDeadline
    case missingField(String, String)
    case unsupportedMessage(String)

    public var errorDescription: String? {
        switch self {
        case .invalidPauseDeadline:
            "The requested pause deadline is invalid or exceeds the configured pause duration."
        case .missingField(let field, let message):
            "\(message) requires a \(field) field."
        case .unsupportedMessage(let message):
            "Unsupported native message: \(message)"
        }
    }
}
