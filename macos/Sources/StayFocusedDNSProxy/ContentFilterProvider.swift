@preconcurrency import NetworkExtension
import Darwin
import Foundation
import Network
import OSLog
import StayFocusedCore
import StayFocusedPlatform

final class ContentFilterProvider: NEFilterDataProvider, @unchecked Sendable {
    private let logger = Logger(
        subsystem: PlatformConstants.dnsProxyBundleIdentifier,
        category: "content-filter"
    )
    private var policy: ProviderPolicy?

    override func startFilter(completionHandler: @escaping (Error?) -> Void) {
        do {
            let bootstrapConfiguration = try DNSProxyBootstrapConfiguration(
                providerConfiguration: filterConfiguration.vendorConfiguration
            )
            let loadedPolicy = ProviderPolicy(
                configuration: bootstrapConfiguration.configuration,
                runtimeState: bootstrapConfiguration.runtimeState,
                categoryDirectoryURL: ResourceLocator.categoryListsDirectory()
            )
            try loadedPolicy.validate()
            policy = loadedPolicy
            logger.notice("Network content filter started")
            completionHandler(nil)
        } catch {
            logger.error(
                "Network content filter failed to start: \(error.localizedDescription, privacy: .public)"
            )
            completionHandler(error)
        }
    }

    override func stopFilter(
        with reason: NEProviderStopReason,
        completionHandler: @escaping () -> Void
    ) {
        policy = nil
        completionHandler()
    }

    override func handleNewFlow(_ flow: NEFilterFlow) -> NEFilterNewFlowVerdict {
        guard let policy, policy.requiresHostnameInspection() else {
            return .allow()
        }

        if let hostname = flow.url?.host ?? (flow as? NEFilterSocketFlow)?.remoteHostname,
           policy.shouldBlock(hostname: hostname)
        {
            logger.notice("Blocked flow to \(hostname, privacy: .public)")
            return .drop()
        }

        guard let socketFlow = flow as? NEFilterSocketFlow else {
            return .allow()
        }
        let port = remotePort(of: socketFlow)
        if socketFlow.socketProtocol == IPPROTO_UDP, port == 443 {
            // Chrome otherwise hides HTTPS hostnames inside QUIC. Browsers retry over TCP.
            return .drop()
        }
        guard socketFlow.socketProtocol == IPPROTO_TCP,
              port == nil || port == 80 || port == 443
        else {
            return .allow()
        }

        let peekBytes = port == 80
            ? HTTPRequestHostParser.maximumInspectionBytes
            : TLSClientHelloServerNameParser.maximumInspectionBytes
        return .filterDataVerdict(
            withFilterInbound: false,
            peekInboundBytes: 0,
            filterOutbound: true,
            peekOutboundBytes: peekBytes
        )
    }

    override func handleOutboundData(
        from flow: NEFilterFlow,
        readBytesStartOffset offset: Int,
        readBytes: Data
    ) -> NEFilterDataVerdict {
        guard offset == 0, let policy, policy.requiresHostnameInspection() else {
            return .allow()
        }

        let port = (flow as? NEFilterSocketFlow).flatMap(remotePort)
        let result: HostnameInspectionResult
        let maximumBytes: Int
        if port == 80 {
            result = HTTPRequestHostParser.parse(readBytes)
            maximumBytes = HTTPRequestHostParser.maximumInspectionBytes
        } else {
            let tlsResult = TLSClientHelloServerNameParser.parse(readBytes)
            if tlsResult == .unavailable, port == nil {
                result = HTTPRequestHostParser.parse(readBytes)
                maximumBytes = HTTPRequestHostParser.maximumInspectionBytes
            } else {
                result = tlsResult
                maximumBytes = TLSClientHelloServerNameParser.maximumInspectionBytes
            }
        }

        switch result {
        case .hostname(let hostname):
            guard policy.shouldBlock(hostname: hostname) else {
                return .allow()
            }
            logger.notice("Blocked inspected flow to \(hostname, privacy: .public)")
            return .drop()
        case .incomplete where readBytes.count < maximumBytes:
            return NEFilterDataVerdict(passBytes: 0, peekBytes: maximumBytes)
        case .incomplete, .unavailable:
            return .allow()
        }
    }

    override func handleInboundData(
        from flow: NEFilterFlow,
        readBytesStartOffset offset: Int,
        readBytes: Data
    ) -> NEFilterDataVerdict {
        .allow()
    }

    override func handleInboundDataComplete(for flow: NEFilterFlow) -> NEFilterDataVerdict {
        .allow()
    }

    override func handleOutboundDataComplete(for flow: NEFilterFlow) -> NEFilterDataVerdict {
        .allow()
    }

    private func remotePort(of flow: NEFilterSocketFlow) -> UInt16? {
        guard case .hostPort(_, let port) = flow.remoteFlowEndpoint else {
            return nil
        }
        return port.rawValue
    }
}
