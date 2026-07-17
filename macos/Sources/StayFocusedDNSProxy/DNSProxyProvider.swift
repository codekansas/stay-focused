@preconcurrency import NetworkExtension
import Foundation
import OSLog
import StayFocusedCore
import StayFocusedPlatform

final class DNSProxyProvider: NEDNSProxyProvider, @unchecked Sendable {
    private let flowQueue = DispatchQueue(label: "com.stayfocused.dns-proxy.flows")
    private let policyLock = NSLock()
    private var policy: ProviderPolicy?
    private var sessions: [ObjectIdentifier: AnyObject] = [:]
    private var policyRegistryToken: UUID?
    private let logger = Logger(subsystem: PlatformConstants.dnsProxyBundleIdentifier, category: "provider")

    override func startProxy(
        options: [String: Any]? = nil,
        completionHandler: @escaping (Error?) -> Void
    ) {
        do {
            let bootstrapConfiguration = try DNSProxyBootstrapConfiguration(
                providerConfiguration: options
            )
            let loadedPolicy = ProviderPolicy(
                configuration: bootstrapConfiguration.configuration,
                runtimeState: bootstrapConfiguration.runtimeState,
                categoryDirectoryURL: ResourceLocator.categoryListsDirectory()
            )
            try loadedPolicy.validate()
            setPolicy(loadedPolicy)
            policyRegistryToken = LivePolicyRegistry.shared.register(loadedPolicy)
            logger.notice("DNS proxy started")
            completionHandler(nil)
        } catch {
            logger.error("DNS proxy failed to start: \(error.localizedDescription, privacy: .public)")
            completionHandler(error)
        }
    }

    override func stopProxy(
        with reason: NEProviderStopReason,
        completionHandler: @escaping () -> Void
    ) {
        LivePolicyRegistry.shared.unregister(policyRegistryToken)
        policyRegistryToken = nil
        flowQueue.sync {
            sessions.removeAll()
        }
        setPolicy(nil)
        completionHandler()
    }

    override func handleNewFlow(_ flow: NEAppProxyFlow) -> Bool {
        guard let policy = currentPolicy() else {
            return false
        }

        let identifier = ObjectIdentifier(flow)
        if let udpFlow = flow as? NEAppProxyUDPFlow {
            let session = UDPFlowSession(
                flow: udpFlow,
                policy: policy,
                queue: flowQueue,
                finishHandler: { [weak self] in
                    self?.sessions.removeValue(forKey: identifier)
                }
            )
            flowQueue.async { [weak self] in
                self?.sessions[identifier] = session
                session.start()
            }
            return true
        }

        if let tcpFlow = flow as? NEAppProxyTCPFlow {
            let session = TCPFlowSession(
                flow: tcpFlow,
                policy: policy,
                queue: flowQueue,
                finishHandler: { [weak self] in
                    self?.sessions.removeValue(forKey: identifier)
                }
            )
            flowQueue.async { [weak self] in
                self?.sessions[identifier] = session
                session.start()
            }
            return true
        }
        return false
    }

    private func currentPolicy() -> ProviderPolicy? {
        policyLock.lock()
        defer { policyLock.unlock() }
        return policy
    }

    private func setPolicy(_ policy: ProviderPolicy?) {
        policyLock.lock()
        self.policy = policy
        policyLock.unlock()
    }
}
