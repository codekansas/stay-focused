import Foundation
import StayFocusedPlatform

private final class NativeMessagingBridge {
    private let input = FileHandle.standardInput
    private let output = FileHandle.standardOutput
    private let decoder = JSONDecoder()
    private let encoder = JSONEncoder()

    func run() {
        while true {
            let message: Data
            do {
                guard let nextMessage = try readMessage() else {
                    return
                }
                message = nextMessage
            } catch {
                try? write(.failure(error))
                return
            }
            let response: NativeBridgeResponse
            do {
                let request = try decoder.decode(NativeBridgeRequest.self, from: message)
                response = try NativeBridgeService.live().handle(request)
            } catch {
                response = .failure(error)
            }
            do {
                try write(response)
            } catch {
                return
            }
        }
    }

    private func readMessage() throws -> Data? {
        guard let header = try readExactly(byteCount: 4) else {
            return nil
        }
        let bytes = [UInt8](header)
        let length = UInt32(bytes[0])
            | UInt32(bytes[1]) << 8
            | UInt32(bytes[2]) << 16
            | UInt32(bytes[3]) << 24
        guard length > 0, length <= 1_048_576 else {
            throw BridgeError.invalidMessageLength(length)
        }
        return try readExactly(byteCount: Int(length))
    }

    private func readExactly(byteCount: Int) throws -> Data? {
        var result = Data()
        while result.count < byteCount {
            guard let chunk = try input.read(upToCount: byteCount - result.count), !chunk.isEmpty else {
                return result.isEmpty ? nil : result
            }
            result.append(chunk)
        }
        return result
    }

    private func write(_ response: NativeBridgeResponse) throws {
        let data = try encoder.encode(response)
        let length = UInt32(data.count)
        let header = Data([
            UInt8(length & 0xff),
            UInt8((length >> 8) & 0xff),
            UInt8((length >> 16) & 0xff),
            UInt8((length >> 24) & 0xff),
        ])
        try output.write(contentsOf: header)
        try output.write(contentsOf: data)
    }
}

private enum BridgeError: Error, LocalizedError {
    case invalidMessageLength(UInt32)

    var errorDescription: String? {
        switch self {
        case .invalidMessageLength(let length):
            "Invalid native-message length: \(length) bytes."
        }
    }
}

NativeMessagingBridge().run()
