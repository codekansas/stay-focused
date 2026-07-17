import Foundation
import Testing
@testable import StayFocusedCore

@Suite
struct StayFocusedConfigurationTests {
    @Test
    func configurationDecodesPartialDocumentWithDefaults() throws {
        let data = Data(#"{"blockedSites":["Example.COM"]}"#.utf8)
        let configuration = try JSONDecoder().decode(StayFocusedConfiguration.self, from: data)

        #expect(configuration.version == 1)
        #expect(configuration.blockingEnabled)
        #expect(configuration.blockedSites == ["Example.COM"])
        #expect(configuration.cooldownSeconds == 120)
        #expect(configuration.pauseSeconds == 600)
        #expect(configuration.upstreamDNSServers == ["1.1.1.1", "1.0.0.1"])
    }

    @Test
    func canonicalizationNormalizesAndDeduplicatesValues() throws {
        let configuration = StayFocusedConfiguration(
            blockedSites: [" https://WWW.Example.com/path ", "example.com"],
            blockedCategories: ["Social-Networks", " social-networks "],
            upstreamDNSServers: [" 1.1.1.1 ", "1.1.1.1"]
        )

        let canonical = try configuration.canonicalized()

        #expect(canonical.blockedSites == ["example.com"])
        #expect(canonical.blockedCategories == ["social-networks"])
        #expect(canonical.upstreamDNSServers == ["1.1.1.1"])
    }

    @Test
    func invalidTimingIsRejected() {
        do {
            _ = try StayFocusedConfiguration(cooldownSeconds: -1).canonicalized()
            Issue.record("Expected a negative cooldown to be rejected.")
        } catch {
            #expect(error as? ConfigurationError == .invalidCooldown(-1))
        }

        do {
            _ = try StayFocusedConfiguration(pauseSeconds: 0).canonicalized()
            Issue.record("Expected a zero pause duration to be rejected.")
        } catch {
            #expect(error as? ConfigurationError == .invalidPauseDuration(0))
        }
    }

    @Test
    func rejectsUnknownVersionsCategoriesAndDNSHostnames() {
        let versionData = Data(#"{"version":2}"#.utf8)
        #expect(throws: DecodingError.self) {
            try JSONDecoder().decode(StayFocusedConfiguration.self, from: versionData)
        }

        do {
            _ = try StayFocusedConfiguration(blockedCategories: ["unknown"]).canonicalized()
            Issue.record("Expected an unknown category to be rejected.")
        } catch {
            #expect(error as? ConfigurationError == .unsupportedCategory("unknown"))
        }

        do {
            _ = try StayFocusedConfiguration(upstreamDNSServers: ["dns.example.com"])
                .canonicalized()
            Issue.record("Expected an upstream DNS hostname to be rejected.")
        } catch {
            #expect(
                error as? ConfigurationError
                    == .invalidUpstreamDNSServer("dns.example.com")
            )
        }
    }

    @Test
    func acceptsIPv6UpstreamServer() throws {
        let configuration = try StayFocusedConfiguration(
            upstreamDNSServers: ["2606:4700:4700::1111"]
        ).canonicalized()

        #expect(configuration.upstreamDNSServers == ["2606:4700:4700::1111"])
    }

    @Test
    func enforcesGeneratedContractLimits() {
        #expect(throws: ConfigurationError.invalidCooldown(86_401)) {
            try StayFocusedConfiguration(cooldownSeconds: 86_401).canonicalized()
        }
        #expect(throws: ConfigurationError.invalidPauseDuration(86_401)) {
            try StayFocusedConfiguration(pauseSeconds: 86_401).canonicalized()
        }
        #expect(throws: ConfigurationError.tooManyUpstreamDNSServers(5)) {
            try StayFocusedConfiguration(
                upstreamDNSServers: ["1.1.1.1", "1.0.0.1", "8.8.8.8", "8.8.4.4", "9.9.9.9"]
            ).canonicalized()
        }
    }

    @Test
    func configurationPatchChangesOnlySpecifiedFields() throws {
        let baseline = StayFocusedConfiguration(
            blockedSites: ["example.com"],
            blockedCategories: ["dating"],
            cooldownSeconds: 120
        )
        let patched = try StayFocusedConfigurationPatch(
            blockedSites: ["linkedin.com"],
            cooldownSeconds: 300
        ).applying(to: baseline)

        #expect(patched.blockedSites == ["linkedin.com"])
        #expect(patched.blockedCategories == ["dating"])
        #expect(patched.cooldownSeconds == 300)
        #expect(patched.pauseSeconds == baseline.pauseSeconds)
    }
}

