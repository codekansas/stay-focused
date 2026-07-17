import Foundation
import StayFocusedPlatform

final class LivePolicyRegistry: @unchecked Sendable {
    static let shared = LivePolicyRegistry()

    private struct Entry {
        let policy: ProviderPolicy
        let didUpdate: () -> Void
    }

    private let lock = NSLock()
    private var entries: [UUID: Entry] = [:]

    func register(
        _ policy: ProviderPolicy,
        didUpdate: @escaping () -> Void = {}
    ) -> UUID {
        let token = UUID()
        lock.lock()
        entries[token] = Entry(policy: policy, didUpdate: didUpdate)
        lock.unlock()
        return token
    }

    func unregister(_ token: UUID?) {
        guard let token else {
            return
        }
        lock.lock()
        entries.removeValue(forKey: token)
        lock.unlock()
    }

    func apply(_ bootstrapConfiguration: DNSProxyBootstrapConfiguration) throws {
        lock.lock()
        let entries = Array(entries.values)
        lock.unlock()

        for entry in entries {
            try entry.policy.update(
                configuration: bootstrapConfiguration.configuration,
                runtimeState: bootstrapConfiguration.runtimeState
            )
        }
        entries.forEach { $0.didUpdate() }
    }
}

final class PolicySnapshotXPCService: NSObject, PolicySnapshotXPCProtocol {
    func applyPolicyData(
        _ policyData: NSData,
        runtimeStateData: NSData,
        withReply reply: @escaping (NSString?) -> Void
    ) {
        do {
            let bootstrapConfiguration = try PolicySnapshotXPC.bootstrapConfiguration(
                policyData: policyData as Data,
                runtimeStateData: runtimeStateData as Data
            )
            try LivePolicyRegistry.shared.apply(bootstrapConfiguration)
            reply(nil)
        } catch {
            reply(error.localizedDescription as NSString)
        }
    }
}

final class PolicySnapshotXPCListenerDelegate: NSObject, NSXPCListenerDelegate {
    private let service = PolicySnapshotXPCService()

    func listener(
        _ listener: NSXPCListener,
        shouldAcceptNewConnection newConnection: NSXPCConnection
    ) -> Bool {
        newConnection.exportedInterface = NSXPCInterface(with: PolicySnapshotXPCProtocol.self)
        newConnection.exportedObject = service
        newConnection.resume()
        return true
    }
}
