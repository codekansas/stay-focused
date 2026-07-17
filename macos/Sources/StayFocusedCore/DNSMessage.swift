import Foundation

public enum DNSMessageError: Error, Equatable, LocalizedError, Sendable {
    case truncated
    case responseInsteadOfQuery
    case queryHasNoQuestions
    case invalidLabel
    case compressionLoop

    public var errorDescription: String? {
        switch self {
        case .truncated:
            "The DNS message is truncated."
        case .responseInsteadOfQuery:
            "Expected a DNS query, but received a response."
        case .queryHasNoQuestions:
            "The DNS query has no questions."
        case .invalidLabel:
            "The DNS query contains an invalid domain label."
        case .compressionLoop:
            "The DNS query contains a compression-pointer loop."
        }
    }
}

public struct DNSQuestion: Equatable, Sendable {
    public let name: String
    public let type: UInt16
    public let queryClass: UInt16

    public init(name: String, type: UInt16, queryClass: UInt16) {
        self.name = name
        self.type = type
        self.queryClass = queryClass
    }
}

public struct DNSQuery: Equatable, Sendable {
    public let identifier: UInt16
    public let flags: UInt16
    public let questions: [DNSQuestion]

    let rawQuestionSection: Data

    public init(data: Data) throws {
        let bytes = [UInt8](data)
        guard bytes.count >= 12 else {
            throw DNSMessageError.truncated
        }

        identifier = Self.readUInt16(bytes, at: 0)
        flags = Self.readUInt16(bytes, at: 2)
        guard flags & 0x8000 == 0 else {
            throw DNSMessageError.responseInsteadOfQuery
        }

        let questionCount = Int(Self.readUInt16(bytes, at: 4))
        guard questionCount > 0 else {
            throw DNSMessageError.queryHasNoQuestions
        }

        var offset = 12
        var parsedQuestions: [DNSQuestion] = []
        parsedQuestions.reserveCapacity(questionCount)
        for _ in 0..<questionCount {
            let parsedName = try Self.parseName(bytes, offset: offset)
            offset = parsedName.nextOffset
            guard offset + 4 <= bytes.count else {
                throw DNSMessageError.truncated
            }
            parsedQuestions.append(
                DNSQuestion(
                    name: parsedName.name,
                    type: Self.readUInt16(bytes, at: offset),
                    queryClass: Self.readUInt16(bytes, at: offset + 2)
                )
            )
            offset += 4
        }

        questions = parsedQuestions
        rawQuestionSection = Data(bytes[12..<offset])
    }

    private static func parseName(
        _ bytes: [UInt8],
        offset initialOffset: Int
    ) throws -> (name: String, nextOffset: Int) {
        var cursor = initialOffset
        var nextOffset: Int?
        var labels: [String] = []
        var visitedOffsets = Set<Int>()
        var expandedLength = 1

        while true {
            guard cursor < bytes.count else {
                throw DNSMessageError.truncated
            }
            guard visitedOffsets.insert(cursor).inserted else {
                throw DNSMessageError.compressionLoop
            }

            let length = Int(bytes[cursor])
            if length == 0 {
                let resolvedNextOffset = nextOffset ?? cursor + 1
                return (labels.joined(separator: ".").lowercased(), resolvedNextOffset)
            }

            if length & 0xc0 == 0xc0 {
                guard cursor + 1 < bytes.count else {
                    throw DNSMessageError.truncated
                }
                let pointer = ((length & 0x3f) << 8) | Int(bytes[cursor + 1])
                guard pointer < bytes.count else {
                    throw DNSMessageError.truncated
                }
                nextOffset = nextOffset ?? cursor + 2
                cursor = pointer
                continue
            }

            guard length & 0xc0 == 0, length <= 63 else {
                throw DNSMessageError.invalidLabel
            }
            let labelStart = cursor + 1
            let labelEnd = labelStart + length
            guard labelEnd <= bytes.count,
                  let label = String(bytes: bytes[labelStart..<labelEnd], encoding: .utf8),
                  !label.isEmpty
            else {
                throw DNSMessageError.invalidLabel
            }

            expandedLength += length + 1
            guard expandedLength <= 255 else {
                throw DNSMessageError.invalidLabel
            }
            labels.append(label)
            cursor = labelEnd
        }
    }

    static func readUInt16(_ bytes: [UInt8], at offset: Int) -> UInt16 {
        UInt16(bytes[offset]) << 8 | UInt16(bytes[offset + 1])
    }
}

public enum DNSResponseBuilder {
    public static func nxdomain(for queryData: Data) throws -> Data {
        try errorResponse(for: queryData, responseCode: 3)
    }

    public static func serverFailure(for queryData: Data) throws -> Data {
        try errorResponse(for: queryData, responseCode: 2)
    }

    public static func formatError(for queryData: Data) -> Data {
        headerOnlyError(for: queryData, responseCode: 1)
    }

    public static func serverFailureForUnparsedMessage(_ queryData: Data) -> Data {
        headerOnlyError(for: queryData, responseCode: 2)
    }

    private static func errorResponse(
        for queryData: Data,
        responseCode: UInt16
    ) throws -> Data {
        let query = try DNSQuery(data: queryData)
        let responseFlags: UInt16 = 0x8000
            | (query.flags & 0x7800)
            | (query.flags & 0x0110)
            | 0x0080
            | responseCode

        var response = Data()
        response.reserveCapacity(12 + query.rawQuestionSection.count)
        append(query.identifier, to: &response)
        append(responseFlags, to: &response)
        append(UInt16(query.questions.count), to: &response)
        append(0, to: &response)
        append(0, to: &response)
        append(0, to: &response)
        response.append(query.rawQuestionSection)
        return response
    }

    private static func headerOnlyError(
        for queryData: Data,
        responseCode: UInt16
    ) -> Data {
        let bytes = [UInt8](queryData)
        let identifier = bytes.count >= 2
            ? UInt16(bytes[0]) << 8 | UInt16(bytes[1])
            : 0
        let requestFlags = bytes.count >= 4
            ? UInt16(bytes[2]) << 8 | UInt16(bytes[3])
            : 0
        let responseFlags: UInt16 = 0x8000
            | (requestFlags & 0x7800)
            | (requestFlags & 0x0110)
            | 0x0080
            | responseCode

        var response = Data()
        response.reserveCapacity(12)
        append(identifier, to: &response)
        append(responseFlags, to: &response)
        append(0, to: &response)
        append(0, to: &response)
        append(0, to: &response)
        append(0, to: &response)
        return response
    }

    private static func append(_ value: UInt16, to data: inout Data) {
        data.append(UInt8(value >> 8))
        data.append(UInt8(value & 0xff))
    }
}