@Suite
struct DomainMatcherTests {
    @Test
    func domainNormalizationAcceptsURLsAndWildcards() throws {
        #expect(try DomainNormalizer.normalize("*.WWW.LinkedIn.com.") == "linkedin.com")
        #expect(
            try DomainNormalizer.normalize("https://news.ycombinator.com/item?id=1")
                == "news.ycombinator.com"
        )
    }

    @Test
    func matcherIncludesSubdomainsButNotLookalikes() {
        let matcher = DomainMatcher(domains: ["x.com", "twitter.com"])

        #expect(matcher.matches("x.com"))
        #expect(matcher.matches("api.x.com."))
        #expect(matcher.matches("mobile.twitter.com"))
        #expect(!matcher.matches("notx.com"))
        #expect(!matcher.matches("x.com.example.org"))
    }

    @Test
    func invalidDomainsAreExcluded() {
        let matcher = DomainMatcher(domains: ["", "valid.example", "bad..example"])

        #expect(matcher.domains == ["valid.example"])
    }
}

@Suite
struct CategoryListLoaderTests {
    @Test
    func loaderReadsDomainAndHostsFormats() throws {
        let directoryURL = try makeTemporaryDirectory()
        defer { try? FileManager.default.removeItem(at: directoryURL) }
        let contents = """
        # category comment
        example.com
        0.0.0.0 www.social.example api.social.example # inline comment
        invalid..example

        """
        try Data(contents.utf8).write(
            to: directoryURL.appendingPathComponent("social-networks.txt")
        )

        let domains = try CategoryListLoader(directoryURL: directoryURL)
            .load(categoryIDs: ["social-networks", "social-networks"])

        #expect(domains == ["example.com", "social.example", "api.social.example"])
    }

    @Test
    func loaderRejectsTraversalCategory() throws {
        let directoryURL = try makeTemporaryDirectory()
        defer { try? FileManager.default.removeItem(at: directoryURL) }

        do {
            _ = try CategoryListLoader(directoryURL: directoryURL).load(categoryID: "../private")
            Issue.record("Expected traversal in a category identifier to be rejected.")
        } catch {
            #expect(error as? CategoryListError == .invalidCategoryID("../private"))
        }
    }
}

@Suite
struct DNSMessageTests {
    @Test
    func parsesQueryAndBuildsNXDomainResponse() throws {
        let queryData = Self.queryData(identifier: 0x1234, name: "www.example.com")
        let query = try DNSQuery(data: queryData)

        #expect(query.identifier == 0x1234)
        #expect(query.flags == 0x0100)
        #expect(
            query.questions == [DNSQuestion(name: "www.example.com", type: 1, queryClass: 1)]
        )

        let response = try DNSResponseBuilder.nxdomain(for: queryData)
        let bytes = [UInt8](response)
        #expect(Array(bytes[0..<12]) == [
            0x12, 0x34,
            0x81, 0x83,
            0x00, 0x01,
            0x00, 0x00,
            0x00, 0x00,
            0x00, 0x00,
        ])
        #expect(response.dropFirst(12) == queryData.dropFirst(12))

        let serverFailure = try DNSResponseBuilder.serverFailure(for: queryData)
        let serverFailureBytes = [UInt8](serverFailure)
        #expect(serverFailureBytes[2] == 0x81)
        #expect(serverFailureBytes[3] == 0x82)
        #expect(serverFailure.dropFirst(12) == queryData.dropFirst(12))

        let malformed = Data([0xab, 0xcd, 0x01, 0x00])
        let formatError = [UInt8](DNSResponseBuilder.formatError(for: malformed))
        #expect(formatError.count == 12)
        #expect(Array(formatError[0..<4]) == [0xab, 0xcd, 0x81, 0x81])
    }

    @Test
    func parsesCompressedQuestionName() throws {
        var data = Self.queryData(identifier: 1, name: "example.com", questionCount: 2)
        data.append(contentsOf: [0xc0, 0x0c, 0x00, 0x1c, 0x00, 0x01])

        let query = try DNSQuery(data: data)

        #expect(query.questions.count == 2)
        #expect(query.questions[1] == DNSQuestion(name: "example.com", type: 28, queryClass: 1))
    }

    @Test
    func rejectsCompressionLoop() {
        let data = Data([
            0x00, 0x01, 0x01, 0x00,
            0x00, 0x01, 0x00, 0x00,
            0x00, 0x00, 0x00, 0x00,
            0xc0, 0x0c, 0x00, 0x01, 0x00, 0x01,
        ])

        do {
            _ = try DNSQuery(data: data)
            Issue.record("Expected a compression-pointer loop to be rejected.")
        } catch {
            #expect(error as? DNSMessageError == .compressionLoop)
        }
    }

    private static func queryData(
        identifier: UInt16,
        name: String,
        questionCount: UInt16 = 1
    ) -> Data {
        var bytes: [UInt8] = [
            UInt8(identifier >> 8), UInt8(identifier & 0xff),
            0x01, 0x00,
            UInt8(questionCount >> 8), UInt8(questionCount & 0xff),
            0x00, 0x00,
            0x00, 0x00,
            0x00, 0x00,
        ]
        for label in name.split(separator: ".") {
            bytes.append(UInt8(label.utf8.count))
            bytes.append(contentsOf: label.utf8)
        }
        bytes.append(contentsOf: [0x00, 0x00, 0x01, 0x00, 0x01])
        return Data(bytes)
    }
}

