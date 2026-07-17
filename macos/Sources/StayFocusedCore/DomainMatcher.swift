import Foundation

public enum DomainNormalizationError: Error, Equatable, LocalizedError, Sendable {
    case empty
    case invalid(String)
    case unsupportedScheme(String)

    public var errorDescription: String? {
        switch self {
        case .empty:
            "A domain is required."
        case .invalid(let value):
            "Invalid domain: \(value)"
        case .unsupportedScheme(let scheme):
            "Only HTTP and HTTPS URLs are supported, not \(scheme)."
        }
    }
}

public enum DomainNormalizer {
    public static func normalize(_ input: String) throws -> String {
        var value = input.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !value.isEmpty else {
            throw DomainNormalizationError.empty
        }

        if value.hasPrefix("*.") {
            value.removeFirst(2)
        }

        let candidate: String
        if value.contains("://") {
            candidate = value
        } else {
            candidate = "https://\(value)"
        }

        guard let components = URLComponents(string: candidate),
              let scheme = components.scheme?.lowercased()
        else {
            throw DomainNormalizationError.invalid(input)
        }
        guard scheme == "http" || scheme == "https" else {
            throw DomainNormalizationError.unsupportedScheme(scheme)
        }
        guard components.user == nil, components.password == nil,
              let rawHost = components.host
        else {
            throw DomainNormalizationError.invalid(input)
        }

        var host = rawHost.lowercased()
        while host.hasSuffix(".") {
            host.removeLast()
        }
        if host.hasPrefix("www.") {
            host.removeFirst(4)
        }

        guard isValid(host) else {
            throw DomainNormalizationError.invalid(input)
        }
        return host
    }

    private static func isValid(_ hostname: String) -> Bool {
        guard !hostname.isEmpty, hostname.utf8.count <= 253, !hostname.contains("..") else {
            return false
        }

        return hostname.split(separator: ".", omittingEmptySubsequences: false).allSatisfy { label in
            guard !label.isEmpty, label.utf8.count <= 63,
                  label.first != "-", label.last != "-"
            else {
                return false
            }
            return label.unicodeScalars.allSatisfy { scalar in
                CharacterSet.alphanumerics.contains(scalar) || scalar == "-"
            }
        }
    }
}

public struct DomainMatcher: Sendable {
    public let domains: Set<String>

    public init(domains: [String]) {
        self.domains = Set(domains.compactMap { try? DomainNormalizer.normalize($0) })
    }

    public init(normalizedDomains: Set<String>) {
        domains = normalizedDomains
    }

    public func matches(_ hostname: String) -> Bool {
        match(hostname) != nil
    }

    public func match(_ hostname: String) -> String? {
        guard var candidate = try? DomainNormalizer.normalize(hostname) else {
            return nil
        }

        while true {
            if domains.contains(candidate) {
                return candidate
            }
            guard let separator = candidate.firstIndex(of: ".") else {
                return nil
            }
            candidate = String(candidate[candidate.index(after: separator)...])
        }
    }
}
