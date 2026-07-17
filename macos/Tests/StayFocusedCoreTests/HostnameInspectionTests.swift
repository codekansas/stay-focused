import Foundation
import Testing
@testable import StayFocusedCore

@Suite
struct HostnameInspectionTests {
    @Test
    func parsesServerNameFromTLSClientHello() {
        let clientHello = makeTLSClientHello(hostname: "WWW.LinkedIn.COM")

        #expect(
            TLSClientHelloServerNameParser.parse(clientHello)
                == .hostname("linkedin.com")
        )
    }

    @Test
    func parsesClientHelloAcrossTLSRecords() {
        let clientHello = [UInt8](makeTLSClientHello(hostname: "api.linkedin.com"))
        let handshake = Array(clientHello.dropFirst(5))
        let splitOffset = 24
        let fragmented = Data(
            tlsRecord(payload: Array(handshake[..<splitOffset]))
                + tlsRecord(payload: Array(handshake[splitOffset...]))
        )

        #expect(
            TLSClientHelloServerNameParser.parse(fragmented)
                == .hostname("api.linkedin.com")
        )
    }

    @Test
    func reportsIncompleteAndNonTLSData() {
        let clientHello = makeTLSClientHello(hostname: "linkedin.com")

        #expect(TLSClientHelloServerNameParser.parse(clientHello.dropLast()) == .incomplete)
        #expect(
            TLSClientHelloServerNameParser.parse(Data("GET / HTTP/1.1\r\n".utf8))
                == .unavailable
        )
    }

    @Test
    func parsesHTTPHostHeader() {
        let request = Data(
            "GET /feed HTTP/1.1\r\nHost: www.LinkedIn.com:80\r\nAccept: */*\r\n\r\n".utf8
        )

        #expect(HTTPRequestHostParser.parse(request) == .hostname("linkedin.com"))
        #expect(
            HTTPRequestHostParser.parse(Data("GET / HTTP/1.1\r\nHost: lin".utf8))
                == .incomplete
        )
    }
}

private func makeTLSClientHello(hostname: String) -> Data {
    let hostnameBytes = Array(hostname.utf8)
    let serverName = [UInt8(0)] + uint16(hostnameBytes.count) + hostnameBytes
    let serverNameList = uint16(serverName.count) + serverName
    let serverNameExtension = [UInt8(0), 0] + uint16(serverNameList.count) + serverNameList
    let extensions = serverNameExtension

    let body = [UInt8(0x03), 0x03]
        + Array(repeating: UInt8(0), count: 32)
        + [0]
        + uint16(2) + [0x13, 0x01]
        + [1, 0]
        + uint16(extensions.count) + extensions
    let handshake = [UInt8(0x01)] + uint24(body.count) + body
    return Data(tlsRecord(payload: handshake))
}

private func tlsRecord(payload: [UInt8]) -> [UInt8] {
    [0x16, 0x03, 0x01] + uint16(payload.count) + payload
}

private func uint16(_ value: Int) -> [UInt8] {
    [UInt8((value >> 8) & 0xff), UInt8(value & 0xff)]
}

private func uint24(_ value: Int) -> [UInt8] {
    [
        UInt8((value >> 16) & 0xff),
        UInt8((value >> 8) & 0xff),
        UInt8(value & 0xff),
    ]
}