@Suite
struct ConfigurationStoreTests {
    @Test
    func storeCreatesCanonicalPrivateConfiguration() throws {
        let directoryURL = try makeTemporaryDirectory()
        defer { try? FileManager.default.removeItem(at: directoryURL) }
        let fileURL = directoryURL.appendingPathComponent("nested/config.json")
        let store = ConfigurationStore(fileURL: fileURL)

        try store.save(StayFocusedConfiguration(blockedSites: ["WWW.Example.com"]))

        #expect(try store.load().blockedSites == ["example.com"])
        let attributes = try FileManager.default.attributesOfItem(atPath: fileURL.path)
        #expect(attributes[.posixPermissions] as? NSNumber == NSNumber(value: 0o600))
        let value = try JSONSerialization.jsonObject(with: Data(contentsOf: fileURL))
        let document = try #require(value as? [String: Any])
        #expect(Set(document.keys) == [
            "version",
            "blockingEnabled",
            "blockedSites",
            "blockedCategories",
            "cooldownSeconds",
            "pauseSeconds",
            "upstreamDNSServers",
        ])
    }

    @Test
    func mirrorCopiesSourceOfTruth() throws {
        let directoryURL = try makeTemporaryDirectory()
        defer { try? FileManager.default.removeItem(at: directoryURL) }
        let source = ConfigurationStore(fileURL: directoryURL.appendingPathComponent("source.json"))
        let destination = ConfigurationStore(
            fileURL: directoryURL.appendingPathComponent("mirror/config.json")
        )
        try source.save(StayFocusedConfiguration(blockedSites: ["facebook.com"]))

        let synchronized = try ConfigurationMirror(
            source: source,
            destination: destination
        ).synchronize()
        let mirrored = try destination.load()

        #expect(synchronized == mirrored)
        #expect(synchronized.blockedSites == ["facebook.com"])
    }

    @Test
    func concurrentInitializationNeverOverwritesTheWinner() async throws {
        let directoryURL = try makeTemporaryDirectory()
        defer { try? FileManager.default.removeItem(at: directoryURL) }
        let store = ConfigurationStore(fileURL: directoryURL.appendingPathComponent("config.json"))
        let candidates = (0..<16).map { candidateIndex in
            StayFocusedConfiguration(blockedSites: ["candidate-\(candidateIndex).example"])
        }

        let results = try await withThrowingTaskGroup(
            of: StayFocusedConfiguration.self
        ) { group in
            for candidate in candidates {
                group.addTask {
                    try store.initializeIfAbsent(candidate)
                }
            }
            var initialized: [StayFocusedConfiguration] = []
            for try await configuration in group {
                initialized.append(configuration)
            }
            return initialized
        }

        let persisted = try store.load()
        #expect(results.count == candidates.count)
        #expect(results.allSatisfy { $0 == persisted })
        #expect(candidates.contains(persisted))
    }

    @Test
    func concurrentFieldUpdatesDoNotLoseChanges() async throws {
        let directoryURL = try makeTemporaryDirectory()
        defer { try? FileManager.default.removeItem(at: directoryURL) }
        let store = ConfigurationStore(fileURL: directoryURL.appendingPathComponent("config.json"))
        try store.save(.default)
        let patches = [
            StayFocusedConfigurationPatch(blockedSites: ["example.com"]),
            StayFocusedConfigurationPatch(cooldownSeconds: 300),
        ]

        try await withThrowingTaskGroup(of: Void.self) { group in
            for patch in patches {
                group.addTask {
                    try store.update { configuration in
                        try patch.applying(to: configuration)
                    }
                }
            }
            try await group.waitForAll()
        }

        let persisted = try store.load()
        #expect(persisted.blockedSites == ["example.com"])
        #expect(persisted.cooldownSeconds == 300)
    }
}

private func makeTemporaryDirectory() throws -> URL {
    let url = FileManager.default.temporaryDirectory
        .appendingPathComponent("StayFocusedCoreTests-\(UUID().uuidString)", isDirectory: true)
    try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
    return url
}
