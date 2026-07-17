import Foundation
import StayFocusedCore
import Testing
@testable import StayFocusedPlatform

@Suite
struct DNSProxyBootstrapConfigurationTests {
    @Test
    func providerConfigurationRoundTripsPolicyAndRuntimeState() throws {
        let expected = try DNSProxyBootstrapConfiguration(
            configuration: StayFocusedConfiguration(
                blockedSites: ["linkedin.com"],
                blockedCategories: ["social-networks"]
            ),
            runtimeState: RuntimeState(pauseUntilEpochSeconds: 1_234)
        )

        let encoded = try expected.providerConfiguration()
        #expect(encoded["schemaVersion"] as? String == "1")
        let decoded = try DNSProxyBootstrapConfiguration(providerConfiguration: encoded)

        #expect(decoded == expected)
    }

    @Test
    func providerConfigurationAcceptsSystemExtensionVendorDataEnvelope() throws {
        let expected = try DNSProxyBootstrapConfiguration(
            configuration: StayFocusedConfiguration(blockedSites: ["linkedin.com"])
        )

        let decoded = try DNSProxyBootstrapConfiguration(
            providerConfiguration: ["VendorData": expected.providerConfiguration()]
        )

        #expect(decoded == expected)
    }

    @Test
    func providerConfigurationAcceptsLegacyNumericSchemaVersion() throws {
        let expected = try DNSProxyBootstrapConfiguration(configuration: .default)
        var encoded = try expected.providerConfiguration()
        encoded["schemaVersion"] = Int64(1)

        let decoded = try DNSProxyBootstrapConfiguration(providerConfiguration: encoded)

        #expect(decoded == expected)
    }

    @Test
    func providerConfigurationRejectsMissingAndInvalidPolicyData() throws {
        #expect(throws: DNSProxyBootstrapError.missingConfiguration) {
            try DNSProxyBootstrapConfiguration(providerConfiguration: nil)
        }
        #expect(throws: DNSProxyBootstrapError.missingPolicyData) {
            try DNSProxyBootstrapConfiguration(
                providerConfiguration: ["schemaVersion": "1"]
            )
        }
        #expect(throws: DNSProxyBootstrapError.invalidPolicyData) {
            try DNSProxyBootstrapConfiguration(
                providerConfiguration: [
                    "schemaVersion": "1",
                    "policyData": Data("not-json".utf8),
                ]
            )
        }
    }
}
