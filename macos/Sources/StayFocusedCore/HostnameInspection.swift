import Foundation

public enum HostnameInspectionResult: Equatable, Sendable {
    case hostname(String)
    case incomplete
    case unavailable
}

public enum TLSClientHelloServerNameParser {
    public static let maximumInspectionBytes = 32_768

    public static func parse(_ data: Data) -> HostnameInspectionResult {
        let bytes = [UInt8](data.prefix(maximumInspectionBytes))
        var recordOffset = 0
        var handshakeBytes = [UInt8]()

        while recordOffset < bytes.count {
            guard bytes.count - recordOffset >= 5 else {
                return data.count >= maximumInspectionBytes ? .unavailable : .incomplete
            }
            guard bytes[recordOffset] == 0x16 else {
                return .unavailable
            }

            let recordLength = Int(bytes[recordOffset + 3]) << 8
                | Int(bytes[recordOffset + 4])
            let recordEnd = recordOffset + 5 + recordLength
            guard recordEnd <= bytes.count else {
                return data.count >= maximumInspectionBytes ? .unavailable : .incomplete
            }

            handshakeBytes.append(contentsOf: bytes[(recordOffset + 5)..<recordEnd])
            if handshakeBytes.count >= 4 {
                guard handshakeBytes[0] == 0x01 else {
                    return .unavailable
                }
                let helloLength = Int(handshakeBytes[1]) << 16
                    | Int(handshakeBytes[2]) << 8
                    | Int(handshakeBytes[3])
                guard helloLength <= maximumInspectionBytes else {
                    return .unavailable
                }
                if handshakeBytes.count >= helloLength + 4 {
                    return parseClientHelloBody(
                        Array(handshakeBytes[4..<(helloLength + 4)])
                    )
                }
            }

            recordOffset = recordEnd
        }

        return data.count >= maximumInspectionBytes ? .unavailable : .incomplete
    }

    private static func parseClientHelloBody(_ bytes: [UInt8]) -> HostnameInspectionResult {
        var cursor = ByteCursor(bytes: bytes)
        guard cursor.skip(2 + 32),
              let sessionIDLength = cursor.readUInt8(),
              cursor.skip(Int(sessionIDLength)),
              let cipherSuitesLength = cursor.readUInt16(),
              cursor.skip(Int(cipherSuitesLength)),
              let compressionMethodsLength = cursor.readUInt8(),
              cursor.skip(Int(compressionMethodsLength))
        else {
            return .unavailable
        }

        guard cursor.remaining > 0,
              let extensionsLength = cursor.readUInt16(),
              let extensionBytes = cursor.readBytes(count: Int(extensionsLength))
        else {
            return .unavailable
        }

        var extensions = ByteCursor(bytes: extensionBytes)
        while extensions.remaining > 0 {
            guard let extensionType = extensions.readUInt16(),
                  let extensionLength = extensions.readUInt16(),
                  let payload = extensions.readBytes(count: Int(extensionLength))
            else {
                return .unavailable
            }
            guard extensionType == 0 else {
                continue
            }
            return parseServerNameExtension(payload)
        }
        return .unavailable
    }

    private static func parseServerNameExtension(
        _ bytes: [UInt8]
    ) -> HostnameInspectionResult {
        var cursor = ByteCursor(bytes: bytes)
        guard let listLength = cursor.readUInt16(),
              let listBytes = cursor.readBytes(count: Int(listLength))
        else {
            return .unavailable
        }

        var names = ByteCursor(bytes: listBytes)
        while names.remaining > 0 {
            guard let nameType = names.readUInt8(),
                  let nameLength = names.readUInt16(),
                  let nameBytes = names.readBytes(count: Int(nameLength))
            else {
                return .unavailable
            }
            guard nameType == 0,
                  let rawHostname = String(bytes: nameBytes, encoding: .ascii),
                  let hostname = try? DomainNormalizer.normalize(rawHostname)
            else {
                continue
            }
            return .hostname(hostname)
        }
        return .unavailable
    }
}

public enum HTTPRequestHostParser {
    public static let maximumInspectionBytes = 16_384

    public static func parse(_ data: Data) -> HostnameInspectionResult {
        let inspectedData = data.prefix(maximumInspectionBytes)
        guard let request = String(data: inspectedData, encoding: .utf8) else {
            return .unavailable
        }
        guard let headerEnd = request.range(of: "\r\n\r\n") else {
            return data.count >= maximumInspectionBytes ? .unavailable : .incomplete
        }

        let lines = request[..<headerEnd.lowerBound].components(separatedBy: "\r\n")
        guard let requestLine = lines.first,
              requestLine.split(separator: " ").count >= 3,
              requestLine.contains(" HTTP/")
        else {
            return .unavailable
        }

        for line in lines.dropFirst() {
            guard let separator = line.firstIndex(of: ":") else {
                continue
            }
            let name = line[..<separator]
            guard name.caseInsensitiveCompare("Host") == .orderedSame else {
                continue
            }
            let value = line[line.index(after: separator)...]
                .trimmingCharacters(in: .whitespacesAndNewlines)
            guard let hostname = try? DomainNormalizer.normalize(value) else {
                return .unavailable
            }
            return .hostname(hostname)
        }
        return .unavailable
    }
}

private struct ByteCursor {
    let bytes: [UInt8]
    private(set) var offset = 0

    var remaining: Int {
        bytes.count - offset
    }

    mutating func readUInt8() -> UInt8? {
        guard remaining >= 1 else {
            return nil
        }
        defer { offset += 1 }
        return bytes[offset]
    }

    mutating func readUInt16() -> UInt16? {
        guard remaining >= 2 else {
            return nil
        }
        defer { offset += 2 }
        return UInt16(bytes[offset]) << 8 | UInt16(bytes[offset + 1])
    }

    mutating func readBytes(count: Int) -> [UInt8]? {
        guard count >= 0, remaining >= count else {
            return nil
        }
        defer { offset += count }
        return Array(bytes[offset..<(offset + count)])
    }

    mutating func skip(_ count: Int) -> Bool {
        guard count >= 0, remaining >= count else {
            return false
        }
        offset += count
        return true
    }
}
