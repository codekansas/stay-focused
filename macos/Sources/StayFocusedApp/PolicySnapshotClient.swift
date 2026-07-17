import Foundation
import StayFocusedPlatform

final class PolicySnapshotClient {
    func apply(
        _ bootstrapConfiguration: DNSProxyBootstrapConfiguration,
        completion: @escaping @Sendable (Error?) -> Void
    ) throws {
        let payload = try PolicySnapshotXPC.payload(from: bootstrapConfiguration)
        let connection = NSXPCConnection(
            machServiceName: PolicySnapshotXPC.machServiceName,
            options: .privileged
        )
        connection.remoteObjectInterface = NSXPCInterface(with: PolicySnapshotXPCProtocol.self)
        connection.resume()

        let completionGate = PolicySnapshotCompletionGate(completion: completion)
        connection.interruptionHandler = {
            completionGate.finish(
                NSError(
                    domain: "StayFocused.PolicySnapshotXPC",
                    code: 1,
                    userInfo: [NSLocalizedDescriptionKey: "The network filter interrupted the policy update."]
                )
            )
        }
        connection.invalidationHandler = {
            completionGate.finish(
                NSError(
                    domain: "StayFocused.PolicySnapshotXPC",
                    code: 2,
                    userInfo: [NSLocalizedDescriptionKey: "The network filter rejected the policy update."]
                )
            )
        }

        let proxy = connection.remoteObjectProxyWithErrorHandler { error in
            completionGate.finish(error)
        } as? PolicySnapshotXPCProtocol
        guard let proxy else {
            connection.invalidate()
            completionGate.finish(
                NSError(
                    domain: "StayFocused.PolicySnapshotXPC",
                    code: 3,
                    userInfo: [NSLocalizedDescriptionKey: "The network filter policy service is unavailable."]
                )
            )
            return
        }
        proxy.applyPolicyData(payload.policyData as NSData, runtimeStateData: payload.runtimeStateData as NSData) {
            errorDescription in
            if let errorDescription {
                completionGate.finish(
                    NSError(
                        domain: "StayFocused.PolicySnapshotXPC",
                        code: 4,
                        userInfo: [NSLocalizedDescriptionKey: errorDescription as String]
                    )
                )
            } else {
                completionGate.finish(nil)
            }
            connection.invalidate()
        }
    }
}

private final class PolicySnapshotCompletionGate: @unchecked Sendable {
    private let lock = NSLock()
    private var didFinish = false
    private let completion: @Sendable (Error?) -> Void

    init(completion: @escaping @Sendable (Error?) -> Void) {
        self.completion = completion
    }

    func finish(_ error: Error?) {
        lock.lock()
        guard !didFinish else {
            lock.unlock()
            return
        }
        didFinish = true
        lock.unlock()
        completion(error)
    }
}
