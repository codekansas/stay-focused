import Foundation
import StayFocusedCore

public struct DNSProxyBootstrapConfiguration: Equatable, Sendable {
    public static let currentSchemaVersion = 1

    public let configuration: StayFocusedConfiguration
    public let runtimeState: RuntimeState

    public init(
        configuration: StayFocusedConfiguration,
        runtimeState: RuntimeState = RuntimeState()
    ) throws {
        self.configuration = try configuration.canonicalized()
        self.runtimeState = runtimeState
    }

    public init(providerConfiguration: [String: Any]?) throws {
        guard let providerConfiguration else {
            throw DNSProxyBootstrapError.missingConfiguration
        }
        let vendorConfiguration = providerConfiguration["VendorData"] as? [String: Any]
            ?? providerConfiguration
        guard Self.schemaVersion(from: vendorConfiguration["schemaVersion"])
            == Self.currentSchemaVersion
        else {
            throw DNSProxyBootstrapError.unsupportedSchemaVersion
        }
        guard let policyData = vendorConfiguration["policyData"] as? Data else {
            throw DNSProxyBootstrapError.missingPolicyData
        }

        do {
            configuration = try JSONDecoder()
                .decode(StayFocusedConfiguration.self, from: policyData)
                .canonicalized()
        } catch {
            throw DNSProxyBootstrapError.invalidPolicyData
        }

        if let runtimeStateData = vendorConfiguration["runtimeStateData"] as? Data {
            do {
                runtimeState = try JSONDecoder().decode(RuntimeState.self, from: runtimeStateData)
            } catch {
                throw DNSProxyBootstrapError.invalidRuntimeStateData
            }
        } else {
            runtimeState = RuntimeState()
        }
    }

    public func providerConfiguration() throws -> [String: Any] {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys]
        return [
            "schemaVersion": String(Self.currentSchemaVersion),
            "policyData": try encoder.encode(configuration),
            "runtimeStateData": try encoder.encode(runtimeState),
        ]
    }

    private static func schemaVersion(from value: Any?) -> Int? {
        switch value {
        case let value as String:
            Int(value)
        case let value as NSNumber:
            value.intValue
        case let value as Int:
            value
        case let value as Int64:
            Int(exactly: value)
        default:
            nil
        }
    }
}

public enum DNSProxyBootstrapError: Error, Equatable, LocalizedError, Sendable {
    case invalidPolicyData
    case invalidRuntimeStateData
    case missingConfiguration
    case missingPolicyData
    case unsupportedSchemaVersion

    public var errorDescription: String? {
        switch self {
        case .invalidPolicyData:
            "The DNS proxy policy snapshot is invalid."
        case .invalidRuntimeStateData:
            "The DNS proxy runtime snapshot is invalid."
        case .missingConfiguration:
            "The DNS proxy bootstrap configuration is missing."
        case .missingPolicyData:
            "The DNS proxy policy snapshot is missing."
        case .unsupportedSchemaVersion:
            "The DNS proxy bootstrap configuration version is unsupported."
        }
    }
}
