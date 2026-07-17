@preconcurrency import Network
@preconcurrency import NetworkExtension
import Foundation
import OSLog
import StayFocusedCore
import StayFocusedPlatform

final class TCPFlowSession: @unchecked Sendable {
    private static let totalUpstreamBudgetMilliseconds = 4_000
    private let flow: NEAppProxyTCPFlow
    private let policy: ProviderPolicy
    private let queue: DispatchQueue
    private let finishHandler: @Sendable () -> Void
    private var inputBuffer = Data()
    private var pendingResponses: [Int: Data] = [:]
    private var upstreamConnections: [Int: NWConnection] = [:]
    private var upstreamTimeouts: [Int: DispatchWorkItem] = [:]
    private var nextRequestSequence = 0
    private var nextResponseSequence = 0
    private var writeInProgress = false
    private var finished = false
    private let logger = Logger(subsystem: PlatformConstants.dnsProxyBundleIdentifier, category: "tcp")

    init(
        flow: NEAppProxyTCPFlow,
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
                self.readFromClient()
            }
        }
    }

    private func readFromClient() {
        guard !finished else {
            return
        }
        flow.readData { [weak self] data, error in
            guard let self else {
                return
            }
            self.queue.async {
                if let error {
                    self.finish(error: error)
                    return
                }
                guard let data, !data.isEmpty else {
                    self.finish(error: nil)
                    return
                }
                self.inputBuffer.append(data)
                self.consumeQueries()
                self.readFromClient()
            }
        }
    }

    private func consumeQueries() {
        while inputBuffer.count >= 2 {
            let messageLength = Int(inputBuffer[inputBuffer.startIndex]) << 8
                | Int(inputBuffer[inputBuffer.index(after: inputBuffer.startIndex)])
            guard messageLength > 0, inputBuffer.count >= messageLength + 2 else {
                return
            }

            let messageStart = inputBuffer.index(inputBuffer.startIndex, offsetBy: 2)
            let messageEnd = inputBuffer.index(messageStart, offsetBy: messageLength)
            let query = Data(inputBuffer[messageStart..<messageEnd])
            inputBuffer.removeSubrange(inputBuffer.startIndex..<messageEnd)

            let sequence = nextRequestSequence
            nextRequestSequence += 1
            switch policy.decision(for: query) {
            case .block(let response):
                receive(response: response, sequence: sequence)
            case .forward(let upstreamServers):
                forward(query, sequence: sequence, to: upstreamServers)
            }
        }
    }

    private func forward(_ query: Data, sequence: Int, to servers: [String]) {
        attemptForward(query, sequence: sequence, servers: servers, serverIndex: 0)
    }

    private func attemptForward(
        _ query: Data,
        sequence: Int,
        servers: [String],
        serverIndex: Int
    ) {
        guard servers.indices.contains(serverIndex) else {
            do {
                receive(
                    response: try DNSResponseBuilder.serverFailure(for: query),
                    sequence: sequence
                )
            } catch {
                finish(error: error)
            }
            return
        }

        let port = NWEndpoint.Port(rawValue: 53)!
        let connection = NWConnection(
            host: NWEndpoint.Host(servers[serverIndex]),
            port: port,
            using: .tcp
        )
        upstreamConnections[sequence] = connection
        connection.stateUpdateHandler = { [weak self, weak connection] state in
            guard let self, let connection else {
                return
            }
            guard self.upstreamConnections[sequence] === connection else {
                return
            }
            switch state {
            case .ready:
                connection.send(
                    content: Self.frame(query),
                    completion: .contentProcessed { [weak self] error in
                        guard let self else {
                            return
                        }
                        if let error {
                            self.failUpstream(
                                query: query,
                                sequence: sequence,
                                servers: servers,
                                serverIndex: serverIndex,
                                connection: connection,
                                error: error
                            )
                            return
                        }
                        self.receiveUpstreamMessage(
                            connection: connection,
                            sequence: sequence,
                            query: query,
                            servers: servers,
                            serverIndex: serverIndex,
                            buffer: Data()
                        )
                    }
                )
            case .failed(let error):
                self.failUpstream(
                    query: query,
                    sequence: sequence,
                    servers: servers,
                    serverIndex: serverIndex,
                    connection: connection,
                    error: error
                )
            case .cancelled:
                if self.upstreamConnections[sequence] === connection {
                    self.removeUpstreamConnection(sequence: sequence)
                }
            default:
                break
            }
        }
        connection.start(queue: queue)

        let timeout = DispatchWorkItem { [weak self, weak connection] in
            guard let self, let connection,
                  self.upstreamConnections[sequence] === connection
            else {
                return
            }
            self.failUpstream(
                query: query,
                sequence: sequence,
                servers: servers,
                serverIndex: serverIndex,
                connection: connection,
                error: DNSProxyError.upstreamTimeout
            )
        }
        upstreamTimeouts[sequence] = timeout
        let attemptMilliseconds = max(
            500,
            Self.totalUpstreamBudgetMilliseconds / max(1, servers.count)
        )
        queue.asyncAfter(
            deadline: .now() + .milliseconds(attemptMilliseconds),
            execute: timeout
        )
    }

    private func receiveUpstreamMessage(
        connection: NWConnection,
        sequence: Int,
        query: Data,
        servers: [String],
        serverIndex: Int,
        buffer: Data
    ) {
        connection.receive(minimumIncompleteLength: 1, maximumLength: 65_537) {
            [weak self, weak connection] data, _, isComplete, error in
            guard let self, let connection else {
                return
            }
            self.queue.async {
                guard self.upstreamConnections[sequence] === connection else {
                    return
                }
                var nextBuffer = buffer
                if let data {
                    nextBuffer.append(data)
                }
                if nextBuffer.count >= 2 {
                    let length = Int(nextBuffer[nextBuffer.startIndex]) << 8
                        | Int(nextBuffer[nextBuffer.index(after: nextBuffer.startIndex)])
                    if nextBuffer.count >= length + 2 {
                        let start = nextBuffer.index(nextBuffer.startIndex, offsetBy: 2)
                        let end = nextBuffer.index(start, offsetBy: length)
                        self.removeUpstreamConnection(sequence: sequence)
                        self.receive(response: Data(nextBuffer[start..<end]), sequence: sequence)
                        return
                    }
                }
                if let error {
                    self.failUpstream(
                        query: query,
                        sequence: sequence,
                        servers: servers,
                        serverIndex: serverIndex,
                        connection: connection,
                        error: error
                    )
                } else if isComplete {
                    self.failUpstream(
                        query: query,
                        sequence: sequence,
                        servers: servers,
                        serverIndex: serverIndex,
                        connection: connection,
                        error: DNSProxyError.truncatedTCPResponse
                    )
                } else {
                    self.receiveUpstreamMessage(
                        connection: connection,
                        sequence: sequence,
                        query: query,
                        servers: servers,
                        serverIndex: serverIndex,
                        buffer: nextBuffer
                    )
                }
            }
        }
    }

    private func receive(response: Data, sequence: Int) {
        pendingResponses[sequence] = Self.frame(response)
        flushResponses()
    }

    private func flushResponses() {
        guard !writeInProgress, let response = pendingResponses[nextResponseSequence] else {
            return
        }
        pendingResponses.removeValue(forKey: nextResponseSequence)
        writeInProgress = true
        flow.write(response) { [weak self] error in
            guard let self else {
                return
            }
            self.queue.async {
                self.writeInProgress = false
                if let error {
                    self.finish(error: error)
                    return
                }
                self.nextResponseSequence += 1
                self.flushResponses()
            }
        }
    }

    private func failUpstream(
        query: Data,
        sequence: Int,
        servers: [String],
        serverIndex: Int,
        connection: NWConnection,
        error: Error
    ) {
        guard upstreamConnections[sequence] === connection else {
            return
        }
        logger.error(
            "TCP upstream \(serverIndex + 1, privacy: .public) failed: \(error.localizedDescription, privacy: .public)"
        )
        removeUpstreamConnection(sequence: sequence)
        attemptForward(
            query,
            sequence: sequence,
            servers: servers,
            serverIndex: serverIndex + 1
        )
    }

    private func removeUpstreamConnection(sequence: Int) {
        upstreamTimeouts.removeValue(forKey: sequence)?.cancel()
        upstreamConnections.removeValue(forKey: sequence)?.cancel()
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

    private static func frame(_ message: Data) -> Data {
        var framed = Data()
        let length = UInt16(message.count)
        framed.append(UInt8(length >> 8))
        framed.append(UInt8(length & 0xff))
        framed.append(message)
        return framed
    }
}

private enum DNSProxyError: Error, LocalizedError {
    case truncatedTCPResponse
    case upstreamTimeout

    var errorDescription: String? {
        switch self {
        case .truncatedTCPResponse:
            "The upstream DNS server returned a truncated TCP response."
        case .upstreamTimeout:
            "The upstream DNS request timed out."
        }
    }
}
