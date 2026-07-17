@preconcurrency import Network
@preconcurrency import NetworkExtension
import Foundation
import OSLog
import StayFocusedCore
import StayFocusedPlatform

final class UDPFlowSession: @unchecked Sendable {
    private static let totalUpstreamBudgetMilliseconds = 4_000
    private let flow: NEAppProxyUDPFlow
    private let policy: ProviderPolicy
    private let queue: DispatchQueue
    private let finishHandler: @Sendable () -> Void
    private var upstreamConnections: [UUID: NWConnection] = [:]
    private var upstreamTimeouts: [UUID: DispatchWorkItem] = [:]
    private var finished = false
    private let logger = Logger(subsystem: PlatformConstants.dnsProxyBundleIdentifier, category: "udp")

    init(
        flow: NEAppProxyUDPFlow,
        policy: ProviderPolicy,
        queue: DispatchQueue,
        finishHandler: @escaping @Sendable () -> Void
    ) {
        self.flow = flow
        self.policy = policy
        self.queue = queue
        self.finishHandler = finishHandler
    }

    func start() {
        flow.open(withLocalFlowEndpoint: nil) { [weak self] error in
            guard let self else {
                return
            }
            self.queue.async {
                if let error {
                    self.finish(error: error)
                    return
                }
                self.readDatagrams()
            }
        }
    }

    private func readDatagrams() {
        guard !finished else {
            return
        }
        flow.readDatagrams { [weak self] datagrams, error in
            guard let self else {
                return
            }
            self.queue.async {
                if let error {
                    self.finish(error: error)
                    return
                }
                guard let datagrams else {
                    self.finish(error: nil)
                    return
                }
                for (datagram, sourceEndpoint) in datagrams {
                    self.handle(datagram: datagram, sourceEndpoint: sourceEndpoint)
                }
                self.readDatagrams()
            }
        }
    }

    private func handle(datagram: Data, sourceEndpoint: NWEndpoint) {
        switch policy.decision(for: datagram) {
        case .block(let response):
            write(response, sourceEndpoint: sourceEndpoint)
        case .forward(let upstreamServers):
            forward(datagram, to: upstreamServers, sourceEndpoint: sourceEndpoint)
        }
    }

    private func write(_ datagram: Data, sourceEndpoint: NWEndpoint) {
        Task { [weak self, flow] in
            do {
                try await flow.writeDatagrams([(datagram, sourceEndpoint)])
            } catch {
                self?.logger.error("Writing UDP response failed: \(error.localizedDescription, privacy: .public)")
            }
        }
    }

    private func forward(
        _ query: Data,
        to servers: [String],
        sourceEndpoint: NWEndpoint
    ) {
        attemptForward(query, servers: servers, serverIndex: 0, sourceEndpoint: sourceEndpoint)
    }

    private func attemptForward(
        _ query: Data,
        servers: [String],
        serverIndex: Int,
        sourceEndpoint: NWEndpoint
    ) {
        guard servers.indices.contains(serverIndex) else {
            do {
                write(try DNSResponseBuilder.serverFailure(for: query), sourceEndpoint: sourceEndpoint)
            } catch {
                logger.error("Building UDP SERVFAIL failed: \(error.localizedDescription, privacy: .public)")
            }
            return
        }

        let requestID = UUID()
        let port = NWEndpoint.Port(rawValue: 53)!
        let connection = NWConnection(
            host: NWEndpoint.Host(servers[serverIndex]),
            port: port,
            using: .udp
        )
        upstreamConnections[requestID] = connection
        connection.stateUpdateHandler = { [weak self, weak connection] state in
            guard let self, let connection else {
                return
            }
            guard self.upstreamConnections[requestID] === connection else {
                return
            }
            switch state {
            case .ready:
                connection.send(content: query, completion: .contentProcessed { [weak self] error in
                    guard let self else {
                        return
                    }
                    if let error {
                        self.failUpstream(
                            requestID: requestID,
                            query: query,
                            servers: servers,
                            serverIndex: serverIndex,
                            sourceEndpoint: sourceEndpoint,
                            error: error
                        )
                        return
                    }
                    connection.receiveMessage { [weak self] data, _, _, error in
                        guard let self else {
                            return
                        }
                        guard self.upstreamConnections[requestID] === connection else {
                            return
                        }
                        if let data {
                            self.removeUpstreamConnection(requestID)
                            self.write(data, sourceEndpoint: sourceEndpoint)
                        } else {
                            self.failUpstream(
                                requestID: requestID,
                                query: query,
                                servers: servers,
                                serverIndex: serverIndex,
                                sourceEndpoint: sourceEndpoint,
                                error: error ?? DNSProxyError.emptyUDPResponse
                            )
                        }
                    }
                })
            case .failed(let error):
                self.failUpstream(
                    requestID: requestID,
                    query: query,
                    servers: servers,
                    serverIndex: serverIndex,
                    sourceEndpoint: sourceEndpoint,
                    error: error
                )
            case .cancelled:
                self.removeUpstreamConnection(requestID)
            default:
                break
            }
        }
        connection.start(queue: queue)

        let timeout = DispatchWorkItem { [weak self, weak connection] in
            guard let self, let connection,
                  self.upstreamConnections[requestID] === connection
            else {
                return
            }
            self.failUpstream(
                requestID: requestID,
                query: query,
                servers: servers,
                serverIndex: serverIndex,
                sourceEndpoint: sourceEndpoint,
                error: DNSProxyError.upstreamTimeout
            )
        }
        upstreamTimeouts[requestID] = timeout
        let attemptMilliseconds = max(
            500,
            Self.totalUpstreamBudgetMilliseconds / max(1, servers.count)
        )
        queue.asyncAfter(
            deadline: .now() + .milliseconds(attemptMilliseconds),
            execute: timeout
        )
    }

    private func failUpstream(
        requestID: UUID,
        query: Data,
        servers: [String],
        serverIndex: Int,
        sourceEndpoint: NWEndpoint,
        error: Error
    ) {
        guard upstreamConnections[requestID] != nil else {
            return
        }
        logger.error(
            "UDP upstream \(serverIndex + 1, privacy: .public) failed: \(error.localizedDescription, privacy: .public)"
        )
        removeUpstreamConnection(requestID)
        attemptForward(
            query,
            servers: servers,
            serverIndex: serverIndex + 1,
            sourceEndpoint: sourceEndpoint
        )
    }

    private func removeUpstreamConnection(_ requestID: UUID) {
        upstreamTimeouts.removeValue(forKey: requestID)?.cancel()
        upstreamConnections.removeValue(forKey: requestID)?.cancel()
    }

    private func finish(error: Error?) {
        guard !finished else {
            return
        }
        finished = true
        upstreamConnections.values.forEach { $0.cancel() }
        upstreamConnections.removeAll()
        upstreamTimeouts.values.forEach { $0.cancel() }
        upstreamTimeouts.removeAll()
        flow.closeReadWithError(error)
        flow.closeWriteWithError(error)
        finishHandler()
    }
}

private enum DNSProxyError: Error, LocalizedError {
    case emptyUDPResponse
    case upstreamTimeout

    var errorDescription: String? {
        switch self {
        case .emptyUDPResponse:
            "The upstream DNS server returned an empty UDP response."
        case .upstreamTimeout:
            "The upstream DNS request timed out."
        }
    }
}
