import Foundation

@objc public protocol PolicySnapshotXPCProtocol {
    func applyPolicyData(
        _ policyData: NSData,
        runtimeStateData: NSData,
        withReply reply: @escaping (NSString?) -> Void
    )
}

public enum PolicySnapshotXPC {
    public static let machServiceName = "F3RQD5H37A.com.stayfocused.shared.network-extension"

    public static func payload(
        from bootstrapConfiguration: DNSProxyBootstrapConfiguration
    ) throws -> (policyData: Data, runtimeStateData: Data) {
        let providerConfiguration = try bootstrapConfiguration.providerConfiguration()
        guard let policyData = providerConfiguration["policyData"] as? Data,
              let runtimeStateData = providerConfiguration["runtimeStateData"] as? Data
        else {
            throw DNSProxyBootstrapError.missingPolicyData
        }
        return (policyData, runtimeStateData)
    }

    public static func bootstrapConfiguration(
        policyData: Data,
        runtimeStateData: Data
    ) throws -> DNSProxyBootstrapConfiguration {
        try DNSProxyBootstrapConfiguration(providerConfiguration: [
            "schemaVersion": DNSProxyBootstrapConfiguration.currentSchemaVersion,
            "policyData": policyData,
            "runtimeStateData": runtimeStateData,
        ])
    }
}
